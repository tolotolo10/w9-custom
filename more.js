// Onglet Plus : préférences, pneus (rappels), profils d'affichage (style).
import { $, ls, haptic, reduceMotion, download } from './util.js';
import { APP_VERSION, S, st, prefs, savePrefs, U, nf, spd, dst, pressTxt, hooks } from './state.js';
import { cache, toast, banner, closeBanner, confirm2, say } from './ui.js';
import { t, lang, setLang } from './i18n.js';
import { UNITS, toPress, fromPress, TIRE_PROFILES, REMIND_DAYS, tireDue, hexRgb, rgbHex, lum, contrast, readable } from './calc.js';
import { ctl } from './link.js';
import { currentTemp, renderWake } from './sensors.js';
import { drawGauge, startSweep } from './dash.js';
import { allTrips, addTrip, getSamples, putSamples } from './store.js';
import { cellV, median, trend } from './battery.js';
import { battR } from './telemetry.js';
import { makeBackup, parseBackup } from './backup.js';

/* ---------------- préférences ---------------- */
export function buildPrefs() {
  $('langSel').value = lang; $('unitSel').value = U(); $('battSel').value = String(prefs.battLow);
  $('overSel').innerHTML = `<option value="0">${t('pref.off')}</option>` + [25, 30, 35, 40, 45].map((v) => `<option value="${v}">${nf(spd(v))} ${UNITS[U()].speed}</option>`).join('');
  $('overSel').value = String(prefs.over); $('soundSel').value = prefs.sound;
  $('tireProf').value = prefs.tireProf;
  $('tireDays').innerHTML = REMIND_DAYS.map((d) => `<option value="${d}">${t('tire.days', { d })}</option>`).join('');
  $('tireDays').value = String(prefs.tireDays);
  renderTires(); renderWake(); buildStyle();
}
$('langSel').onchange = async (e) => { prefs.lang = e.target.value; savePrefs(); await setLang(prefs.lang); hooks.afterLang(); };
$('unitSel').onchange = (e) => { prefs.units = e.target.value; savePrefs(); drawGauge(); buildPrefs(); };
$('gpsChk').checked = prefs.gpsTrace !== false;
$('gpsChk').onchange = (e) => { prefs.gpsTrace = e.target.checked; savePrefs(); };
$('battSel').onchange = (e) => { prefs.battLow = +e.target.value; savePrefs(); };
$('overSel').onchange = (e) => { prefs.over = +e.target.value; savePrefs(); };
$('soundSel').onchange = (e) => { prefs.sound = e.target.value; savePrefs(); say(t('say.test')); };
$('tireProf').onchange = (e) => { prefs.tireProf = e.target.value; savePrefs(); renderTires(); };
$('tireDays').onchange = (e) => { prefs.tireDays = +e.target.value; savePrefs(); renderTires(); };

