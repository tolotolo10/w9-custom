// W9 2.2 features: battery health, charging tracker, saved trips, find my scooter, scooter info + service, Pip's locker.
import { $, ls, esc } from './util.js';
import { S, st, prefs, savePrefs, cons, nf, dst, real, U, APP_VERSION } from './state.js';
import { set, toast } from './ui.js';
import { t, lang } from './i18n.js';
import { roundTrip, UNITS } from './calc.js';
import { allTrips } from './store.js';
import { health } from './telemetry.js';
import { cyclesFromOdo, costPerKm, DESIGN_AH } from './health.js';
import { chargeVerdict } from './soc.js';
import { loadTrips, tripCost, newId } from './savedtrips.js';
import { BADGES, KITS, earned, kitUnlocked, maxStreak } from './badges.js';
import { catSVG } from './cat.js';
import { currentTemp } from './sensors.js';
import { connLines, clearConnLog, onConnLog } from './connlog.js';
import { isOff } from './flags.js';

prefs.trips = loadTrips(prefs); prefs.tripSel ??= prefs.trips[0]?.id; prefs.kit ??= 'home'; prefs.kwhPrice ??= 0.25; prefs.rtKeep ??= 15;
let hist = []; // finished rides, newest first
const refreshHist = async () => { hist = await allTrips().catch(() => []); };
const moreOpen = () => !$('v-more').hidden;
const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60e3); return m < 1 ? t('w9.now') : m < 60 ? t('w9.minAgo', { n: m }) : m < 2880 ? t('w9.hAgo', { n: Math.round(m / 60) }) : t('w9.dAgo', { n: Math.round(m / 1440) }); };
const odoMax = () => ls.get('odoMax', null);

/* ---------------- battery health ---------------- */
function renderHealth() {
  const pct = health.healthPct(), cap = health.capacity(), caps = health.h.caps;
  set('bhPct', pct == null ? '--' : `${Math.min(pct, 100)}%`);
  $('bhRing').style.strokeDasharray = `${((pct == null ? 0 : Math.min(pct, 100)) * 2.136).toFixed(1)} 214`;
  set('bhCap', cap == null ? '--' : `${nf(cap, 1)} / ${DESIGN_AH} Ah`);
  const odo = odoMax(), whKm = cons.whKm() ?? 15, cyc = cyclesFromOdo(odo, whKm);
  set('bhCycles', cyc == null ? '--' : `≈ ${nf(cyc, cyc < 10 ? 1 : 0)}`);
  set('bhCycNote', cyc == null ? '' : t('w9.bh.cycNote', { km: nf(odo), w: nf(whKm), c: nf(health.cyclesCounted(), 2) }));
  set('bhHealthNote', pct == null ? t('w9.bh.wait') : t('w9.bh.measured', { n: caps.length, d: new Date(caps.at(-1).at).toLocaleDateString(lang) }));
}

/* ---------------- charging ---------------- */
function renderCharging() {
  const ch = health.h.charges, last = ch.at(-1), wh = health.wallWh(), price = +prefs.kwhPrice || 0;
  set('chgN', String(ch.length));
  set('chgKwh', ch.length ? `${nf(wh / 1000, 2)} kWh` : '--');
  const cpk = costPerKm(cons.whKm() ?? 15, price);
  set('chgCost', cpk == null ? '--' : `${nf(cpk * 100, 2)}`);
  set('chgLast', last ? t('w9.chg.last', { d: ago(last.at), a: last.from, b: last.to }) : t('w9.chg.none'));
}

