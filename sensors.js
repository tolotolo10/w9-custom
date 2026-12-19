// Capteurs du téléphone : GPS, météo (Open-Meteo), G-mètre, écran toujours allumé.
import { $, ls, sleep, isIOS, haptic } from './util.js';
import { prefs, savePrefs, S, st, records, cons, linked, reconnecting, real, nf, spd, dst, hooks } from './state.js';
import { cache, set, toast, help, helpExtra } from './ui.js';
import { t } from './i18n.js';
import { seasonalTemp } from './calc.js';
import { makeFrame, project, averageStill, level } from './gmeter.js';
import { isOff } from './flags.js';

/* ---------------- GPS ---------------- */
let gpsWatch = null;
export function startGps() {
  if (gpsWatch != null || !navigator.geolocation || isOff('gps')) return;
  gpsWatch = navigator.geolocation.watchPosition((p) => {
    st.lastPos = p.coords; st.lastPosAt = Date.now();
    const g = p.coords.speed != null && p.coords.accuracy < 25 ? p.coords.speed * 3.6 : null;
    set('gps', g == null ? '--' : nf(spd(g)));
    // Record GPS : vraie trottinette connectée, bonne précision, cohérent avec le compteur (pas de saut GPS).
    if (g != null && real() && p.coords.accuracy < 15 && g > records.gps && g <= 80 && (S.speed ?? 0) > 5 && g <= (S.speed ?? 0) + 8) { records.gps = g; st.recDirty = true; }
    if (prefs.weather) refreshWeather();
  }, (e) => { if (e.code === 1) { navigator.geolocation.clearWatch(gpsWatch); gpsWatch = null; } }, { enableHighAccuracy: true, maximumAge: 1000 }); // refus : redemandé à la prochaine connexion
}