/* ---------------- pneus ---------------- */
function renderTires() {
  const p = TIRE_PROFILES[prefs.tireProf], tr = ls.get('tires', {});
  $('tireTarget').textContent = t('tire.target', { p: pressTxt(p) });
  $('tireIn').step = U() === 'imperial' ? '1' : '0.1';
  $('tireIn').placeholder = nf(toPress(p.min, U()), U() === 'imperial' ? 0 : 1);
  $('tireLast').textContent = tr.last ? t('tire.lastTxt', { d: new Date(tr.last).toLocaleDateString(lang), p: tr.bar ? `${nf(toPress(tr.bar, U()), U() === 'imperial' ? 0 : 1)} ${UNITS[U()].press}` : '—' }) : t('tire.never');
}
function tireChecked(value) {
  const v = parseFloat(String(value).replace(',', '.'));
  const bar = Number.isFinite(v) && v > 0 ? fromPress(v, U()) : TIRE_PROFILES[prefs.tireProf].min;
  ls.put('tires', { last: Date.now(), bar, odoAt: S.odo ?? null }); renderTires(); toast(t('tire.thanks')); haptic(20);
}
$('tireOk').onclick = () => tireChecked($('tireIn').value);
export function tireBanners() {
  // Premier lancement : le premier rappel vient le lendemain (pas de bannière avant même d'avoir vu l'appli).
  if (!ls.get('tires', null)) ls.put('tires', { last: Date.now() - (prefs.tireDays - 1) * 86400e3 });
  const tr = ls.get('tires', {}), due = tireDue({ last: tr.last ?? 0, days: prefs.tireDays, temp: currentTemp().t, odo: S.odo, odoAt: tr.odoAt });
  const p = TIRE_PROFILES[prefs.tireProf];
  if (due.pressure && !banner.has('tire')) {
    banner('tire', `<p><b>${t('tire.bannerT')}</b> ${t('tire.bannerX', { p: pressTxt(p) })}</p>
      <div class="field"><label for="tireBIn">${t('tire.measured')} (${UNITS[U()].press})</label><input id="tireBIn" type="number" inputmode="decimal" step="${U() === 'imperial' ? 1 : 0.1}" placeholder="${nf(toPress(p.min, U()), U() === 'imperial' ? 0 : 1)}"></div>
      <div class="actions"><button class="btn primary" type="button" data-ok>${t('tire.ok')}</button><button class="btn ghost" type="button" data-later>${t('btn.later')}</button></div>`,
    (el) => { el.querySelector('[data-ok]').onclick = () => { tireChecked(el.querySelector('input').value); closeBanner('tire'); }; }, 'warn');
  }
  if (due.tread && !banner.has('tread')) {
    banner('tread', `<p>${t('tire.tread', { km: nf(dst(500)), u: UNITS[U()].dist })}</p><div class="actions"><button class="btn primary" type="button" data-ok>${t('tire.treadOk')}</button><button class="btn ghost" type="button" data-later>${t('btn.later')}</button></div>`,
      (el) => { el.querySelector('[data-ok]').onclick = () => { ls.put('tires', { ...ls.get('tires', {}), odoAt: S.odo }); closeBanner('tread'); }; }, 'warn');
  }
}

