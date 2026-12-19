// Trajet en cours (intégré depuis la vitesse), historique et exports.
import { $, ls, download } from './util.js';
import { S, st, prefs, records, cons, consNow, newTrip, linked, real, U, nf, spd, dst, hm } from './state.js';
import { cache, toast, confirm2 } from './ui.js';
import { t, lang } from './i18n.js';
import { UNITS, tripStale, tripHasContent, finishTrip } from './calc.js';
import { allTrips, addTrip, clearTrips, getSamples, putSamples, deleteTrip } from './store.js';
import { downsample, minMax, whFromSamples, periodStats, toGPX, samplesCSV, pathPoints, linePoints } from './tripstats.js';

// Sauvegarde locale du trajet en cours (vraie trottinette seulement) : toutes les 5 s, en quittant l'appli et à la perte de liaison.
const SAMPLE_MS = 2000, SAMPLE_MAX = 10800; // un échantillon toutes les 2 s, 6 h au plus
let lastSampSave = 0, sampOk = true; // sampOk : échantillons déjà rechargés (reprise d'un trajet après rechargement de la page)
function saveSamples() { lastSampSave = performance.now(); if (sampOk && st.samples.length) putSamples(st.trip.start, st.samples); }
function persist(withSamples = true) {
  if (st.restoring) return; // sauvegarde en cours de restauration : on ne l'écrase pas avant le rechargement
  ls.put('trip', st.trip); ls.put('cons', cons.s);
  if (withSamples) saveSamples();
  if (st.recDirty) { ls.put('records', records); st.recDirty = false; }
}
addEventListener('pagehide', () => real() && persist());
document.addEventListener('visibilitychange', () => document.hidden && real() && persist());

// Trajet ancien (20 min sans rouler ou autre jour) : rangé tout seul dans l'historique, puis nouveau trajet.
function rollTrip() {
  const old = st.trip, oldS = st.samples;
  st.trip = newTrip(); st.samples = []; ls.put('trip', st.trip);
  if (!tripHasContent(old)) return;
  (oldS.length && sampOk ? putSamples(old.start, oldS) : Promise.resolve()).then(() => addTrip(finishTrip(old))).then(() => { toast(t('trip.autoSaved', { d: new Date(old.start).toLocaleDateString(lang) })); if (!$('v-trips').hidden) renderTrips(); }, () => toast(t('trip.saveFail')));
}
if (tripStale(st.trip, Date.now()) && tripHasContent(st.trip)) rollTrip(); // au lancement : trajet d'hier jamais terminé
if (st.trip.last) { // trajet repris après un rechargement : on retrouve ses échantillons
  sampOk = false;
  const t0 = st.trip.start;
  getSamples(t0).then((a) => { if (st.trip.start !== t0) return; st.samples = [...a, ...st.samples.filter((x) => x[0] > (a.at(-1)?.[0] ?? -1))]; sampOk = true; });
}

// Un échantillon : entiers seulement (vitesse ×10, position ×1e5) pour rester léger. GPS : seulement si autorisé, précis (< 30 m) et récent.
function sample(wall) {
  const p = st.lastPos, gps = prefs.gpsTrace !== false && p && p.accuracy < 30 && wall - st.lastPosAt < 10000;
  const n = (v) => (v == null || Number.isNaN(v) ? null : Math.round(v));
  return [Math.max(0, Math.round((wall - st.trip.start) / 1000)), Math.round((S.speed ?? 0) * 10), n(S.battery), n(S.power), n(S.motorTemp),
    gps ? Math.round(p.latitude * 1e5) : null, gps ? Math.round(p.longitude * 1e5) : null];
}

