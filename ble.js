// Connexion Bluetooth robuste, sans DOM (testée avec un faux appareil : tests/ble.test.mjs).
// - une seule connexion GATT à la fois (jamais « GATT operation already in progress ») ;
// - une seule boucle de reconnexion, avec attente croissante 1 → 2 → 4 → 8 → 10 s, en pause si l'appli est cachée ;
// - après chaque reconnexion, service, caractéristiques et notifications sont refaits ;
// - le même écouteur est réutilisé : jamais de trame reçue en double.
import { SERVICE, NOTIFY, WRITE } from './protocol.js';

export const BACKOFF = [1000, 2000, 4000, 8000, 10000];
export const STEP_MS = 12000; // Android can wait forever for a scooter that never answers: each step gives up after 12 s

// Runs one connection step; if it takes too long, fails with a TimeoutError naming the step.
function within(p, step, ms) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error(`no answer (${step})`), { name: 'TimeoutError', step })), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

// Type d'erreur Web Bluetooth → clé de message (err.ble.*).
export function bleError(e) {
  return { NotFoundError: 'cancel', SecurityError: 'security', NetworkError: 'network', NotSupportedError: 'unsupported', InvalidStateError: 'state', NotAllowedError: 'security', TimeoutError: 'timeout' }[e?.name] ?? 'other';
}

// onValue(u8) : trame reçue. onState(état, n) : 'wait' | 'on' | 'retry' (n = essai) | 'lost' | 'off'.
export function makeLink({ onValue, onState, onStep = () => {}, sleep, visible = () => null, stepMs = STEP_MS, settleMs = 400 }) {
  let device = null, writeChar = null, want = false, attaching = null, looping = null, tries = 0;
  // Prête = liaison GATT ouverte ET caractéristique d'écriture trouvée (une attache à moitié faite est refaite).
  const connected = () => !!device?.gatt.connected && !!writeChar;
  let sawFrame = () => {};
  const onChar = (e) => { sawFrame(); const v = e.target.value; onValue(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); };

  async function doAttach() {
    const step = (name, p) => { onStep(name); return within(p, name, stepMs); };
    try {
      const srv = await step('connect', device.gatt.connect());
      const svc = await step('service', srv.getPrimaryService(SERVICE));
      await step('notify', svc.getCharacteristics?.()); // full discovery first, like the probe page that works on the W9
      const ch = await step('notify', svc.getCharacteristic(NOTIFY));
      ch.addEventListener('characteristicvaluechanged', onChar); // même fonction : le navigateur ne l'ajoute pas deux fois
      if (settleMs) await new Promise((r) => setTimeout(r, settleMs)); // let the scooter's chip settle before subscribing
      // Some scooter chips never confirm the subscription but send data anyway: the first frame counts as success.
      const firstFrame = new Promise((r) => { sawFrame = r; });
      const sub = ch.startNotifications().catch((e) => new Promise((_, no) => setTimeout(() => no(e), 1500))); // an error waits 1.5 s in case data comes anyway
      await step('notifications', Promise.race([sub, firstFrame]));
      sawFrame = () => {};
      writeChar = await step('write', svc.getCharacteristic(WRITE));
    } catch (e) {
      // A stuck attempt is cancelled so the next one starts clean (disconnect also aborts a pending connect on Android).
      if (e?.name === 'TimeoutError') { try { device.gatt.disconnect(); } catch {} }
      throw e;
    }
    tries = 0; onStep('ready'); onState('on');
  }
  // Un seul essai de connexion en cours : un second appel attend le même.
  const attach = () => (attaching ??= doAttach().finally(() => { attaching = null; }));

  async function loop() {
    for (let i = 0; want && device && !connected(); i++) {
      await visible();
      if (!want) break;
      onState('retry', ++tries);
      try { await attach(); return true; } catch { await sleep(BACKOFF[Math.min(i, BACKOFF.length - 1)]); }
    }
    return connected();
  }
  function lost() { const was = !!writeChar; writeChar = null; if (!want || !was) return; onState('lost'); reconnect(); } // déconnexion voulue : rien à signaler
  const reconnect = () => (looping ??= loop().finally(() => { looping = null; }));

  return {
    connected,
    get device() { return device; },
    get tries() { return tries; },
    get wanted() { return want; },
    get retrying() { return !!looping; },
    // Choisit l'appareil (sans se connecter) : reconnexion auto après rechargement.
    use(d) { if (device !== d) { device = d; d.ongattserverdisconnected = lost; } want = true; },
    // Connexion demandée par l'utilisateur : en cas d'échec, l'erreur remonte (la boucle prend le relais si besoin).
    async open(d) { this.use(d); if (connected()) return; onState('wait'); await attach(); },
    reconnect,
    // Releases the scooter without forgetting it (it can switch itself off); reconnects when the app is back on screen.
    pause() { if (device?.gatt.connected) device.gatt.disconnect(); },
    close() { want = false; writeChar = null; device?.gatt.disconnect(); onState('off'); },
    async write(u8) {
      if (!connected() || !writeChar) throw Object.assign(new Error('not linked'), { key: 'notLinked' });
      await writeChar.writeValueWithoutResponse(u8);
    },
  };
}