/* ---------------- profils de conducteur (onglet Plus → Style) ---------------- */
// Un profil = un type de conducteur : quelles tuiles, dans quel ordre, quelle disposition, quelles couleurs.
// Sources (README) : écrans prêts à choisir des tableaux de bord moto, règle des 2 s de coup d'œil, boutons ≥ 22 mm,
// ambre peu lumineux la nuit, noir sur blanc au soleil, pouce droit pris par l'accélérateur.
const PROFILES_UI = {
  ecran: { arr: 'std', cols: 2, pal: 'neon', g: ['#30d158', '#ffd60a', '#ff453a'], tiles: ['batt', 'range', 'home', 'trip', 'dur', 'avg', 'mode', 'temp', 'volt', 'g', 'chrono', 'odo'] },
  daily: { arr: 'flow', cols: 2, pal: 'neon', g: ['#30d158', '#ffd60a', '#ff9f0a'], tiles: ['batt', 'home', 'range', 'trip', 'dur'] },
  tour: { arr: 'flow', cols: 2, pal: 'green', g: ['#30d158', '#ffd60a', '#ff9f0a'], tiles: ['range', 'home', 'cons', 'batt', 'trip', 'avg', 'temp'] },
  sport: { arr: 'sport', cols: 3, pal: 'red', g: ['#ff9f0a', '#ff453a', '#ff375f'], tiles: ['batt', 'temp', 'volt', 'power', 'g', 'chrono'] },
  tech: { arr: 'flow', cols: 3, pal: 'neon', g: ['#30d158', '#ffd60a', '#ff453a'], more: true,
    tiles: ['batt', 'volt', 'amp', 'power', 'cons', 'temp', 'range', 'odo', 'trip', 'avg', 'g', 'gps', 'mode', 'dur', 'chrono', 'light'] },
  night: { arr: 'flow', cols: 2, pal: 'night', g: ['#8a3000', '#d05000', '#ff3b1f'], tiles: ['batt', 'range', 'light', 'temp'] },
  sun: { arr: 'flow', cols: 2, pal: 'sun', g: ['#0047a0', '#b06a00', '#c4001d'], tiles: ['batt', 'range', 'temp', 'trip'] },
};
const ACCENT = { green: '#30d158', red: '#ff375f' }; // neon : couleurs de base ; night/sun : palette complète en CSS
const STYLE0 = { profile: 'ecran', accent: null, anim: true, size: 'm', side: 'left', hide: [] };
let sty = { ...STYLE0, ...ls.get('style', {}) };
if (!PROFILES_UI[sty.profile]) sty.profile = 'ecran'; // anciens réglages (ambiances 1.4)
export function applyStyle() {
  const key = ctl.bridage() ? 'daily' : sty.profile, P = PROFILES_UI[key], r = document.documentElement.style, body = document.body;
  Object.assign(body.dataset, { profile: key, arr: P.arr, pal: P.pal, size: sty.size, side: sty.side });
  r.setProperty('--cols', P.cols);
  const acc = sty.accent || ACCENT[P.pal];
  ['--neon', '--neon-d', '--on-neon', '--c-mid', '--c-hi'].forEach((v) => r.removeProperty(v));
  const css = getComputedStyle(body), col = (v) => hexRgb(css.getPropertyValue(v).trim() || '#000000');
  if (acc && P.pal !== 'night' && P.pal !== 'sun') { // couleur choisie rendue lisible sur le thème (clair ou sombre)
    const bg = col('--panel3'), c = readable(hexRgb(acc), bg), hex = rgbHex(c); // --panel3 : le fond le plus proche du texte (boutons, cases cochées)
    r.setProperty('--neon', hex); r.setProperty('--neon-d', hex + (lum(bg) > 0.4 ? '1f' : '33'));
    r.setProperty('--on-neon', contrast(c, [0, 0, 0]) > contrast(c, [255, 255, 255]) ? '#000' : '#fff');
  }
  document.querySelectorAll('#grad stop').forEach((s, i) => s.setAttribute('stop-color', P.g[i]));
  const page = col('--bg'); // chiffre de vitesse aux couleurs de l'anneau, assez foncé / clair pour rester lisible
  r.setProperty('--c-mid', rgbHex(readable(hexRgb(P.g[1]), page, 3))); r.setProperty('--c-hi', rgbHex(readable(hexRgb(P.g[2]), page, 3)));
  $('sideSel').closest('.field').hidden = P.arr !== 'sport'; // ne sert qu'au profil Sport
  $('accentIn').closest('.field').hidden = P.pal === 'night' || P.pal === 'sun'; // palettes fixes : la couleur n'y change rien
  document.querySelectorAll('[data-tile]').forEach((el) => {
    const i = P.tiles.indexOf(el.dataset.tile);
    el.hidden = i < 0 || sty.hide.includes(el.dataset.tile); el.style.order = i;
  });
  // 2 colonnes : une tuile seule en fin de grille prend toute la largeur (pas de trou)
  const WIDE = key === 'tech' ? ['range', 'home', 'chrono'] : ['range', 'home', 'chrono', 'g'];
  const singles = [...document.querySelectorAll('[data-tile]')].filter((el) => !el.hidden && !WIDE.includes(el.dataset.tile)).sort((a, b) => a.style.order - b.style.order);
  singles.forEach((el, i) => el.classList.toggle('fill', P.cols === 2 && P.arr !== 'sport' && singles.length % 2 === 1 && i === singles.length - 1));
  document.querySelector('details.more').open = !!P.more;
  cache.clear();
}
function saveStyle() { ls.put('style', sty); applyStyle(); buildStyle(); }
function buildStyle() {
  $('layouts').innerHTML = Object.keys(PROFILES_UI).map((k) =>
    `<button type="button" data-lay="${k}" aria-pressed="${sty.profile === k}"><b>${t('pf.' + k)}</b><small>${t('pf.' + k + '.x')}</small></button>`).join('');
  $('layouts').querySelectorAll('button').forEach((b) => b.onclick = () => {
    const k = b.dataset.lay; sty = { ...sty, profile: k, accent: null, hide: [] }; saveStyle(); toast(t('lay.done', { n: t('pf.' + k) }));
  });
  const P = PROFILES_UI[sty.profile];
  $('accentIn').value = sty.accent || ACCENT[P.pal] || '#0a84ff';
  $('animChk').checked = sty.anim; $('sizeSel').value = sty.size; $('sideSel').value = sty.side;
  $('tileChk').innerHTML = P.tiles.map((k) => `<label><input type="checkbox" data-k="${k}" ${sty.hide.includes(k) ? '' : 'checked'}>${t('sty.t.' + k)}</label>`).join('');
  $('tileChk').querySelectorAll('input').forEach((c) => c.onchange = () => {
    sty.hide = [...$('tileChk').querySelectorAll('input:not(:checked)')].map((x) => x.dataset.k); saveStyle();
  });
}
$('accentIn').oninput = (e) => { sty.accent = e.target.value; ls.put('style', sty); applyStyle(); };
$('animChk').onchange = (e) => { sty.anim = e.target.checked; saveStyle(); if (sty.anim && !reduceMotion) startSweep(300); }; // aperçu tout de suite
$('sizeSel').onchange = (e) => { sty.size = e.target.value; saveStyle(); };
$('sideSel').onchange = (e) => { sty.side = e.target.value; saveStyle(); };
confirm2($('styleReset'), () => { sty = { ...STYLE0 }; saveStyle(); toast(t('sty.done')); });
applyStyle();

