// Réglages de la trottinette : profils, Boost, bridage. Sans DOM (testé dans Node).
// Chaque écriture est VÉRIFIÉE en relisant la télémétrie ; sinon erreur et arrêt de la séquence.
import { CMD, CONFIRM, VMAX_MAX, capOf } from './protocol.js';

export const BRIDAGE_KMH = 25;
// En roulant doucement (≤ 20 km/h), tous les réglages restent permis ; au-dessus, seulement réduire la vitesse.
export const SLOW_KMH = 20;
// Préchauffage : ÉCO (25 km/h, accélération douce) tant que le moteur est sous WARM_C ; ensuite le profil choisi.
// Sécurité : si la sonde ne monte pas (hiver), le profil est appliqué au bout de 10 min quand même.
export const WARM_C = 30, WARM_MAX_MS = 10 * 60e3;
// Erreurs : message FR (tests) + clé stable pour la traduction dans l'app.
const fail = (key, msg, vars) => Object.assign(new Error(msg), { key, vars });
const LABEL = { vmax: 'Vitesse max', mode: 'Mode', cruise: 'Régulateur', kickStart: 'Démarrage', light: 'Phare', lock: 'Verrou' };

// Ce que l'iX4 permet VRAIMENT : mode (plafond fixe 15/25/35, ou Sport = vitesse max 1-45), régulateur, démarrage avec élan.
// Pas de courant max ni de rampe en BLE : le mode règle aussi la nervosité (Sport le plus vif, Marche/Éco les plus doux).
// `vmax` ne joue qu'en Sport ; on le règle quand même dans Pluie pour qu'un appui sur le bouton Sport reste prudent.
export const PROFILES = {
  pluie: { name: 'Pluie', mode: 0, vmax: 15, cruise: false, kickStart: true,
    why: 'Mode MARCHE : 15 km/h fixés par la trottinette et l\'accélération la plus douce. Démarrage avec élan (pas de patinage), pas de régulateur.' },
  eco: { name: 'Éco', mode: 1, cruise: true, kickStart: false,
    why: 'Mode ÉCO : 25 km/h fixes, accélération douce, régulateur pour une vitesse stable = meilleure autonomie.' },
  sport: { name: 'Sport', mode: 3, vmax: 40, cruise: true, kickStart: false,
    why: 'Mode SPORT (accélération la plus vive) bridé à 40 km/h, au-dessus du mode Race (35).' },
  extreme: { name: 'Extrême', mode: 3, vmax: VMAX_MAX, cruise: false, kickStart: false, risky: true,
    why: `Tout ce que l'iX4 accepte : SPORT + ${VMAX_MAX} km/h. Régulateur coupé pour garder la main. Coupé auto si alerte.` },
};
const KEYS = ['mode', 'vmax', 'cruise', 'kickStart']; // ordre d'envoi : le mode d'abord (peut toucher la vitesse)
// Vers Sport : la vitesse max d'abord (elle ne joue qu'en Sport) → jamais de plafond trop haut entre les deux écritures.
const KEYS_SPORT = ['vmax', 'mode', 'cruise', 'kickStart'];

