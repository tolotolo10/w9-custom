// Liaison avec la trottinette : Bluetooth (BLE), démo, saisie manuelle. Écritures : uniquement via control.js (liste blanche + relecture).
import { $, sleep, haptic, unlockAudio } from './util.js';
import { S, st, newTrip, ble, linked, danger, hooks } from './state.js';
import { set, toast, help, say } from './ui.js';
import { t } from './i18n.js';
import { SERVICE, INFO_SERVICE, CMD, NAME_PREFIXES, isW9, useW9Caps } from './protocol.js';
import { makeLink, bleError } from './ble.js';
import { makeControl } from './control.js';
import { simWrite, simFrames } from './sim.js';
import { startGps, wakeSync } from './sensors.js';
import { clog } from './connlog.js';
import { flush as flushRawLog } from './rawlog.js';

export function setLink(state, key, vars) {
  $('link').className = `pill link ${state}`;
  const el = $('linkTxt'); if (vars) delete el.dataset.i18n; else el.dataset.i18n = key; // texte avec nombre : pas retraduit tel quel
  el.textContent = t(key, vars);
}
let helloSent = false, lostAt = 0, noData = 0, everOn = false;
const STEPS = ['connect', 'service', 'notify', 'notifications', 'write'];
let realTrip = null; // trajet réel mis de côté pendant la démo ou la saisie manuelle
const visible = () => (document.hidden ? new Promise((r) => document.addEventListener('visibilitychange', r, { once: true })) : null);

