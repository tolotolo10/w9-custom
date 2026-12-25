// Liaison avec la trottinette : Bluetooth (BLE), démo, saisie manuelle. Écritures : uniquement via control.js (liste blanche + relecture).
import { $, sleep, haptic, unlockAudio } from './util.js';
import { S, st, newTrip, ble, linked, danger, hooks } from './state.js';
import { set, toast, help, say } from './ui.js';
import { t } from './i18n.js';
import { CMD, isW9, useW9Caps, PROBE_SERVICES } from './protocol.js';
import { makeLink, bleError } from './ble.js';
import { makeControl } from './control.js';
import { simWrite, simFrames } from './sim.js';
import { startGps, wakeSync } from './sensors.js';
import { clog } from './connlog.js';
import { isOff, offList } from './flags.js';

export function setLink(state, key, vars) {
  $('link').className = `pill link ${state}`;
  const el = $('linkTxt'); if (vars) delete el.dataset.i18n; else el.dataset.i18n = key; // texte avec nombre : pas retraduit tel quel
  el.textContent = t(key, vars);
}
let helloSent = false, lostAt = 0;
const STEPS = ['connect', 'service', 'notify', 'notifications', 'write'];
// Quiet mode: on some phones (Android 10, low-end) the app's continuous redrawing stops Bluetooth from finishing
// the subscription step. While connecting, every animation and refresh pauses; they resume 3 s after connecting.
let quietEnd = null, quietMax = null;
export function setQuiet(on) {
  clearTimeout(quietEnd); clearTimeout(quietMax);
  if (st.quiet !== on) clog(on ? 'quiet mode on (animations paused)' : 'quiet mode off');
  st.quiet = on; document.body.classList.toggle('quiet', on);
  if (on) quietMax = setTimeout(() => setQuiet(false), 90e3);
}
let realTrip = null; // trajet réel mis de côté pendant la démo ou la saisie manuelle
// In the Android app (window.W9N) the background service keeps the link with the screen off and decides itself when to
// let the scooter go, so none of the "hidden page" rules below apply there.
const NATIVE = !!window.W9N;
const visible = () => (!NATIVE && document.hidden ? new Promise((r) => document.addEventListener('visibilitychange', r, { once: true })) : null);

// Connexion Bluetooth (ble.js) : une seule connexion à la fois, reconnexion 1 → 2 → 4 → 8 → 10 s, en pause si l'appli est cachée.
export const link = makeLink({
  onValue: (u8) => hooks.onFrame(u8),
  sleep, visible, ...(NATIVE ? { slowMs: 1e9 } : {}), // app: waiting for the scooter to switch on is normal, no "slow" warning
  onError: (e) => clog(`failed: ${e?.name}: ${e?.message}`),
  // Shows which of the 5 connection steps is running, so a stuck connection says where it is stuck.
  onStep(name, why) {
    if (name === 'quickRetry') { clog(`quick retry after ${why}`); return; }
    if (name === 'slow') { clog(`still waiting at ${why} (20 s), not hanging up`); say(t('w9.slow')); return; }
    if (name === 'read') { clog('reading scooter info'); return; }
    if (name === 'subFail') { clog(`could not subscribe ${why}`); return; }
    if (name === 'stallRetry') { clog('no answer after 8 s: hanging up and trying once more'); return; }
    clog(name === 'ready' ? 'ready' : `step ${STEPS.indexOf(name) + 1}/5 ${name}`);
    const n = STEPS.indexOf(name) + 1;
    if (n) { setLink('wait', 'link.step', { n }); hooks.logNote?.(`connect step ${n}/5 (${name})`); }
  },
  onState(s, n) {
    if (s !== 'wait') clog(n ? `${s} ${n}` : s);
    if (s === 'on') {
      clearTimeout(quietEnd); quietEnd = setTimeout(() => setQuiet(false), 3000);
      helloSent = false; hooks.onLinkOn?.(link.device?.name); setLink('on', 'link.on'); onLinkChange(); setTimeout(() => { if (ble()) startGps(); }, 10000); // GPS only once Bluetooth is settled
      if (writeOk()) hello().catch(() => {}); // même début de session que l'app officielle
      if (lostAt) { toast(t('link.back')); lostAt = 0; }
    } else if (s === 'wait') { setQuiet(true); setLink('wait', 'link.wait'); }
    else if (s === 'retry') { setQuiet(true); if (n > 1) setLink('wait', 'link.retryN', { n }); else setLink('wait', 'link.retry'); }
    else if (s === 'lost') onLost();
    else { setQuiet(false); setLink('off', 'link.off'); }
  },
});
st.link = link;
// App in the background for 5 minutes with the scooter standing still: let go of Bluetooth so the scooter can
// switch itself off as usual. Coming back to the app reconnects by itself.
export const IDLE_RELEASE_MS = 5 * 60e3;
let idleTimer = null;
document.addEventListener('visibilitychange', () => {
  clearTimeout(idleTimer);
  if (!document.hidden || NATIVE) return;
  idleTimer = setTimeout(() => {
    if (document.hidden && (S.speed ?? 0) < 1 && link.connected()) { hooks.logNote?.('app in background 5 min: Bluetooth released'); link.pause(); }
  }, IDLE_RELEASE_MS);
});
// Page closed: hang up cleanly instead of leaving the scooter attached to a dead page.
addEventListener('pagehide', (e) => { if (!NATIVE && !e.persisted && link.connected()) link.pause(); });
// Liaison perdue : valeurs figées effacées (jamais une vitesse fausse à l'écran) ; en roulant, vibration + bip + message.
function onLost() {
  const riding = (S.speed ?? 0) > 3;
  for (const k of ['speed', 'power', 'current']) delete S[k];
  lostAt = Date.now(); hooks.logNote?.('Bluetooth link lost'); hooks.parkHere?.(); // find my scooter: where the link dropped
  if (riding) say(t('link.lostRiding'), { strong: true });
  onLinkChange();
}

