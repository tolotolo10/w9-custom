// Meadow scene on the dashboard: hills and road scroll with the REAL speed from the scooter, the wheels turn to match,
// and Pip the cat reacts to the scooter's own data: riding, headlight, brake, low battery.
// Lives inside #gauge, so the long-press shortcut on the dashboard (discreet 25 km/h limiter) keeps working.
import { $, reduceMotion } from './util.js';
import { S, st, nf, spd, U, modeName } from './state.js';
import { capOf } from './protocol.js';
import { UNITS } from './calc.js';
import { t } from './i18n.js';
import { catSVG } from './cat.js';

const P = 390; // one period of the hill drawings, px
const rep = (d, extra = '') => [0, 1, 2].map((i) => `<g transform="translate(${i * P} 0)"><path d="${d}"/>${extra}</g>`).join('');
const FAR = 'M0 120 L0 70 C60 30 120 30 195 62 C260 90 320 40 390 70 L390 120 Z';
const NEAR = 'M0 90 L0 50 C70 20 140 60 200 44 C260 28 320 52 390 50 L390 90 Z';
const STARS = [[40, 96, 1.4], [120, 110, 1.1], [170, 62, 1.6], [232, 98, 1.2], [262, 40, 1.3], [360, 124, 1.1], [210, 20, 1], [90, 30, 1.2], [320, 70, 1]];

let el = null, far, near, road, spR, spF, speedEl, unitEl, modeEl, tripEl;
let off = 0, ang = 0, last = 0, shown = 0, prevTxt = '', prevCls = '', prevMode = '', prevTrip = '';

export function initScene() {
  const host = $('gauge'); if (!host || $('scene')) return;
  host.insertAdjacentHTML('afterbegin', `<div id="scene" class="scene">
    <div class="sc-orb" aria-hidden="true"><i></i></div>
    <svg class="sc-stars" viewBox="0 0 390 150" preserveAspectRatio="xMinYMin slice" aria-hidden="true">${STARS.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</svg>
    <i class="sc-cloud c1" aria-hidden="true"></i><i class="sc-cloud c2" aria-hidden="true"></i>
    <svg class="sc-far" viewBox="0 0 1170 120" aria-hidden="true">${rep(FAR)}</svg>
    <svg class="sc-near" viewBox="0 0 1170 90" aria-hidden="true">${rep(NEAR, '<circle class="bush" cx="120" cy="50" r="10"/>')}</svg>
    <div class="sc-road" aria-hidden="true"></div>
    <div class="sc-cat">${catSVG()}</div>
    <div class="sc-speed"><b id="scSpeed">0</b><span id="scUnit">km/h</span></div>
    <span id="scMode" class="sc-chip" hidden></span>
    <span id="scTrip" class="sc-chip sc-trip" hidden></span>
  </div>`);
  $('scene').querySelectorAll('.sc-stars circle').forEach((c, i) => { c.style.animationDelay = `-${(i * 0.37).toFixed(2)}s`; });
  el = $('scene'); far = el.querySelector('.sc-far'); near = el.querySelector('.sc-near'); road = el.querySelector('.sc-road');
  spR = el.querySelector('#pipSpokeR'); spF = el.querySelector('#pipSpokeF');
  speedEl = $('scSpeed'); unitEl = $('scUnit'); modeEl = $('scMode'); tripEl = $('scTrip');
  last = performance.now(); requestAnimationFrame(frame);
}

function frame(now) {
  if (st.quiet) { last = now; setTimeout(() => requestAnimationFrame(frame), 250); return; } // connecting: leave the phone free for Bluetooth
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (document.hidden || $('v-dash').hidden) return;
  const v = Math.max(0, S.speed ?? 0);
  shown += (v - shown) * Math.min(1, dt * 6); // smooth between frames (~3 per second from the scooter)
  if (shown > 0.3 && !reduceMotion) { off += shown * 6 * dt; ang = (ang + shown * 55 * dt) % 360; } // 18 km/h → near hills 108 px/s
  far.style.transform = `translateX(${-((off * 0.35) % P)}px)`;
  near.style.transform = `translateX(${-(off % P)}px)`;
  road.style.backgroundPositionX = `${-((off * 1.6) % 60)}px`;
  spR.setAttribute('transform', `rotate(${ang.toFixed(1)} 62 172)`); spF.setAttribute('transform', `rotate(${ang.toFixed(1)} 202 172)`);
  const txt = String(Math.round(spd(shown < 0.5 ? 0 : shown)));
  if (txt !== prevTxt) { prevTxt = txt; speedEl.textContent = txt; unitEl.textContent = UNITS[U()].speed; }
  const cls = ['scene', v > 1.5 ? 'riding' : '', S.light ? 'lights' : '', S.battery != null && S.battery <= 15 ? 'tired' : '', S.brake && v > 1 ? 'braking' : ''].filter(Boolean).join(' ');
  if (cls !== prevCls) { prevCls = cls; el.className = cls; }
  const cap = S.mode != null ? capOf(S.mode, S.vmax, S.speedMax) : null;
  const m = S.mode != null ? `${modeName(S.mode)}${cap ? ' · ' + cap : ''}` : '';
  if (m !== prevMode) { prevMode = m; modeEl.textContent = m; modeEl.hidden = !m; }
  const tv = st.trip?.vmax > 1 ? `${t('dash.tripMax')} ${nf(spd(st.trip.vmax))}` : '';
  if (tv !== prevTrip) { prevTrip = tv; tripEl.textContent = tv; tripEl.hidden = !tv; }
}