let lastTick = performance.now(), lastSave = 0, lastSamp = 0, lastSpeed = 0, wasReal = false;
setInterval(() => {
  const now = performance.now(), dt = (now - lastTick) / 1000; lastTick = now;
  const sp = S.speed ?? 0, isReal = real();
  if (isReal && sp > 1) {
    const wall = Date.now();
    if (tripStale(st.trip, wall)) rollTrip();
    if (!st.trip.last) st.trip.start = wall; // départ = premier mouvement (pas l'heure du dernier « Terminer »)
    st.trip.last = wall;
  }
  const trip = st.trip;
  if (dt < 2 && linked()) { // pas de saut si l'onglet dormait
    trip.dist += (sp * dt) / 3600;
    if (sp > 1) trip.moveSec += dt;
    if (S.power != null && !st.manualOn) { cons.add(S.power, sp, dt); consNow.add(S.power, sp, dt); trip.wh = (trip.wh || 0) + (Math.max(0, S.power) * dt) / 3600; }
    if (trip.bstart == null && S.battery != null) trip.bstart = S.battery;
  }
  if (isReal && sampOk && trip.last && now - lastSamp >= SAMPLE_MS && st.samples.length < SAMPLE_MAX) { lastSamp = now; st.samples.push(sample(Date.now())); }
  trip.vmax = Math.max(trip.vmax, sp);
  if (isReal && sp > records.vmax) { records.vmax = sp; st.recDirty = true; }
  st.dv = (sp - lastSpeed) / Math.max(dt, 0.05); lastSpeed = sp;
  if ((isReal && now - lastSave > 5000) || (wasReal && !isReal)) { lastSave = now; persist(now - lastSampSave > 30000 || !isReal); } // liaison perdue : sauvegarde tout de suite
  wasReal = isReal;
}, 250);

async function saveTrip() {
  const trip = st.trip;
  if (!real()) return toast(t('trip.demo'));
  if (trip.dist < 0.01 && trip.moveSec < 5) return toast(t('trip.empty'));
  if (sampOk && st.samples.length) await putSamples(trip.start, st.samples);
  try { await addTrip(finishTrip(trip, Date.now())); } catch { return toast(t('trip.saveFail')); } // trajet gardé à l'écran
  resetTrip(); toast(t('trip.saved'));
}
function resetTrip(discard = false) { // discard : trajet jeté, ses échantillons aussi
  if (discard && st.trip.last) deleteTrip(st.trip.start);
  st.trip = newTrip(); st.samples = []; if (real()) ls.put('trip', st.trip);
}
const lbl = (v, k) => { const d = document.createElement('div'), b = document.createElement('b'); b.textContent = v; d.append(b, t(k)); return d; };
const tripEnd = (x) => x.end ?? x.start + (x.moveSec || 0) * 1000;
const hhmm = (ms) => new Date(ms).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
const hhmmDur = (s) => `${Math.floor(s / 3600)} h ${String(Math.floor(s / 60) % 60).padStart(2, '0')}`; // total : « 1 h 05 », plus clair que 65:00
const sumTxt = (r) => { const u = UNITS[U()]; return `${nf(dst(r.km), 1)} ${u.dist} · ${r.n === 1 ? t('trips.one') : t('trips.many', { n: r.n })} · ${hhmmDur(r.moveSec)}`; };

export async function renderTrips() {
  const list = await allTrips(), u = UNITS[U()], now = Date.now();
  $('tripList').innerHTML = list.map((x) => `<li><button type="button" class="card tripbtn" data-start="${x.start}"><div class="k">${new Date(x.start).toLocaleString(lang)}</div>
    <div class="t"><div><b>${nf(dst(x.dist), 1)} ${u.dist}</b>${t('trips.dist')}</div><div><b>${hm(x.moveSec)}</b>${t('trips.moving')}</div>
    <div><b>${nf(spd(x.avg))} ${u.speed}</b>${t('trips.avg')}</div><div><b>${nf(spd(x.vmax))} ${u.speed}</b>${t('trips.max')}</div>
    <div><b>${nf(x.gmax, 2)} G</b>${t('trips.gmax')}</div><div><b>${x.tmax ?? '--'} °C</b>${t('trips.tmax')}</div></div></button></li>`).join('')
    || `<li class="note">${t('trips.none')}</li>`;
  $('clearTrips').hidden = !list.length; $('expCsv').parentElement.hidden = !list.length; $('tripSum').hidden = !list.length;
  $('tripWeek').textContent = t('trips.week', { v: sumTxt(periodStats(list, now, 'week')) });
  $('tripMonth').textContent = t('trips.month', { v: sumTxt(periodStats(list, now, 'month')) });
}
$('tripList').addEventListener('click', (e) => { const b = e.target.closest('[data-start]'); if (b) openTrip(+b.dataset.start); });