export const writeOk = () => localStorage.getItem('ix4.writeOk') === '1';
async function write(u8) {
  if (st.simTimer) return simWrite(u8);
  try { await link.write(u8); } catch (e) { throw e.key === 'notLinked' ? new Error(t('err.notLinked')) : e; }
}
export async function hello() { // même début de session que l'app officielle : 41 00, 30 01, puis battement de cœur chaque seconde
  if (helloSent || st.simTimer) return;
  helloSent = true;
  try { for (const f of CMD.hello()) await ctl.send(f); } catch (e) { helloSent = false; throw e; } // réessayé au prochain réglage
  readLimits().catch(() => {});
}
// Bornes de vitesse (lecture 62) : 6-25 si bridée sur la trottinette (plafonds des modes réduits).
// La trottinette ne répond pas toujours (l'app officielle l'envoie 3 fois) : jusqu'à 3 essais, 1 s d'écart.
export async function readLimits() {
  delete S.speedMax; delete S.speedMin;
  for (let i = 0; i < 3 && S.speedMax == null && ble(); i++) { await ctl.send(CMD.limits()); await sleep(1000); }
}
setInterval(() => { if (helloSent && ble()) ctl.send(CMD.heartbeat()).catch(() => {}); }, 1000);
export const ctl = makeControl({ state: S, write, storage: localStorage, sim: () => !!st.simTimer });
const errTxt = (e) => (e.key ? t('ctl.' + e.key, { what: t('set.k.' + e.vars?.what) }) : e.message);
const TICK = { 'Préchauffage': 'ctl.warmOn', 'Moteur chaud': 'ctl.warmDone', 'Préchauffage ré-appliqué': 'ctl.warmAgain', 'Fin du Boost': 'ctl.boostEnd', 'Boost coupé (alerte)': 'ctl.boostCut', 'Extrême coupé (alerte) → Sport': 'ctl.extremeCut', 'Bridage ré-appliqué': 'ctl.bridAgain' };

export async function act(fn) {
  if (!writeOk()) { hooks.go('scooter'); return toast(t('set.gateFirst')); }
  if (!st.simTimer && !ble()) return toast(t('err.notLinked'));
  try {
    await hello();
    const o = ctl.saveOrigin(); if (o) hooks.renderOrigin(o);
    await fn();
    toast(t('set.confirmed')); haptic(20);
  } catch (e) { toast('✗ ' + errTxt(e)); }
}
setInterval(async () => {
  try {
    if ((ctl.bridage() || ctl.warmCfg().on) && ble() && writeOk()) await hello();
    const m = await ctl.tick({ danger: danger(), live: writeOk() && (ble() || !!st.simTimer) }); if (m) toast(t(TICK[m] ?? m)); } catch (e) { toast('✗ ' + errTxt(e)); }
}, 1000);

