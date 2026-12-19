// Onglet Trottinette : profils, modes, interrupteurs, profils perso, Boost, préchauffage, limitation 25 km/h.
import { $, ls, haptic, esc } from './util.js';
import { S, st, prefs, savePrefs, linked, ble, danger, modeName, hooks } from './state.js';
import { set, toast, confirm2 } from './ui.js';
import { t } from './i18n.js';
import { MODES, capOf } from './protocol.js';
import { PROFILES, BRIDAGE_KMH, WARM_C } from './control.js';
import { ctl, act, hello, writeOk } from './link.js';

const customs = () => ls.get('custom', []);
const pname = (k, p) => (k && t(`prof.${k}.name`) !== `prof.${k}.name` ? t(`prof.${k}.name`) : p.name);
const matches = (p) => p.mode === S.mode && (p.mode !== 3 || Math.min(p.vmax, ctl.bridage() ? BRIDAGE_KMH : 99) === S.vmax)
  && p.cruise === S.cruise && p.kickStart === S.kickStart;
const desc = (p) => `${modeName(p.mode)} · ${capOf(p.mode, p.vmax, S.speedMax)} km/h · ${t(p.cruise ? 'prof.cruise' : 'prof.noCruise')} · ${t(p.kickStart ? 'prof.kick' : 'prof.zero')}`;

let capsFor; // bornes (lecture 62) pour lesquelles les plafonds affichés ont été calculés
export function buildSettings() {
  $('profiles').innerHTML = Object.entries(PROFILES).map(([k, p]) =>
    `<button class="prof${p.risky ? ' risky' : ''}" type="button" data-p="${k}"><b>${pname(k, p)}</b><small>${desc(p)}</small><small>${t(`prof.${k}.why`)}</small></button>`).join('');
  $('profiles').querySelectorAll('.prof').forEach((b) => b.onclick = () => {
    const k = b.dataset.p, p = PROFILES[k];
    if (p.risky && !confirm(t('prof.riskyAsk', { n: pname(k, p), v: p.vmax }))) return;
    act(() => ctl.apply({ ...p, key: k }, { danger: danger() }));
  });
  capsFor = S.speedMax;
  $('modeBtns').innerHTML = MODES.map((m, i) => {
    // W9: per-mode caps not measured yet (the iX4 values would be wrong), only the last mode follows "max speed".
    const w9 = st.model === 'w9', c = w9 ? null : capOf(i, null, S.speedMax);
    return `<button type="button" data-m="${i}">${modeName(i)}<br><small>${c ? c + ' km/h' : w9 && i < 3 ? '&nbsp;' : t('set.adjustable')}</small></button>`;
  }).join('');
  $('modeBtns').querySelectorAll('button').forEach((b) => b.onclick = () => act(() => ctl.setOne('mode', +b.dataset.m)));
  $('quickMode').innerHTML = $('modeBtns').innerHTML; // mêmes boutons de mode, sur le compteur (ambiance Sport)
  $('quickMode').querySelectorAll('button').forEach((b) => b.onclick = () => act(() => ctl.setOne('mode', +b.dataset.m)));
  document.querySelectorAll('.tg').forEach((b) => b.onclick = () => {
    const k = b.dataset.k, cur = k === 'lock' ? S.locked : S[k];
    if (cur == null) return toast(t('set.waitData'));
    act(() => ctl.setOne(k, !cur));
  });
  $('warmProf').innerHTML = Object.entries(PROFILES).filter(([k]) => k !== 'pluie' && k !== 'eco').map(([k, p]) => `<option value="${k}">${pname(k, p)}</option>`).join('');
  $('warmProf').value = ctl.warmCfg().profile;
  renderCustoms();
  const o = ctl.origin(); if (o) renderOrigin(o);
  $('gate').hidden = writeOk();
}
function renderCustoms() {
  $('customList').innerHTML = customs().map((p, i) =>
    `<li><button class="btn" type="button" data-a="${i}"><b>${esc(p.name)}</b>&nbsp;<small>${desc(p)}</small></button><button class="btn danger del" type="button" data-d="${i}">${t('btn.delete')}</button></li>`).join('');
  $('customList').querySelectorAll('[data-a]').forEach((b) => b.onclick = () => act(() => ctl.apply(customs()[+b.dataset.a], { danger: danger() })));
  $('customList').querySelectorAll('[data-d]').forEach((b) => confirm2(b, () => { const c = customs(); c.splice(+b.dataset.d, 1); ls.put('custom', c); renderCustoms(); }));
}
export const renderOrigin = (o) => { delete $('originTxt').dataset.i18n; $('originTxt').textContent = desc(o); };
export function renderSettings() {
  if (S.speedMax !== capsFor) buildSettings(); // bridée / débridée sur la trottinette : plafonds affichés à jour
  $('quickMode').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.m === S.mode));
  const left = ctl.boost.end ? Math.max(0, Math.ceil((ctl.boost.end - Date.now()) / 1000)) : 0;
  for (const id of ['boostBtn', 'boostDash', 'boostBig']) {
    $(id).classList.toggle('on', !!left); set(id, left ? t('set.boostLeft', { s: left }) : 'BOOST');
    $(id).disabled = !left && (ctl.bridage() || danger());
  }
  if ($('v-set').hidden) return;
  $('setNeedLink').hidden = linked();
  for (const el of $('v-set').querySelectorAll('.card:not(#gate):not(#setNeedLink), .profiles')) el.classList.toggle('locked', !linked() && !el.querySelector('#originBtn'));
  $('profiles').querySelectorAll('.prof').forEach((b) => b.classList.toggle('on', matches(PROFILES[b.dataset.p])));
  $('modeBtns').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.m === S.mode));
  document.querySelectorAll('.tg').forEach((b) => b.classList.toggle('on', !!(b.dataset.k === 'lock' ? S.locked : S[b.dataset.k])));
  $('vmaxIn').max = Math.min(ctl.bridage() ? BRIDAGE_KMH : 45, ls.get('overTop', false) === true ? 45 : S.speedMax ?? 45);
  const scootLim = S.speedMax <= 25; // bridée sur la trottinette (lecture 62)
  document.body.classList.toggle('scootlim', scootLim); $('bridScoot').hidden = !scootLim;
  set('vmaxTxt', st.model === 'w9' ? t('w9.vmaxTxt') : t('set.vmaxTxt', { m: capOf(0, null, S.speedMax), e: capOf(1, null, S.speedMax), r: capOf(2, null, S.speedMax) }));
  const w = ctl.warmCfg(); $('warmBtn').setAttribute('aria-pressed', String(w.on)); set('warmBtn', t(w.on ? 'set.warmOff' : 'set.warmOn'));
  $('tapBoost').checked = !!prefs.tapBoost;
  const brid = ctl.bridage(); $('bridBtn').setAttribute('aria-pressed', String(brid)); set('bridBtn', t(brid ? 'set.bridOff' : 'set.bridOn'));
}
$('gateOk').onclick = () => { localStorage.setItem('ix4.writeOk', '1'); $('gate').hidden = true; toast(t('gate.done')); };
$('warmBtn').onclick = () => { const w = ctl.warmCfg(); ctl.setWarmup({ ...w, on: !w.on }); toast(t(w.on ? 'warm.offToast' : 'warm.onToast', { w: WARM_C })); hooks.render(); };
$('warmProf').onchange = (e) => ctl.setWarmup({ ...ctl.warmCfg(), profile: e.target.value });
$('tapBoost').onchange = (e) => { prefs.tapBoost = e.target.checked; savePrefs(); };
$('vmaxIn').oninput = () => { $('vmaxOut').textContent = $('vmaxIn').value; };
$('vmaxApply').onclick = () => act(() => ctl.setOne('vmax', +$('vmaxIn').value));
const boostClick = () => (ctl.boost.end ? act(() => ctl.stopBoost()) : act(() => ctl.startBoost(+$('boostSec').value, { danger: danger() })));
$('boostBtn').onclick = boostClick; $('boostDash').onclick = boostClick;
// BOOST du profil sportif : un appui pour lancer, un appui pour arrêter (choix du pilote ; bloqué si alerte ou limitation).
$('boostBig').onclick = () => { haptic(40); boostClick(); };
$('customSave').onclick = () => {
  const name = $('customName').value.trim();
  if (!name || S.vmax == null) return toast(t(name ? 'set.waitData' : 'set.needName'));
  ls.put('custom', [...customs(), { name, ...ctl.snapshot() }]); $('customName').value = ''; renderCustoms(); toast(t('set.customSaved', { n: name }));
};
$('originBtn').onclick = () => { const o = ctl.origin(); if (!o) return toast(t('set.originNone')); act(() => ctl.apply(o)); };

