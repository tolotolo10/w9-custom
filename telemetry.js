// Trames reçues : décodage, contrôles de cohérence, chrono 0 → 45 et records, double appui Boost, enregistreur.
import { $, ls, haptic } from './util.js';
import { S, st, records, prefs, ble, real, linked, danger, nf, spd, U, ALERT } from './state.js';
import { makeAlerter } from './alerts.js';
import { makeResistance, addDay } from './battery.js';
import { set, toast, say } from './ui.js';
import { t } from './i18n.js';
import { capOf, parseFrame, decodeReport, decodeLimits, hex } from './protocol.js';
import { makeChrono, makeDoubleTap, UNITS } from './calc.js';
import { ctl, writeOk, act, readLimits } from './link.js';
import { makeGauge } from './soc.js';
import { addFrame } from './rawlog.js';
import { makeHealth } from './health.js';

/* ---------------- honest battery % (soc.js) ---------------- */
// The scooter's own % follows the instant voltage (jumps on hills, ~68 % shown when the pack is ~20 %).
// We show ours instead: resting voltage as the starting point, then amp-hours counted while riding.
export const gauge = { g: null, savedAt: 0, lastUsed: 0, restDone: false };
export const health = makeHealth(ls.get('health', {}));
export const saveHealth = () => ls.put('health', health.h);
// The gauge counts amp-hours against the capacity battery health has measured, once it has (else 14 Ah on the label).
export function resetGauge() { gauge.g = makeGauge({ capAh: health?.capacity?.() ?? 14, offset: +prefs.vOffset || 0, saved: ls.get('gauge', null) }); gauge.lastUsed = 0; gauge.restDone = false; }
resetGauge();
function feedGauge(r) {
  if (r.voltage == null) return;
  const g = gauge.g.feed(performance.now(), r.voltage, r.current ?? 0);
  if (g.soc == null) return;
  S.battery = Math.round(g.soc); S.battSrc = g.src; S.restV = g.restV;
  const now = Date.now();
  if (ble()) { // battery health: amp-hours used, and one settled resting reading per stop (parked ≥ 1 min, voltage recovered)
    const d = g.usedAh - gauge.lastUsed; gauge.lastUsed = g.usedAh; if (d > 0) health.addAh(d);
    if (g.restSince == null) gauge.restDone = false;
    else if (!gauge.restDone && g.src === 'rest' && performance.now() - g.restSince > 60e3) {
      gauge.restDone = true;
      const ev = health.rest(g.soc, now); saveHealth();
      if (ev === 'charge') toast(t('w9.ch.seen', { p: Math.round(g.soc) }));
    }
  }
  if (now - gauge.savedAt > 5000 && ble()) {
    gauge.savedAt = now; ls.put('gauge', { soc: g.soc, at: now });
    if (g.src === 'rest' && g.restV) ls.put('restV', { v: g.restV, at: g.restAt, soc: g.soc });
  }
}

export const chrono = makeChrono();
const tap = makeDoubleTap();
const alerter = makeAlerter();
// Santé batterie (estimation, lecture seule) : résistance interne mesurée pendant les accélérations, vraie trottinette seulement.
export const battR = { live: makeResistance(), day: null, today: [] };
function feedBattery(now, r) {
  if (!ble() || r.current == null) return;
  const x = battR.live.feed(now, S.voltage, r.current); if (x == null) return;
  const d = new Date().toISOString().slice(0, 10); if (battR.day !== d) { battR.day = d; battR.today = []; }
  battR.today.push(x);
  if (battR.today.length % 10 === 0) ls.put('battR', addDay(ls.get('battR', []), d, battR.today));
} // batterie faible, survitesse, moteur chaud : une annonce au franchissement
export const tele = { badSpeed: 0 }; // trames à vitesse absurde ignorées (affichées en alerte)