/* ---------------- connexion ---------------- */
// The W9's Bluetooth chip stays awake when the scooter is off: it accepts the connection but never sends data.
const bleOff = async () => (await navigator.bluetooth.getAvailability?.().catch(() => true)) === false;
async function connect() {
  if (!navigator.bluetooth) return help('help.ble');
  const b = $('connect'); b.classList.add('busy');
  try {
    // Pas d'attente avant le choix de l'appareil : le navigateur exige un geste récent.
    clog('Connect tapped', { start: true }); setQuiet(true);
    const picked = !link.device;
    const d = link.device ?? await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: PROBE_SERVICES }); // same request as the probe page
    if (st.simTimer) stopSim();
    if (st.manualOn) toggleManual(false);
    st.model = isW9(d.name) ? 'w9' : 'ix4'; useW9Caps(st.model === 'w9'); hooks.onConnectStart?.(d);
    clog(`device ${d.name || '?'}${picked ? ' (chosen in the list)' : ''}`);
    await link.open(d);
  } catch (e) {
    const k = bleError(e);
    if (k === 'cancel') { if (await bleOff()) toast(t('err.ble.off')); } // choix annulé : rien à dire, sauf Bluetooth éteint
    else {
      clog(`failed: ${e.name}: ${e.message}`);
      // network/timeout: the retry loop takes over and the status pill shows it, so no alarming message
      toast(t('err.ble.' + k, { m: e.message }));
    }
    setQuiet(false);
    if (k !== 'cancel') { link.close(); clog('gave up: tap Connect to try again'); } else if (!ble()) setLink('off', 'link.off');
  } finally { b.classList.remove('busy'); }
}
function disconnect() {
  if (st.simTimer) return stopSim();
  if (st.manualOn) return toggleManual(false);
  if (link.connected()) hooks.parkHere?.();
  link.close();
  for (const k of ['speed', 'power', 'current']) delete S[k]; // jamais une vitesse figée à la reconnexion
  onLinkChange();
}
$('connect').onclick = connect;
$('disconnect').onclick = disconnect;
if (!isOff('audio')) addEventListener('pointerdown', (e) => { if (!e.target.closest?.('#connect')) unlockAudio(); }); // sound starts on any tap except Connect (nothing extra while connecting)
// Reconnexion auto après rechargement si Chrome se souvient de l'appareil.
if (navigator.bluetooth && !navigator.bluetooth.getDevices) clog(`app opened (tap Connect)${offList() ? ' · switched off: ' + offList() : ''}`, { start: true });
navigator.bluetooth?.getDevices?.().then((ds) => {
  clog((ds?.length ? `app opened: ${ds.length} known scooter(s), reconnecting by itself` : 'app opened: no remembered scooter, tap Connect') + (offList() ? ` · switched off: ${offList()}` : ''), { start: true });
  const d = ds.find((x) => /^(ix4|w9)/i.test(x.name || ''));
  if (d) { st.model = isW9(d.name) ? 'w9' : 'ix4'; useW9Caps(st.model === 'w9'); link.use(d); link.reconnect(); }
}).catch(() => {});
// Bluetooth rallumé : on reprend tout de suite.
if (!isOff('avail')) navigator.bluetooth?.addEventListener?.('availabilitychanged', (e) => { if (e.value && link.wanted && !ble()) link.reconnect(); });
export function onLinkChange() {
  set('discTxt', t(st.simTimer ? 'btn.stopDemo' : st.manualOn ? 'btn.stopManual' : 'btn.disconnect'));
  if (!ble() && !st.simTimer) ctl.warmReset(); // prochaine connexion = nouveau préchauffage
  wakeSync(); hooks.render();
  if (!linked()) hooks.maybeApplyUpdate();
}

/* ---------------- démo (sans trottinette) ---------------- */
export function startSim() {
  if (ble()) return toast(t('demo.busy'));
  if (st.manualOn) toggleManual(false);
  realTrip = st.trip; st.trip = newTrip(); hooks.resetGauge?.();
  const t0 = performance.now();
  st.simTimer = setInterval(() => simFrames((performance.now() - t0) / 1000).forEach((f) => hooks.onFrame(f)), 300);
  $('sim').textContent = t('btn.stopDemo'); setLink('on', 'link.demo'); hooks.go('dash'); onLinkChange();
}
function stopSim() {
  clearInterval(st.simTimer); st.simTimer = null; st.trip = realTrip ?? st.trip; realTrip = null;
  for (const k of Object.keys(S)) delete S[k];
  hooks.resetGauge?.();
  $('sim').textContent = t('btn.demo'); setLink('off', 'link.off'); onLinkChange();
}
$('sim').onclick = () => (st.simTimer ? stopSim() : startSim());
$('demoBtn').onclick = startSim;

/* ---------------- saisie manuelle : le tableau de bord sans Bluetooth (iPhone/Safari) ---------------- */
function toggleManual(on = !st.manualOn) {
  if (on && ble()) return toast(t('demo.busy'));
  if (on && st.simTimer) stopSim();
  st.manualOn = on; $('manual').hidden = !on;
  $('manualBtn').textContent = t(on ? 'btn.stopManual' : 'demo.manual');
  if (on) { realTrip = st.trip; st.trip = newTrip(); S.battery = +$('manBatt').value; S.speed = +$('manSpeed').value; setLink('on', 'link.manual'); }
  else { st.trip = realTrip ?? st.trip; realTrip = null; for (const k of Object.keys(S)) delete S[k]; setLink('off', 'link.off'); }
  onLinkChange();
}
$('manualBtn').onclick = () => toggleManual();