/* ---------------- saved trips ---------------- */
const selTrip = () => prefs.trips.find((x) => x.id === prefs.tripSel) ?? prefs.trips[0];
function renderTripTile() {
  const tr = selTrip(), keep = +prefs.rtKeep || 15;
  if (!tr) { set('rtLab', t('w9.st.title')); set('rtV', '--'); set('rtSub', t('w9.st.none')); return; }
  set('rtLab', t('w9.rt.lab', { n: tr.name }));
  if (S.battery == null) { set('rtV', '--'); set('rtSub', ''); return; }
  const learned = tripCost(tr, hist);
  const est = roundTrip({ soc: S.battery, km: tr.km, whKm: cons.whKm(), measuredKm: cons.s.km, mode: S.mode ?? 3, keep, temp: currentTemp().t });
  const cost = learned ? learned.round : est.trip, left = S.battery - cost, ok = left >= keep;
  set('rtV', t('w9.rt.v', { p: nf(cost) }));
  const l = nf(Math.max(0, left)), what = ok ? t('w9.rt.ok', { l, n: Math.max(1, Math.floor((S.battery - keep) / cost)), k: keep }) : t('w9.rt.no', { l, k: keep });
  set('rtSub', what + ' · ' + (learned ? t('w9.st.measuredN', { n: learned.n }) : t('w9.rt.guess')) + (prefs.trips.length > 1 ? ' · ' + t('w9.st.tap') : ''));
  $('rtCard').classList.toggle('low', !ok);
}
function renderTripList() {
  const el = $('stList');
  const html = prefs.trips.map((tr) => {
    const c = tripCost(tr, hist), on = tr.id === prefs.tripSel;
    const cost = c ? t('w9.st.cost', { p: nf(c.round), n: c.n }) : t('w9.st.notYet');
    return `<li class="${on ? 'on' : ''}"><button type="button" class="stpick" data-pick="${esc(tr.id)}" aria-pressed="${on}"><b>${esc(tr.name)}</b><small>${esc(nf(dst(tr.km), 1))} ${esc(UNITS[U()].dist)} · ${esc(cost)}</small></button>
      <button type="button" class="btn ghost stdel" data-del="${esc(tr.id)}" aria-label="${esc(t('w9.st.del', { n: tr.name }))}">✕</button></li>`;
  }).join('') || `<li class="note">${esc(t('w9.st.none'))}</li>`;
  if (el.dataset.h === html) return;
  el.dataset.h = html; el.innerHTML = html;
  el.querySelectorAll('[data-pick]').forEach((b) => b.onclick = () => { prefs.tripSel = b.dataset.pick; savePrefs(); renderTripList(); renderTripTile(); });
  el.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => {
    prefs.trips = prefs.trips.filter((x) => x.id !== b.dataset.del);
    if (!prefs.trips.some((x) => x.id === prefs.tripSel)) prefs.tripSel = prefs.trips[0]?.id;
    savePrefs(); renderTripList(); renderTripTile();
  });
  const lastRide = hist[0];
  set('stLast', lastRide ? t('w9.st.lastRide', { d: new Date(lastRide.start).toLocaleDateString(lang), km: nf(dst(lastRide.dist), 1), u: UNITS[U()].dist }) : t('w9.st.noRide'));
  $('stFromLast').disabled = !lastRide;
}
function addTrip(name, km) {
  name = String(name || '').trim().slice(0, 20); km = Math.round(km * 10) / 10;
  if (!name || !(km > 0.1 && km < 200)) return toast(t('w9.st.bad'));
  const id = newId(name, prefs.trips);
  prefs.trips.push({ id, name, km }); prefs.tripSel = id; savePrefs();
  $('stName').value = ''; $('stKm').value = '';
  toast(t('w9.st.added', { n: name })); renderTripList(); renderTripTile();
}