export function makeControl({ state, write, storage, sim = () => false, delay = (ms) => new Promise((r) => setTimeout(r, ms)), timeout = 3000 }) {
  let queue = Promise.resolve();
  const send = (frame) => (queue = queue.catch(() => {}).then(() => write(frame)));
  const get = (k, d) => { try { return JSON.parse(storage.getItem('ix4.' + k)) ?? d; } catch { return d; } };
  const put = (k, v) => storage.setItem('ix4.' + k, JSON.stringify(v));
  const moving = () => !sim() && (state.speed ?? 0) > SLOW_KMH; // démo : rien de réel, tout est permis
  const boost = { end: 0, saved: null };
  const warm = { phase: 'off', since: 0 }; // off → warming → done (remis à off à la déconnexion)
  const warmCfg = () => ({ on: false, profile: 'sport', ...get('warmup', {}) });
  let busy = false;

  async function waitFor(fn) {
    for (const t0 = Date.now(); Date.now() - t0 < timeout; await delay(100)) if (fn()) return true;
    return fn();
  }
  async function set(key, value) {
    if (CONFIRM[key](state, value)) return;
    await send(CMD[key](value)); // CMD lève une erreur si la valeur est hors liste blanche
    if (!(await waitFor(() => CONFIRM[key](state, value)))) throw fail('notConfirmed', `${LABEL[key]} : non confirmé par la trottinette`, { what: key });
  }
  const bridage = () => get('bridage', false);
  // Bridé : Race (35 fixe) interdit → Éco ; vitesse max ≤ 25 pour que le bouton Sport reste à 25.
  // Vitesse max permise par la trottinette (lecture 62) : 25 si bridée sur la trottinette, 45 sinon.
  // W9 option: the user may allow sending up to 45 km/h even when the scooter reports a lower limit (experimental,
  // private ground). The value is still read back from the telemetry: if the scooter refuses it, "not confirmed".
  const top = () => (storage?.getItem?.('ix4.overTop') === 'true' ? VMAX_MAX : state.speedMax ?? VMAX_MAX);
  const fit = (p) => (p.vmax == null || p.vmax <= top() ? p : { ...p, vmax: top() });
  // Race interdit seulement s'il dépasse 25 (35 normalement ; 15 si la trottinette est bridée sur elle-même).
  const raceOver = () => capOf(2, null, top()) > BRIDAGE_KMH;
  const clamp = (p) => fit(!bridage() ? p
    : { ...p, mode: p.mode === 2 && raceOver() ? 1 : p.mode, vmax: Math.min(p.vmax ?? state.vmax ?? BRIDAGE_KMH, BRIDAGE_KMH) });
  const capNow = () => capOf(state.mode, state.vmax, top());
  const capFor = (p) => capOf(p.mode ?? state.mode, p.vmax ?? state.vmax, top());
  const bridageBroken = () => state.vmax > BRIDAGE_KMH || (state.mode === 2 && raceOver());
  async function run(fn) {
    if (busy) throw fail('busy', 'Un réglage est déjà en cours');
    busy = true;
    try { return await fn(); } finally { busy = false; }
  }
  async function applyRaw(p) { for (const k of (p.mode === 3 ? KEYS_SPORT : KEYS)) if (p[k] != null) await set(k, p[k]); }

  return {
    send, set, moving, bridage, boost, warm, warmCfg,
    setWarmup(cfg) { put('warmup', cfg); if (!cfg.on) warm.phase = 'off'; },
    warmReset() { warm.phase = 'off'; },
    snapshot: () => ({ mode: state.mode, vmax: state.vmax, cruise: state.cruise, kickStart: state.kickStart }),
    /** Sauvegarde les réglages d'origine (une seule fois). */
    saveOrigin() { if (!get('origin', null) && state.vmax != null) put('origin', this.snapshot()); return get('origin', null); },
    origin: () => get('origin', null),

    /** Applique un profil. `danger` = alerte en cours (température, batterie…). */
    apply(p, { danger = false } = {}) {
      return run(async () => {
        if (p.risky && danger) throw fail('extremeBlocked', 'Alerte en cours : Extrême bloqué');
        p = clamp(p);
        if (moving()) {
          if (capFor(p) > capNow()) throw fail('onlyLower', 'En roulant, on ne peut que réduire la vitesse (sauf Boost)');
          p = { mode: p.mode, vmax: p.vmax }; // démarrage/régulateur : seulement à l'arrêt
        }
        await applyRaw(p);
        put('active', p.key ?? null);
      });
    },

    /** Un seul réglage manuel (à l'arrêt, sauf phare et baisse de vitesse). */
    setOne(key, value) {
      return run(async () => {
        if (key === 'vmax' && bridage() && value > BRIDAGE_KMH) throw fail('bridMax', `Bridé : ${BRIDAGE_KMH} km/h max`);
        if (key === 'vmax' && value > top()) throw fail('scootMax', 'Bridée sur la trottinette : vitesse max plus basse');
        if (key === 'mode' && bridage() && value === 2 && raceOver()) throw fail('bridRace', 'Bridé : Race (35 km/h) interdit');
        const lowering = (key === 'vmax' || key === 'mode') && capFor({ [key]: value }) <= capNow();
        if (moving() && key !== 'light' && !lowering) throw fail('stopFirst', 'Ralentis sous 20 km/h pour changer ce réglage');
        await set(key, value);
        put('active', null);
      });
    },

    startBoost(sec, { danger = false } = {}) {
      return run(async () => {
        if (bridage()) throw fail('bridBoost', 'Bridage actif : Boost interdit');
        if (danger) throw fail('alertBoost', 'Alerte en cours : Boost interdit');
        if (warm.phase === 'warming') throw fail('warmBoost', 'Préchauffage en cours : Boost interdit');
        if (boost.end) return;
        boost.saved = { mode: state.mode, vmax: state.vmax, kickStart: state.kickStart };
        // Plein potentiel BLE : SPORT + 45 km/h + démarrage à zéro (l'élan n'agit qu'au départ, sans risque en roulant).
        boost.end = Date.now() + sec * 1000;
        // Échec à mi-chemin (trottinette déjà en Sport ?) : Boost marqué fini → `tick` remet les réglages d'avant.
        try { await applyRaw({ mode: 3, vmax: top(), kickStart: false }); } // bridée sur la trottinette : 25 au plus
        catch (e) { boost.end = 1; throw e; }
      });
    },
    async stopBoost() {
      if (!boost.end) return;
      await run(() => applyRaw(clamp(boost.saved))); // échec : Boost gardé, `tick` réessaie
      boost.end = 0;
    },

    /** Mode police : ÉCO (25 fixe) + vitesse max ≤ 25 (le bouton Sport reste à 25). Vérifié par relecture.
     *  Seule fuite possible : le bouton de mode de la trottinette vers Race (35) → `tick` remet ÉCO. */
    async setBridage(on) {
      put('bridage', on);
      if (!on) return;
      boost.end = 0;
      // Déjà bridée sur la trottinette (tous les modes ≤ 25) : on garde le mode, sinon ÉCO serait bloqué à 10 km/h.
      const mode = top() <= BRIDAGE_KMH ? undefined : 1;
      await run(() => applyRaw({ mode, vmax: Math.min(state.vmax ?? BRIDAGE_KMH, BRIDAGE_KMH) }));
      put('active', null);
    },

    /** À appeler régulièrement : fin du Boost, coupure si alerte, bridage maintenu. */
    async tick({ danger = false, live = true } = {}) {
      if (busy || !live) return null; // sans liaison : rien à écrire (repris à la reconnexion)
      if (boost.end && (Date.now() > boost.end || danger)) { await this.stopBoost(); return danger ? 'Boost coupé (alerte)' : 'Fin du Boost'; }
      if (danger && get('active', null) === 'extreme') { await this.apply({ ...PROFILES.sport, key: 'sport' }); return 'Extrême coupé (alerte) → Sport'; }
      if (bridage() && bridageBroken() && !boost.end) { await this.setBridage(true); return 'Bridage ré-appliqué'; }
      return this.warmTick({ danger });
    },

    /** Préchauffage moteur (appelé par tick). */
    async warmTick({ danger = false } = {}) {
      const cfg = warmCfg(), temp = state.motorTemp;
      if (!cfg.on || temp == null || warm.phase === 'done' || boost.end) return null;
      if (warm.phase === 'off') {
        if (temp >= WARM_C) { warm.phase = 'done'; return null; } // déjà chaud
        warm.phase = 'warming'; warm.since = Date.now();
        await run(() => applyRaw({ mode: 1 }));
        return 'Préchauffage';
      }
      if (temp >= WARM_C || Date.now() - warm.since > WARM_MAX_MS) {
        const key = cfg.profile === 'extreme' && danger ? 'sport' : cfg.profile;
        let p = clamp({ ...(PROFILES[key] ?? PROFILES.sport) });
        if (moving()) p = { mode: p.mode, vmax: p.vmax }; // démarrage/régulateur : seulement à l'arrêt
        await run(() => applyRaw(p));
        warm.phase = 'done'; put('active', key);
        return 'Moteur chaud';
      }
      if (capNow() > BRIDAGE_KMH) { await run(() => applyRaw({ mode: 1 })); return 'Préchauffage ré-appliqué'; }
      return null;
    },
  };
}