// Connexion Bluetooth (ble.js) : une seule connexion à la fois, reconnexion 1 → 2 → 4 → 8 → 10 s, en pause si l'appli est cachée.
export const link = makeLink({
  onValue: (u8) => hooks.onFrame(u8),
  sleep, visible,
  onError: (e) => { clog(`failed${e?.step ? ' at ' + e.step : ''}: ${e?.name}: ${e?.message}`); noDataCheck(e); },
  // Shows which of the 5 connection steps is running, so a stuck connection says where it is stuck.
  onStep(name, why) {
    if (name === 'quickRetry') { clog(`quick retry after ${why}`); return; }
    if (name === 'readOk') { clog(`info read ok: ${why}`); return; }
    if (name === 'readFail') { clog(`info read failed: ${why}`); return; }
    if (name === 'ready') noData = 0;
    clog(name === 'ready' ? 'ready' : `step ${STEPS.indexOf(name) + 1}/5 ${name}`);
    const n = STEPS.indexOf(name) + 1;
    if (n) { setLink('wait', 'link.step', { n }); hooks.logNote?.(`connect step ${n}/5 (${name})`); }
  },
  onState(s, n) {
    if (s !== 'wait') clog(n ? `${s} ${n}` : s);
    if (s === 'on') {
      everOn = true;
      helloSent = false; hooks.onLinkOn?.(link.device?.name); setLink('on', 'link.on'); onLinkChange(); startGps();
      if (writeOk()) hello().catch(() => {}); // même début de session que l'app officielle
      if (lostAt) { toast(t('link.back')); lostAt = 0; }
    } else if (s === 'wait') setLink('wait', 'link.wait');
    else if (s === 'retry') { if (n > 1) setLink('wait', 'link.retryN', { n }); else setLink('wait', 'link.retry'); }
    else if (s === 'lost') onLost();
    else setLink('off', 'link.off');
  },
});
st.link = link;
// App in the background for 5 minutes with the scooter standing still: let go of Bluetooth so the scooter can
// switch itself off as usual. Coming back to the app reconnects by itself.
export const IDLE_RELEASE_MS = 5 * 60e3;
let idleTimer = null;
document.addEventListener('visibilitychange', () => {
  clearTimeout(idleTimer);
  if (!document.hidden) return;
  idleTimer = setTimeout(() => {
    if (document.hidden && (S.speed ?? 0) < 1 && link.connected()) { hooks.logNote?.('app in background 5 min: Bluetooth released'); link.pause(); }
  }, IDLE_RELEASE_MS);
});
// Page closed: hang up cleanly instead of leaving the scooter attached to a dead page.
addEventListener('pagehide', (e) => { if (!e.persisted && link.connected()) link.pause(); });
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
// Second connection from the same page stuck with no data: only a page refresh clears Chrome's Bluetooth state,
// so the app refreshes itself (at most twice in 3 minutes) and reconnects by itself after loading.
async function refreshAndReconnect() {
  const now = Date.now(), recent = JSON.parse(sessionStorage.getItem('w9.reloads') || '[]').filter((t0) => now - t0 < 180e3);
  if (recent.length >= 2) { clog('stuck again, not refreshing a third time'); return false; }
  sessionStorage.setItem('w9.reloads', JSON.stringify([...recent, now]));
  clog('no data on a reconnection: refreshing the app to reset Bluetooth');
  toast(t('w9.refreshing'));
  try { await flushRawLog(); } catch {}
  sessionStorage.setItem('w9.afterRefresh', '1');
  setTimeout(() => location.reload(), 600);
  return true;
}
function noDataCheck(e) {
  if (e?.step !== 'notifications') return;
  if (everOn) { refreshAndReconnect(); return; }
  if (++noData === 2) { clog('hint: connected but no data, is the scooter switched on?'); say(t('w9.noData'), { strong: true }); }
}
const bleOff = async () => (await navigator.bluetooth.getAvailability?.().catch(() => true)) === false;
async function connect() {
  if (!navigator.bluetooth) return help('help.ble');
  unlockAudio(); // geste de l'utilisateur : le bip d'alerte pourra sonner
  const b = $('connect'); b.classList.add('busy');
  try {
    // Pas d'attente avant le choix de l'appareil : le navigateur exige un geste récent.
    clog('Connect tapped', { start: true }); noData = 0;
    const picked = !link.device;
    const d = link.device ?? await navigator.bluetooth.requestDevice({ filters: NAME_PREFIXES.map((namePrefix) => ({ namePrefix })), optionalServices: [SERVICE, INFO_SERVICE] });
    if (st.simTimer) stopSim();
    if (st.manualOn) toggleManual(false);
    st.model = isW9(d.name) ? 'w9' : 'ix4'; useW9Caps(st.model === 'w9'); hooks.onConnectStart?.(d);
    clog(`device ${d.name || '?'}${picked ? ' (chosen in the list)' : ''}`);
    if (picked) await sleep(600); // Android: let the scan behind the device list stop before connecting
    await link.open(d);
  } catch (e) {
    const k = bleError(e);
    if (k === 'cancel') { if (await bleOff()) toast(t('err.ble.off')); } // choix annulé : rien à dire, sauf Bluetooth éteint
    else {
      clog(`failed${e.step ? ' at ' + e.step : ''}: ${e.name}: ${e.message}`); noDataCheck(e);
      // network/timeout: the retry loop takes over and the status pill shows it, so no alarming message
      if (k !== 'network' && k !== 'timeout') toast(t('err.ble.' + k, { m: e.message, n: STEPS.indexOf(e.step) + 1 }));
    }
    if (link.wanted && k !== 'cancel') link.reconnect(); else if (!ble()) setLink('off', 'link.off');
  } finally { b.classList.remove('busy'); }
  startGps();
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
addEventListener('pointerdown', unlockAudio, { once: true });
// Reconnexion auto après rechargement si Chrome se souvient de l'appareil.
// After the app refreshed itself: reconnect alone if Chrome allows it, otherwise ask for one tap on Connect
// (Chrome only opens the scooter list after a tap).
const afterRefresh = sessionStorage.getItem('w9.afterRefresh') === '1'; sessionStorage.removeItem('w9.afterRefresh');
const askTap = () => { if (afterRefresh) { toast(t('w9.tapConnect')); $('connect').classList.add('pulse'); setTimeout(() => $('connect').classList.remove('pulse'), 8000); } };
if (navigator.bluetooth && !navigator.bluetooth.getDevices) { clog('app opened (this Chrome cannot reconnect by itself: tap Connect)', { start: true }); askTap(); }
navigator.bluetooth?.getDevices?.().then((ds) => {
  clog(ds?.length ? `app opened: ${ds.length} known scooter(s), reconnecting by itself` : 'app opened: no remembered scooter, tap Connect', { start: true });
  const d = ds.find((x) => /^(ix4|w9)/i.test(x.name || ''));
  if (d) { st.model = isW9(d.name) ? 'w9' : 'ix4'; useW9Caps(st.model === 'w9'); link.use(d); link.reconnect(); } else askTap();
}).catch(() => askTap());
// Bluetooth rallumé : on reprend tout de suite.
navigator.bluetooth?.addEventListener?.('availabilitychanged', (e) => { if (e.value && link.wanted && !ble()) link.reconnect(); });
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
