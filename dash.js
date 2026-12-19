// Compteur : jauge, aiguille à chaque image, tuiles toutes les 200 ms, autonomie, chrono, alertes.
import { $, ls, reduceMotion } from './util.js';
import { S, st, prefs, records, cons, consNow, linked, reconnecting, real, ALERT, U, nf, spd, dst, hm, modeName } from './state.js';
import { cache, set } from './ui.js';
import { t } from './i18n.js';
import { capOf } from './protocol.js';
import { WARM_C } from './control.js';
import { UNITS, estimateRange, season, TIRE_PROFILES, CHRONO_SPLITS } from './calc.js';
import { ctl } from './link.js';
import { chrono, chronoTarget, tele } from './telemetry.js';
import { currentTemp, renderG } from './sensors.js';
import { renderSettings } from './settings.js';

/* ---------------- jauge ---------------- */
let gaugeMax = 50;
const ang = (v) => (225 - (270 * Math.min(Math.max(v, 0), gaugeMax)) / gaugeMax) * Math.PI / 180;
const pt = (v, r) => [100 + r * Math.cos(ang(v)), 100 - r * Math.sin(ang(v))];
export function drawGauge() {
  gaugeMax = U() === 'imperial' ? 30 : 50;
  let h = '';
  for (let v = 0; v <= gaugeMax; v += 2.5) {
    const maj = v % 10 === 0, [x1, y1] = pt(v, maj ? 62 : 66), [x2, y2] = pt(v, 70);
    h += `<line class="${maj ? 'maj' : ''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
    if (maj) { const [tx, ty] = pt(v, 53); h += `<text x="${tx}" y="${ty}">${v}</text>`; }
  }
  $('ticks').innerHTML = h;
  for (const el of document.querySelectorAll('[data-u]')) el.textContent = UNITS[U()][el.dataset.u];
  cache.clear();
}
$('battSegs').innerHTML = '<i></i>'.repeat(10);

/* ---------------- animation de démarrage : 0 → 45 km/h en 1,2 s puis retour avec rebond (0,8 s) ---------------- */
export const animOn = !reduceMotion && (ls.get('style', {}).anim ?? true);
let sweep = animOn ? { t0: performance.now() + 900 } : null; // démarre quand l'écran d'accueil s'efface
export const startSweep = (delay) => { sweep = { t0: performance.now() + delay }; };
const easeOut = (p) => 1 - (1 - p) ** 3;
function bounceOut(p) { // retombée avec un petit rebond
  const n = 7.5625, d = 2.75;
  if (p < 1 / d) return n * p * p;
  if (p < 2 / d) return n * (p -= 1.5 / d) * p + 0.75;
  if (p < 2.5 / d) return n * (p -= 2.25 / d) * p + 0.9375;
  return n * (p -= 2.625 / d) * p + 0.984375;
}
function sweepValue(now) {
  const e = (now - sweep.t0) / 1000, top = spd(45);
  if (e < 0) return 0;
  if (e < 1.2) return top * easeOut(e / 1.2);
  if (e < 2.0) return top * (1 - bounceOut((e - 1.2) / 0.8));
  sweep = null; return null;
}

/* ---------------- rendu (requestAnimationFrame : s'arrête tout seul en arrière-plan) ---------------- */
let shown = 0, lastFrameT = performance.now(), lastSlow = 0;
export function frame(now) {
  if (st.quiet) { lastFrameT = now; setTimeout(() => requestAnimationFrame(frame), 250); return; } // connecting: leave the phone free for Bluetooth
  const dt = Math.min(0.1, (now - lastFrameT) / 1000); lastFrameT = now;
  const target = sweep ? sweepValue(now) : null;
  const want = target ?? spd(S.speed ?? 0);
  shown = target != null ? target : shown + (want - shown) * Math.min(1, dt * 12); // interpolation douce entre trames
  $('arc').style.strokeDasharray = `${(Math.min(shown, gaugeMax) / gaugeMax) * 100} 101`;
  $('arc').style.opacity = shown < 0.3 ? 0 : 1;
  const [tx, ty] = pt(shown, 80), tip = $('tip'); // pastille au bout de l'anneau (façon anneaux Activité)
  tip.setAttribute('cx', tx.toFixed(2)); tip.setAttribute('cy', ty.toFixed(2)); tip.style.opacity = shown < 0.3 ? 0 : 1;
  set('speed', String(Math.round(shown)));
  const lv = shown < gaugeMax * 0.45 ? 'lo' : shown < gaugeMax * 0.75 ? 'mid' : 'hi'; // couleur du chiffre selon la vitesse
  if ($('speed').dataset.lv !== lv) $('speed').dataset.lv = lv;
  renderG();
  if (now - lastSlow > 200) { lastSlow = now; render(); }
  requestAnimationFrame(frame);
}

export function render() {
  const sp = S.speed ?? 0, trip = st.trip;
  $('speed').setAttribute('aria-label', `${Math.round(spd(sp))} ${UNITS[U()].speed}`);
  const cap = S.mode != null && S.vmax != null ? capOf(S.mode, S.vmax, S.speedMax) : null;
  $('vmaxMark').style.opacity = cap == null ? 0 : 1;
  if (cap != null) {
    const [x1, y1] = pt(spd(cap), 74), [x2, y2] = pt(spd(cap), 88), mk = $('vmaxMark');
    mk.setAttribute('x1', x1); mk.setAttribute('y1', y1); mk.setAttribute('x2', x2); mk.setAttribute('y2', y2);
  }
  set('vmax', cap == null ? '--' : nf(spd(cap)));
  $('scootLim').hidden = !(S.speedMax <= 25); // bridée sur la trottinette (lecture 62)
  const m = $('mode'); set('mode', S.mode != null ? modeName(S.mode) : '--'); m.className = `badge m${S.mode ?? ''}`;
  // batterie + autonomie
  set('batt', nf(S.battery));
  const low = S.battery != null && S.battery <= prefs.battLow;
  $('battCard').classList.toggle('low', low);
  [...$('battSegs').children].forEach((el, i) => el.classList.toggle('f', S.battery != null && i < Math.round(S.battery / 10)));
  $('lowBatt').hidden = !(low && linked());
  set('lowBattPct', `${nf(S.battery)} %`);
  renderRange();
  // vitesse max du trajet + record
  set('tripMaxV', nf(spd(trip.vmax)));
  $('tripMax').classList.toggle('up', sp > 1 && sp >= trip.vmax - 0.05);
  $('recBadge').hidden = !(real() && sp > 1 && records.vmax > 0 && sp >= records.vmax);
  renderChrono();
  // trajet
  set('trip', nf(dst(trip.dist), 1)); set('dur', hm(trip.moveSec));
  set('avg', nf(trip.moveSec > 5 ? spd(trip.dist / (trip.moveSec / 3600)) : 0));
  const wk = cons.whKm(); set('consV', wk && cons.s.km >= 0.5 ? nf(U() === 'imperial' ? wk * 1.609344 : wk, 1) : '--');
  set('consU', U() === 'imperial' ? 'Wh/mi' : 'Wh/km'); set('lightV', S.light == null ? '--' : t(S.light ? 'gen.on' : 'gen.off'));
  set('temp', nf(S.motorTemp)); set('watt', nf(S.power)); set('volt', nf(S.voltage, 1)); set('amp', nf(S.current, 1));
  set('odo', nf(S.odo == null ? null : dst(S.odo))); set('pG', nf(trip.gmax, 2)); set('pB', nf(trip.bmin));
  for (const [id, k] of [['fLight', 'light'], ['fBrake', 'brake'], ['fCruise', 'cruise'], ['fLock', 'locked'], ['fKick', 'kickStart']]) $(id).classList.toggle('on', !!S[k]);
  $('fBrid').classList.toggle('on', ctl.bridage());
  document.body.classList.toggle('police', ctl.bridage());
  document.body.classList.toggle('overspeed', !!prefs.over && linked() && sp > prefs.over);
  // Reconnexion en cours : le compteur reste affiché, grisé (pas d'écran vide en roulant), vitesse effacée par link.js.
  const live = linked() || reconnecting();
  document.body.classList.toggle('stale', reconnecting());
  document.body.classList.toggle('riding', live && sp > 5); // en roulant : barre d'onglets masquée en paysage
  $('empty').hidden = live; $('live').hidden = !live; $('tripMax').hidden = !live;
  renderSettings(); renderAlerts();
}

/* ---------------- autonomie (formule complète : calc.js estimateRange + README) ---------------- */
function renderRange() {
  const T = currentTemp(), tp = TIRE_PROFILES[prefs.tireProf], tires = ls.get('tires', {});
  // Riding: range at the CURRENT pace (consumption over the last ~1.5 km: hills, wind, speed), else the long-term average.
  const live = (S.speed ?? 0) > 3 && consNow.s.km >= 0.3 && consNow.whKm() > 3;
  const r = estimateRange({ soc: S.battery, temp: T.t, whKm: live ? consNow.whKm() : cons.whKm(), measuredKm: live ? 99 : cons.s.km, mode: S.mode ?? 1, bar: tires.bar, targetBar: tp.min });
  set('range', r ? `≈ ${nf(dst(r.lo))}–${nf(dst(r.hi))} ${UNITS[U()].dist}` : `≈ -- ${UNITS[U()].dist}`);
  const s = season(T.t); if ($('seasonIco').dataset.s !== s) { $('seasonIco').dataset.s = s; $('seasonIco').innerHTML = `<use href="#i-${s}"/>`; }
  if (live) { set('rangeSrc', t('w9.range.live', { w: nf(U() === 'imperial' ? consNow.whKm() * 1.609344 : consNow.whKm()), u: U() === 'imperial' ? 'Wh/mi' : 'Wh/km' })); return; }
  set('rangeSrc', T.src === 'season' ? t('range.season', { t: nf(T.t) }) : T.src === 'cache' ? t('range.cache', { t: nf(T.t), h: T.age }) : t('range.live', { t: nf(T.t) }));
}

/* ---------------- chrono et records ---------------- */
function renderChrono() {
  const c = chrono, card = $('chronoCard'), last = st.chronoLast;
  set('chronoTitle', `0 → ${c.state === 'idle' ? chronoTarget() : c.target} km/h`);
  card.classList.toggle('run', c.state === 'run'); card.classList.toggle('done', c.state === 'done');
  set('chrono', c.state === 'run' ? nf(c.elapsed / 1000, 1) : c.state === 'done' ? nf(c.result, 1)
    : c.state === 'fail' || st.chronoZero ? nf(0, 1) : last ? nf(last.s, 1) : '--');
  const best = records.chrono[last?.target ?? 45];
  set('chronoLast', last ? `${nf(last.s, 1)} s` : '--'); set('chronoBest', best ? `${nf(best, 1)} s` : '--');
  const rc = (k) => (records.chrono[k] ? nf(records.chrono[k], 1) : '--');
  set('recVmax', records.vmax ? nf(spd(records.vmax)) : '--'); set('recGps', records.gps ? nf(spd(records.gps)) : '--');
  set('recC25', rc(25)); set('recC35', rc(35)); set('recChrono', rc(45));
  set('recVmax2', records.vmax ? `${nf(spd(records.vmax))} ${UNITS[U()].speed}` : '--');
  set('recGps2', records.gps ? `${nf(spd(records.gps))} ${UNITS[U()].speed}` : '--');
  set('recChrono2', CHRONO_SPLITS.map((k) => `${rc(k)} s`).join(' / '));
}

/* ---------------- alertes ---------------- */
function renderAlerts() {
  const a = [];
  if (S.motorTemp >= ALERT.tempHot) a.push(t('alert.hot', { t: S.motorTemp }));
  else if (S.motorTemp >= ALERT.tempWarn) a.push(t('alert.warm', { t: S.motorTemp }));
  if (S.voltage > 0 && S.voltage < ALERT.voltLow) a.push(t('alert.volt', { v: nf(S.voltage, 1) }));
  if (S.locked) a.push(t('alert.locked'));
  if (tele.badSpeed) a.push(t('alert.badSpeed', { n: tele.badSpeed }));
  let html = a.map((x) => `<div class="alert" role="alert"><svg><use href="#i-warn"/></svg>${x}</div>`).join('');
  if (ctl.warm.phase === 'warming') html += `<div class="alert info" role="status"><svg><use href="#i-timer"/></svg>${t('warm.alert', { t: nf(S.motorTemp), w: WARM_C })}</div>`;
  if (cache.get('alerts') !== html) { cache.set('alerts', html); $('alerts').innerHTML = html; }
}