/* ---------------- chrono 0 → 45 et records ---------------- */
export function chronoTarget() {
  const cap = S.mode != null && S.vmax != null ? capOf(S.mode, S.vmax, S.speedMax) : 45;
  return cap >= 10 && cap < 45 ? cap : 45; // bridé ou mode lent : 0 → plafond
}
export function feedChrono(tMs, kmh) {
  const was = chrono.state;
  chrono.feed(tMs, kmh, chronoTarget());
  if (was === chrono.state || (chrono.state !== 'done' && chrono.state !== 'fail')) return;
  const done = chrono.state === 'done', r1 = (x) => Math.round(x * 10) / 10;
  st.chronoZero = !done;
  if (done) st.chronoLast = { target: chrono.target, s: r1(chrono.result), at: Date.now() };
  if (!real()) { if (done) toast(t('chrono.demo', { s: nf(st.chronoLast.s, 1) })); return; }
  if (done) ls.put('chronoLast', st.chronoLast);
  // Records 0→25, 0→35, 0→45 (et 0→plafond si bridé) : un essai raté garde les temps intermédiaires déjà passés.
  const beaten = Object.entries(chrono.splits).map(([k, v]) => [+k, r1(v)]).filter(([k, v]) => !records.chrono[k] || v < records.chrono[k]);
  if (!beaten.length) return;
  for (const [k, v] of beaten) records.chrono[k] = v;
  ls.put('records', records); haptic(60);
  toast(t('chrono.newRec', { s: beaten.map(([k, v]) => `0 → ${k} : ${nf(v, 1)} s`).join(' · ') }));
}

/* ---------------- trames ---------------- */
const rawLog = [];
export function onFrame(u8) {
  const now = performance.now(); // horodatage à la réception : base du chrono
  const hx = hex(u8);
  rawLog.unshift(hx); rawLog.length = Math.min(rawLog.length, 12);
  if (ble()) addFrame(hx); // ride recorder (real scooter only)
  const f = parseFrame(u8), lim = decodeLimits(f);
  if (lim) { Object.assign(S, lim); return; }
  const r = decodeReport(f);
  if (!r) return;
  // Vitesse max changée sans nous (bridage / débridage sur la trottinette) : relire les bornes.
  if (r.vmax != null && S.vmax != null && r.vmax !== S.vmax && ble() && writeOk()) readLimits().catch(() => {});
  // Vitesse brute = dixièmes de km/h (0x01C2 = 450 → 45,0 km/h, capture à 45 km/h). Valeur absurde ignorée.
  if (r.speed > 80) { delete r.speed; tele.badSpeed++; }
  // Puissance = tension × courant (PROTOCOL.md) : > 1 000 W en pleine accélération est normal (800 W nominal, pointe ≈ 48 V × 25 A).
  // Valeur incohérente avec V × I (trame abîmée) : on recalcule.
  if (r.power != null && r.voltage > 0 && r.current != null && Math.abs(r.power - r.voltage * r.current) > 50 + 0.2 * r.voltage * r.current) r.power = Math.round(r.voltage * r.current * 10) / 10;
  if (r.battery != null) { S.battScooter = r.battery; if (gauge.g.soc != null || st.manualOn) delete r.battery; } // scooter's own %, shown small
  Object.assign(S, r);
  if (!st.manualOn) feedGauge(r);
  if (r.current != null && tap.feed(now, r.current) && prefs.tapBoost && writeOk() && !ctl.boost.end && (ble() || st.simTimer)) { haptic([40, 40, 40]); act(() => ctl.startBoost(30, { danger: danger() })); }
  if (r.speed != null) feedChrono(now, r.speed);
  feedBattery(now, r);
  if (linked()) for (const k of alerter({ ...S, battLow: prefs.battLow, over: prefs.over, warn: ALERT.tempWarn, hot: ALERT.tempHot }, Date.now()))
    say(t('say.' + k, { b: nf(S.battery), v: `${nf(spd(prefs.over))} ${UNITS[U()].speed}`, t: nf(S.motorTemp) }), { strong: k === 'hot' });
  const trip = st.trip;
  if (r.motorTemp != null) trip.tmax = Math.max(trip.tmax ?? -99, r.motorTemp);
  if (S.battery != null) trip.bmin = Math.min(trip.bmin ?? 999, S.battery);
  if (r.power != null) trip.wmax = Math.max(trip.wmax, r.power);
  if (r.odo != null) { const tr = ls.get('tires', {}); if (real() && tr.last && tr.odoAt == null) ls.put('tires', { ...tr, odoAt: r.odo }); }
}

setInterval(() => { if (!$('v-more').hidden) set('raw', rawLog.join('\n')); }, 1000);

/* ---------------- saisie manuelle ---------------- */
$('manSpeed').oninput = (e) => { S.speed = +e.target.value; set('manSpeedV', e.target.value); feedChrono(performance.now(), S.speed); };
$('manBatt').oninput = (e) => { S.battery = +e.target.value; set('manBattV', e.target.value); };