/* ---------------- détail d'un trajet ---------------- */
const SVGNS = 'http://www.w3.org/2000/svg';
let cur = null; // { trip, samples, gpx }
const day = (x) => new Date(x.start).toISOString().slice(0, 10);

function curve(cls, name, vals, unit, d = 0) { // courbe SVG (pics gardés) + libellé + min / max du trajet entier
  const pts = linePoints(minMax(vals, 300), 300, 70);
  if (!pts) return null;
  const ok = vals.filter((v) => v != null), box = document.createElement('div'); box.className = 'chart ' + cls;
  const head = document.createElement('div'); head.className = 'k';
  const em = document.createElement('em'); em.textContent = `${nf(Math.min(...ok), d)} – ${nf(Math.max(...ok), d)} ${unit}`;
  head.append(t(name), em);
  const svg = document.createElementNS(SVGNS, 'svg'), line = document.createElementNS(SVGNS, 'polyline');
  svg.setAttribute('viewBox', '0 0 300 70'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
  line.setAttribute('points', pts); svg.append(line); box.append(head, svg);
  return box;
}

async function openTrip(start) {
  const trip = (await allTrips()).find((x) => x.start === start);
  if (!trip) return;
  const samples = await getSamples(start), u = UNITS[U()], dlg = $('tripDlg');
  const wh = trip.wh ?? (samples.length ? whFromSamples(samples) : null), gpx = toGPX(trip, samples);
  cur = { trip, samples, gpx, wh };
  $('tdTitle').textContent = `${new Date(trip.start).toLocaleDateString(lang)} · ${hhmm(trip.start)}–${hhmm(tripEnd(trip))}`;
  const used = trip.bstart != null && trip.bmin != null ? Math.max(0, trip.bstart - trip.bmin) : null;
  const cells = [
    [`${nf(dst(trip.dist), 1)} ${u.dist}`, 'trips.dist'], [hm(trip.moveSec), 'trips.moving'], [`${nf(spd(trip.avg))} ${u.speed}`, 'trips.avg'], [`${nf(spd(trip.vmax))} ${u.speed}`, 'trips.max'],
    [wh == null ? '--' : `${nf(wh, 1)} Wh`, 'trips.energy'], [wh == null || trip.dist < 0.05 ? '--' : `${nf(wh / dst(trip.dist), 1)} Wh/${u.dist}`, 'trips.cons'],
    [used == null ? '--' : `${nf(used)} %`, 'trips.batt'], [trip.tmax == null ? '--' : `${nf(trip.tmax)} °C`, 'trips.tmax'], [trip.gmax == null ? '--' : `${nf(trip.gmax, 2)} G`, 'trips.gmax'],
  ];
  $('tdGrid').replaceChildren(...cells.map(([v, k]) => lbl(v, k)));
  const charts = samples.length >= 2 ? [
    curve('c-speed', 'trips.cSpeed', samples.map((x) => spd(x[1] / 10)), u.speed),
    curve('c-power', 'trips.cPower', samples.map((x) => x[3]), 'W'),
    curve('c-batt', 'trips.cBatt', samples.map((x) => x[2]), '%'),
  ].filter(Boolean) : [];
  $('tdCharts').replaceChildren(...charts);
  $('tdNote').hidden = charts.length > 0;
  const path = pathPoints(downsample(samples, 600), 300, 200, 12);
  $('tdPathBox').hidden = !path;
  if (path) {
    $('tdLine').setAttribute('points', path);
    const [a, z] = [path.split(' ')[0], path.split(' ').at(-1)].map((p) => p.split(','));
    $('tdA').setAttribute('cx', a[0]); $('tdA').setAttribute('cy', a[1]); $('tdZ').setAttribute('cx', z[0]); $('tdZ').setAttribute('cy', z[1]);
  }
  $('tdGpx').hidden = !gpx; $('tdCsv').hidden = !samples.length;
  const del = $('tdDel'); if (del.classList.contains('arm')) { clearTimeout(del._t); del.classList.remove('arm'); del.textContent = del._lbl; } // rouvert : plus armé
  dlg.showModal(); dlg.scrollTop = 0;
}
$('tdClose').onclick = () => $('tripDlg').close();
$('tdGpx').onclick = () => cur?.gpx && download(`trajet-${day(cur.trip)}.gpx`, cur.gpx, 'application/gpx+xml');
$('tdCsv').onclick = () => cur && download(`trajet-${day(cur.trip)}-detail.csv`, samplesCSV(cur.trip, cur.samples), 'text/csv');
confirm2($('tdDel'), async () => { if (!cur) return; await deleteTrip(cur.trip.start); $('tripDlg').close(); renderTrips(); toast(t('trip.deleted')); });
$('tdShare').onclick = async () => {
  if (!cur) return;
  const name = `ix4-trajet-${day(cur.trip)}.png`, blob = await shareImage(cur.trip, cur.wh);
  if (!blob) return toast(t('trip.shareFail'));
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: 'iX4 Custom' }); } catch { /* partage annulé */ } } else download(name, blob, 'image/png');
};