/* ---------------- limitation 25 km/h discrète (« mode police ») ---------------- */
// Appui long 1 s sur le compteur = activée, 3 s = retirée (avec confirmation).
// Le drapeau est gardé tout de suite (localStorage) et l'écran passe en « Trajet quotidien » sans rien au-dessus de 25 km/h ;
// la trottinette reçoit ÉCO + 25 km/h, relus ; si elle n'est pas connectée, c'est appliqué dès la connexion (tick).
async function setPolice(on) {
  if (!on) { await ctl.setBridage(false); hooks.applyStyle(); hooks.render(); return toast(t('set.bridLifted')); }
  haptic([30, 40, 30]);
  try { if (ble()) await hello(); } catch { /* on réessaiera */ }
  const p = ctl.setBridage(true);
  hooks.applyStyle(); hooks.render();
  try { await p; toast(t('pol.on')); } catch { toast(t(linked() ? 'pol.retry' : 'pol.pending')); }
}
const togglePolice = () => (ctl.bridage() ? confirm(t('set.bridAsk')) && setPolice(false) : setPolice(true));
$('bridBtn').onclick = togglePolice;
let pressT = null;
$('gauge').addEventListener('pointerdown', () => {
  clearTimeout(pressT); // deux doigts : un seul minuteur
  pressT = ctl.bridage() ? setTimeout(() => { haptic(80); togglePolice(); }, 3000) : setTimeout(() => setPolice(true), 1000);
});
$('gauge').addEventListener('contextmenu', (e) => e.preventDefault());
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('gauge').addEventListener(ev, () => clearTimeout(pressT));