/* ---------------- météo (Open-Meteo, sans clé, CC BY 4.0) ---------------- */
export function currentTemp() {
  const w = ls.get('weather', null), now = Date.now();
  if (w && now - w.at < 48 * 3600e3) return { t: w.t, src: now - w.at < 3 * 3600e3 ? 'live' : 'cache', age: Math.round((now - w.at) / 3600e3) };
  return { t: seasonalTemp(new Date().getMonth(), w?.lat ?? 45), src: 'season' };
}
let weatherBusy = false, weatherTry = 0; // dernier essai (réussi ou non)
export async function refreshWeather(force = false) {
  const w = ls.get('weather', null);
  if (weatherBusy || !navigator.onLine || (!force && ((w && Date.now() - w.at < 3600e3) || Date.now() - weatherTry < 600e3))) return;
  weatherBusy = true; weatherTry = Date.now(); // réseau mort : pas une requête par position GPS
  try {
    const c = st.lastPos ?? (await new Promise((ok, ko) => navigator.geolocation.getCurrentPosition((p) => ok(p.coords), ko, { maximumAge: 3600e3, timeout: 15000 })));
    // Position arrondie à ~1 km : assez pour la météo, rien de plus n'est envoyé.
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${c.latitude.toFixed(2)}&longitude=${c.longitude.toFixed(2)}&current=temperature_2m`);
    const tC = (await r.json())?.current?.temperature_2m;
    if (typeof tC === 'number') ls.put('weather', { t: tC, at: Date.now(), lat: Math.round(c.latitude) });
  } catch { /* hors ligne ou refus : on garde la dernière mesure, l'autonomie reste affichée */ }
  weatherBusy = false; cache.delete('rangeSrc');
}
if (prefs.weather) refreshWeather();
setInterval(() => prefs.weather && refreshWeather(), 15 * 60e3);
helpExtra['help.range'] = () => {
  const T = currentTemp(), w = cons.whKm();
  return {
    html: `<p>${t('range.detail', { t: nf(T.t), wh: w && cons.s.km >= 3 ? nf(w, 1) : '—', km: nf(dst(cons.s.km), 1) })}</p>
      <p><button class="btn" type="button" id="weatherBtn">${t(prefs.weather ? 'range.wxNow' : 'range.wxOn')}</button></p>
      <p class="fine">${t('range.attr')} <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0)</p>`,
    wire: () => $('weatherBtn').addEventListener('click', async (e) => {
      prefs.weather = true; savePrefs(); e.target.classList.add('busy');
      await refreshWeather(true); e.target.classList.remove('busy'); $('helpDlg').close(); hooks.render();
      toast(ls.get('weather', null) ? t('range.wxOk', { t: nf(ls.get('weather').t) }) : t('range.wxFail'));
    }),
  };
};

/* ---------------- écran toujours allumé (Wake Lock) ---------------- */
let wakeLock = null;
const wakeSupported = 'wakeLock' in navigator;
let wakeQ = Promise.resolve();
export const wakeSync = () => (wakeQ = wakeQ.then(doWakeSync)); // en file : deux appels rapprochés ne prennent pas deux verrous
async function doWakeSync() {
  const want = !isOff('wake') && prefs.wake && (linked() || reconnecting()) && !document.hidden; // reste allumé pendant une reconnexion
  try {
    if (want && !wakeLock && wakeSupported) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; renderWake(); });
    } else if (!want && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { wakeLock = null; } // refus (économie d'énergie, onglet caché) : on réessaiera au prochain retour
  renderWake();
}
export function renderWake() {
  $('wakeBtn').setAttribute('aria-pressed', String(!!prefs.wake && wakeSupported));
  $('wakeChk').checked = !!prefs.wake;
  set('wakeTxt', t(!wakeSupported ? 'wake.na' : prefs.wake ? (wakeLock ? 'wake.on' : 'btn.wake') : 'wake.off'));
  $('wakeNote').hidden = wakeSupported; $('wakeNote').textContent = t(isIOS ? 'wake.iosNote' : 'wake.naNote');
}
function setWake(on) { prefs.wake = on; savePrefs(); wakeSync(); }
$('wakeBtn').onclick = () => (wakeSupported ? setWake(!prefs.wake) : help('help.wake'));
$('wakeChk').onchange = (e) => setWake(e.target.checked);
document.addEventListener('visibilitychange', wakeSync);

/* ---------------- G-mètre ---------------- */
const GM = { f: ls.get('gcal', null), cur: { lon: 0, lat: 0, g: 0 }, samples: null, on: false, corr: 0 };
const screenAngle = () => screen.orientation?.angle ?? window.orientation ?? 0;
if (GM.f) GM.f = { ...makeFrame(GM.f.g0, screenAngle()), sign: GM.f.sign ?? 1 };
function onMotion(e) {
  const a = e.accelerationIncludingGravity; if (!a || a.x == null) return;
  const v = [a.x, a.y, a.z];
  if (GM.samples) { GM.samples.push(v); return; }
  if (!GM.f) return;
  const p = project(v, GM.f), k = 0.15; // lissage ~60 Hz → ~0,1 s
  // Sens avant inconnu (téléphone retourné, iOS inversé) : on le déduit des accélérations mesurées par la trottinette.
  if (Math.abs(st.dv) > 2 && Math.abs(p.lon) > 0.15) { // vibrations du guidon ignorées
    GM.corr = Math.max(-10, Math.min(10, GM.corr + Math.sign(p.lon) * Math.sign(st.dv)));
    if (GM.corr <= -8) { GM.f.sign *= -1; GM.corr = 0; ls.put('gcal', { g0: GM.f.g0, sign: GM.f.sign }); }
  }
  GM.cur.lon += k * (p.lon - GM.cur.lon); GM.cur.lat += k * (p.lat - GM.cur.lat);
  GM.cur.g = Math.hypot(GM.cur.lon, GM.cur.lat);
  if (linked()) st.trip.gmax = Math.max(st.trip.gmax, GM.cur.g);
}
async function sensorsOn() {
  if (GM.on) return true;
  if (typeof DeviceMotionEvent === 'undefined' || isOff('motion')) return false;
  try { if (DeviceMotionEvent.requestPermission && (await DeviceMotionEvent.requestPermission()) !== 'granted') return false; } catch { return false; }
  addEventListener('devicemotion', onMotion); GM.on = true; return true;
}
async function calibrate() {
  const b = $('calib');
  if (!(await sensorsOn())) return help('help.gsensor');
  b.classList.add('busy'); toast(t('g.hold'));
  GM.samples = []; await sleep(1200);
  const g0 = averageStill(GM.samples); GM.samples = null; b.classList.remove('busy');
  if (!g0) return toast(t('g.moved'));
  GM.f = makeFrame(g0, screenAngle()); GM.cur = { lon: 0, lat: 0, g: 0 };
  ls.put('gcal', { g0, sign: 1 }); toast(t('g.done')); haptic(30);
}
export function renderG() {
  const R = 30, c = GM.cur, d = $('gdot');
  const x = Math.max(-1, Math.min(1, c.lat)) * R, y = -Math.max(-1, Math.min(1, c.lon)) * R; // 1 G = bord du cercle
  d.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
  const lv = level(c.g); if (d.className !== lv) d.className = lv;
  set('gVal', nf(c.g, 1));
  set('gHint', GM.f ? t('g.lat', { v: nf(Math.abs(c.lat), 1) }) : t('g.uncal'));
}
$('calib').onclick = calibrate;
const reframe = () => { if (GM.f) GM.f = { ...makeFrame(GM.f.g0, screenAngle()), sign: GM.f.sign }; };
addEventListener('orientationchange', reframe);
screen.orientation?.addEventListener?.('change', reframe);
if (GM.f && typeof DeviceMotionEvent !== 'undefined' && !DeviceMotionEvent.requestPermission) sensorsOn(); // Android : pas de permission
// iPhone : la permission capteurs exige un geste ; on la redemande au premier toucher si un support est déjà calibré.
const askSensors = async () => { if (!GM.f || GM.on || (await sensorsOn())) removeEventListener('click', askSensors); };
addEventListener('click', askSensors); // iOS : « click », pas « pointerdown » ; réarmé tant que c'est refusé