/* ---------------- sauvegarde / restauration ---------------- */
const BAK_KEYS = ['prefs', 'style', 'custom', 'gcal', 'tires', 'records', 'chronoLast', 'cons', 'battR']; // jamais les réglages de la trottinette
$('bakSave').onclick = async () => {
  const data = Object.fromEntries(BAK_KEYS.map((k) => [k, ls.get(k, null)]).filter(([, v]) => v != null));
  const trips = await allTrips(), samples = {};
  for (const x of trips) { const s = await getSamples(x.start); if (s.length) samples[x.start] = s; }
  download(`ix4-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`, makeBackup({ version: APP_VERSION, data, trips, samples }), 'application/json');
};
$('bakLoad').onclick = () => { $('bakFile').value = ''; $('bakFile').click(); };
$('bakFile').onchange = async (e) => {
  const f = e.target.files?.[0]; if (!f) return;
  try {
    if (f.size > 30e6) throw Object.assign(new Error(), { key: 'tooBig' });
    const r = parseBackup(await f.text(), { tireProfiles: Object.keys(TIRE_PROFILES), remindDays: REMIND_DAYS, styleProfiles: Object.keys(PROFILES_UI), tiles: [...document.querySelectorAll('[data-tile]')].map((el) => el.dataset.tile) });
    st.restoring = true;
    for (const [k, v] of Object.entries(r.data)) ls.put(k, k === 'prefs' || k === 'style' ? { ...ls.get(k, {}), ...v } : v);
    const have = new Set((await allTrips()).map((x) => x.start)); let n = 0;
    for (const x of r.trips) if (!have.has(x.start)) { if (r.samples[x.start]) await putSamples(x.start, r.samples[x.start]); await addTrip(x); n++; }
    toast(t('bak.done', { n })); setTimeout(() => location.reload(), 1500); // tout relire proprement
  } catch (err) { st.restoring = false; toast(t('bak.err.' + (err.key ?? 'notJson'))); }
};

/* ---------------- santé de la batterie (estimation) ---------------- */
export function renderBattHealth() {
  const hist = ls.get('battR', []), r = median(battR.today.length ? battR.today : hist.map((h) => h.r)), tr = trend(hist), cv = cellV(S.voltage);
  $('bhCell').textContent = cv == null ? '--' : `${nf(cv, 2)} V`;
  $('bhR').textContent = r == null ? '--' : `${nf(r * 1000)} mΩ`;
  $('bhDays').textContent = t('bh.days', { n: hist.length });
  $('bhTrend').textContent = tr ? t('bh.trend', { p: (tr.pct > 0 ? '+' : '') + tr.pct, d: new Date(tr.since).toLocaleDateString(lang) }) : t('bh.wait', { n: Math.max(0, 10 - hist.length) });
}
setInterval(() => { if (!$('v-more').hidden) renderBattHealth(); }, 2000);

matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => applyStyle()); // thème du téléphone changé : couleurs recalculées