/* ---------------- find my scooter ---------------- */
function savePark(p) { if (!p) return; ls.put('parked', { lat: p.latitude, lon: p.longitude, acc: Math.round(p.accuracy || 0), at: Date.now() }); renderFind(); }
export function parkHere() {
  if (st.lastPos && Date.now() - st.lastPosAt < 5 * 60e3) return savePark(st.lastPos);
  navigator.geolocation?.getCurrentPosition((p) => savePark(p.coords), () => {}, { maximumAge: 60e3, timeout: 15000, enableHighAccuracy: true });
}
const haversine = (a, b) => { const R = 6371e3, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lon - a.lon) * r;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
function renderFind() {
  const p = ls.get('parked', null), a = $('findMap');
  a.hidden = !p;
  if (!p) { set('findTxt', t('w9.find.none')); return; }
  a.href = `https://www.google.com/maps/search/?api=1&query=${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
  const me = st.lastPos && Date.now() - st.lastPosAt < 5 * 60e3 ? { lat: st.lastPos.latitude, lon: st.lastPos.longitude } : null;
  const d = me ? haversine(me, p) : null;
  set('findTxt', t('w9.find.saved', { d: ago(p.at), a: p.acc }) + (d == null ? '' : ' · ' + t('w9.find.away', { m: d < 1000 ? `${Math.round(d)} m` : `${nf(d / 1000, 1)} km` })));
}

/* ---------------- scooter info + service ---------------- */
const SERVICE = [{ id: 'brakes', every: 300 }, { id: 'bolts', every: 500 }];
function renderInfo() {
  const i = S.info, row = (k, v) => `<div><span>${esc(t(k))}</span><b>${esc(v)}</b></div>`;
  const hx = (n) => (n == null ? '--' : '0x' + n.toString(16).padStart(2, '0'));
  const rows = [
    row('w9.info.name', st.link?.device?.name || '--'),
    row('w9.info.ctrl', i ? `XF${String(i.ctrlId).padStart(2, '0')}` : '--'),
    row('w9.info.dash', i ? `XF${String(i.dashId).padStart(2, '0')}` : '--'),
    row('w9.info.ver', i ? `${hx(i.comm)} · ${hx(i.dash)} · ${hx(i.ctrl)}` : '--'),
    row('w9.info.region', i ? (i.region === 2 ? 'EU (2)' : `${t('w9.info.code')} ${i.region}`) : '--'),
    row('w9.info.limits', S.speedMax ? `${S.speedMin ?? '?'}–${S.speedMax} km/h` : '--'),
    row('w9.info.vmax', S.vmax ? `${S.vmax} km/h` : '--'),
    row('dash.odo', odoMax() == null ? '--' : `${nf(dst(odoMax()))} ${UNITS[U()].dist}`),
  ].join('');
  if ($('infoRows').dataset.h !== rows) { $('infoRows').dataset.h = rows; $('infoRows').innerHTML = rows; }
  const odo = odoMax(), done = ls.get('svc', {});
  const svc = SERVICE.map((s) => {
    const base = done[s.id] ?? odo, due = base == null || odo == null ? null : base + s.every - odo;
    const txt = due == null ? t('w9.svc.wait') : due <= 0 ? t('w9.svc.now') : t('w9.svc.in', { km: nf(dst(due)), u: UNITS[U()].dist });
    return `<li class="${due != null && due <= 0 ? 'due' : ''}"><div><b>${esc(t('w9.svc.' + s.id))}</b><small>${esc(t('w9.svc.every', { km: nf(dst(s.every)), u: UNITS[U()].dist }))} · ${esc(txt)}</small></div>
      <button type="button" class="btn" data-svc="${s.id}" ${odo == null ? 'disabled' : ''}>${esc(t('w9.svc.done'))}</button></li>`;
  }).join('');
  if ($('svcList').dataset.h !== svc) {
    $('svcList').dataset.h = svc; $('svcList').innerHTML = svc;
    $('svcList').querySelectorAll('[data-svc]').forEach((b) => b.onclick = () => { const d = ls.get('svc', {}); d[b.dataset.svc] = odoMax(); ls.put('svc', d); toast(t('w9.svc.saved')); $('svcList').dataset.h = ''; renderInfo(); });
  }
}

/* ---------------- Pip's locker: badges and kits ---------------- */
const stats = { lightKm: 0, maxW: 0, topHit: false, ...ls.get('stats', {}) };
function ctxNow() {
  const odo = odoMax() ?? 0;
  return { connected: odoMax() != null, odo, rides: hist.length, lightKm: stats.lightKm, maxW: Math.max(stats.maxW, ...hist.map((x) => x.wmax || 0)),
    charges: health.h.charges.length, fullCharge: health.h.charges.some((c) => c.to >= 97) || chargeVerdict(ls.get('restV', {}).v)?.kind === 'full',
    streak: maxStreak(hist.map((x) => x.start)), eco: hist.some((x) => x.dist >= 2 && x.wh > 0 && x.wh / x.dist <= 12), topHit: stats.topHit };
}
export function applyKit() {
  const k = KITS.find((x) => x.id === prefs.kit) ?? KITS[0], r = document.documentElement.style;
  ['--pip-shirt', '--pip-shorts', '--pip-socks', '--pip-num'].forEach((v, i) => r.setProperty(v, k.c[i]));
}
function checkBadges(quiet) {
  const ctx = ctxNow(), got = earned(ctx), have = ls.get('badges', {});
  const fresh = got.filter((id) => !have[id]);
  if (!fresh.length) return;
  const kitsBefore = KITS.filter((k) => kitUnlocked(k, ctx, Object.keys(have))).map((k) => k.id);
  for (const id of fresh) have[id] = Date.now();
  ls.put('badges', have);
  const kitsNew = KITS.filter((k) => kitUnlocked(k, ctx, Object.keys(have)) && !kitsBefore.includes(k.id));
  if (quiet) return;
  toast(fresh.length === 1 ? t('w9.lk.new1', { b: t(`w9.b.${fresh[0]}.t`) }) : t('w9.lk.newN', { n: fresh.length }));
  if (kitsNew.length) setTimeout(() => toast(t('w9.lk.kitNew', { k: t(`w9.kit.${kitsNew[0].id}`) })), 3500);
}
function renderLocker() {
  const ctx = ctxNow(), have = ls.get('badges', {}), ids = Object.keys(have);
  const kits = KITS.map((k) => {
    const open = kitUnlocked(k, ctx, ids), on = prefs.kit === k.id;
    const need = k.need?.odo != null ? t('w9.lk.needKm', { km: k.need.odo }) : k.need ? t('w9.lk.needBadge', { b: t(`w9.b.${k.need.badge}.t`) }) : '';
    return `<button type="button" class="kit${on ? ' on' : ''}" data-kit="${k.id}" ${open ? '' : 'disabled'} aria-pressed="${on}">
      <i class="sw" data-c="${k.c.join(',')}"></i><b>${esc(t('w9.kit.' + k.id))}</b><small>${esc(open ? (on ? t('w9.lk.wearing') : t('w9.lk.wear')) : need)}</small></button>`;
  }).join('');
  if ($('kitList').dataset.h !== kits) {
    $('kitList').dataset.h = kits; $('kitList').innerHTML = kits;
    $('kitList').querySelectorAll('.sw').forEach((i) => { const [a, b] = i.dataset.c.split(','); i.style.background = `linear-gradient(${a} 0 62%, ${b} 62% 100%)`; });
    $('kitList').querySelectorAll('[data-kit]').forEach((b) => b.onclick = () => { prefs.kit = b.dataset.kit; savePrefs(); applyKit(); $('kitList').dataset.h = ''; renderLocker(); });
  }
  const badges = BADGES.map((b) => {
    const at = have[b.id];
    return `<li class="${at ? 'got' : ''}"><b>${esc(t(`w9.b.${b.id}.t`))}</b><small>${esc(t(`w9.b.${b.id}.d`))}</small>${at ? `<em>${esc(new Date(at).toLocaleDateString(lang))}</em>` : ''}</li>`;
  }).join('');
  if ($('badgeList').dataset.h !== badges) { $('badgeList').dataset.h = badges; $('badgeList').innerHTML = badges; }
  set('badgeCount', `${ids.length} / ${BADGES.length}`);
}

/* ---------------- loops ---------------- */
let lastTick = performance.now(), lastStatSave = 0;
function tick() {
  const now = performance.now(), dt = (now - lastTick) / 1000; lastTick = now;
  if (real()) {
    if (S.odo != null && S.odo > (odoMax() ?? -1)) ls.put('odoMax', S.odo);
    const v = S.speed ?? 0;
    if (dt < 3) {
      if (S.light && v > 3) stats.lightKm += (v * dt) / 3600;
      if (S.power > stats.maxW) stats.maxW = S.power;
      if (S.vmax >= 20 && v >= S.vmax - 0.5) stats.topHit = true;
    }
    if (now - lastStatSave > 10e3) { lastStatSave = now; ls.put('stats', stats); }
  }
  renderTripTile();
}

function renderConnLog() {
  const el = $('connLog'); if (!el) return;
  const txt = connLines().join('\n');
  if (el.textContent !== txt) { el.textContent = txt; el.scrollTop = el.scrollHeight; }
}
export function initFeatures() {
  onConnLog(renderConnLog); renderConnLog();
  $('connCopy').onclick = async () => {
    const txt = `W9 Custom ${APP_VERSION} · ${navigator.userAgent}\n` + connLines().join('\n');
    try { await navigator.clipboard.writeText(txt); toast(t('w9.cl.copied')); } catch { toast(t('w9.cl.copyFail')); }
  };
  $('connClear').onclick = () => clearConnLog();
  $('rtKeep').value = String(prefs.rtKeep); $('rtKeep').onchange = (e) => { prefs.rtKeep = +e.target.value; savePrefs(); renderTripTile(); };
  $('kwhPrice').value = String(prefs.kwhPrice); $('kwhPrice').onchange = (e) => { const v = parseFloat(e.target.value); if (v >= 0 && v < 5) { prefs.kwhPrice = v; savePrefs(); renderCharging(); } };
  if (initFeatures.done) return; initFeatures.done = true;
  applyKit();
  $('pipPrev').innerHTML = catSVG();
  $('stAdd').onclick = () => addTrip($('stName').value, parseFloat($('stKm').value) / (U() === 'imperial' ? 0.621371 : 1));
  $('stFromLast').onclick = () => { const r = hist[0]; if (r) addTrip($('stName').value || t('w9.st.defName', { n: prefs.trips.length + 1 }), r.dist); };
  $('findSave').onclick = () => { parkHere(); toast(t('w9.find.saving')); };
  $('rtCard').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('rtCard').click(); } };
  $('rtCard').onclick = () => {
    if (prefs.trips.length < 2) return;
    const i = prefs.trips.findIndex((x) => x.id === prefs.tripSel);
    prefs.tripSel = prefs.trips[(i + 1) % prefs.trips.length].id; savePrefs(); renderTripTile();
  };
  refreshHist().then(() => { checkBadges(true); renderTripTile(); });
  if (!isOff('timers')) setInterval(() => { if (!st.quiet) tick(); }, 1000);
  if (!isOff('timers')) setInterval(() => { if (st.quiet) return; refreshHist().then(() => checkBadges(false)); }, 20e3);
  if (!isOff('timers')) setInterval(() => { if (st.quiet || !moreOpen()) return; renderHealth(); renderCharging(); renderTripList(); renderFind(); renderInfo(); renderLocker(); }, 1500);
  addEventListener('hashchange', () => setTimeout(() => { if (moreOpen()) { refreshHist().then(() => { renderHealth(); renderCharging(); renderTripList(); renderFind(); renderInfo(); renderLocker(); }); } }, 60));
}