// Image 1080×1080 à partager : stats seulement, jamais le tracé GPS (vie privée).
function shareImage(trip, wh) {
  const c = document.createElement('canvas'); c.width = c.height = 1080;
  const g = c.getContext('2d'), cs = getComputedStyle(document.body), v = (n, d) => cs.getPropertyValue(n).trim() || d, u = UNITS[U()];
  const f = (px, w = 600) => `${w} ${px}px ui-rounded, -apple-system, system-ui, "Segoe UI", Roboto, sans-serif`;
  const bg = g.createLinearGradient(0, 0, 1080, 1080); bg.addColorStop(0, v('--bg', '#000')); bg.addColorStop(1, v('--panel', '#1c1c1e'));
  g.fillStyle = bg; g.fillRect(0, 0, 1080, 1080);
  g.fillStyle = v('--neon', '#0a84ff'); g.fillRect(0, 0, 1080, 14);
  const txt = v('--txt', '#fff'), dim = v('--dim', 'rgba(235,235,245,.6)');
  g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  g.fillStyle = v('--neon', '#0a84ff'); g.font = f(56, 800); g.fillText('iX4 Custom', 80, 130);
  g.fillStyle = dim; g.font = f(40, 500); g.fillText(`${new Date(trip.start).toLocaleDateString(lang, { dateStyle: 'long' })}`, 80, 195);
  g.fillStyle = txt; g.font = f(250, 700); g.fillText(nf(dst(trip.dist), 1), 80, 470);
  const w = g.measureText(nf(dst(trip.dist), 1)).width; g.fillStyle = dim; g.font = f(80, 600); g.fillText(u.dist, 100 + w, 470);
  const rows = [
    [t('trips.moving'), hm(trip.moveSec)], [t('trips.avg'), `${nf(spd(trip.avg))} ${u.speed}`],
    [t('trips.max'), `${nf(spd(trip.vmax))} ${u.speed}`], [t('trips.cons'), wh == null || trip.dist < 0.05 ? '--' : `${nf(wh / dst(trip.dist), 1)} Wh/${u.dist}`],
  ];
  rows.forEach(([k, val], i) => {
    const x = 80 + (i % 2) * 480, y = 640 + Math.floor(i / 2) * 200;
    g.fillStyle = dim; g.font = f(38, 500); g.fillText(k, x, y); g.fillStyle = txt; g.font = f(82, 700); g.fillText(val, x, y + 90);
  });
  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}
const COLS = ['start', 'end', 'dist', 'moveSec', 'avg', 'vmax', 'gmax', 'tmax', 'bmin', 'wmax', 'wh', 'bstart'];
$('expCsv').onclick = async () => download('trajets-ix4.csv',
  [COLS.join(';'), ...(await allTrips()).map((x) => COLS.map((c) => (c === 'start' || c === 'end' ? new Date(x[c]).toISOString() : x[c] ?? '')).join(';'))].join('\n'), 'text/csv');
$('expJson').onclick = async () => download('trajets-ix4.json', JSON.stringify(await allTrips(), null, 2), 'application/json');
$('save').onclick = saveTrip;
confirm2($('reset'), () => { resetTrip(true); toast(t('trip.reset')); });
confirm2($('clearTrips'), async () => { await clearTrips(); renderTrips(); toast(t('trips.cleared')); });
confirm2($('resetRec'), () => { records.vmax = 0; records.gps = 0; records.chrono = {}; st.chronoLast = null; st.chronoZero = false; ls.put('records', records); ls.put('chronoLast', null); cache.clear(); toast(t('rec.done')); });
