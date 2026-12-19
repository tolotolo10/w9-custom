// W9 additions: honest battery line, round-trip tile, charge check, ride logs, speed-limit override.
import { $, ls, esc, download } from './util.js';
import { S, st, prefs, savePrefs, nf } from './state.js';
import { set, toast } from './ui.js';
import { t } from './i18n.js';
import { chargeVerdict } from './soc.js';
import { listLogs, getCsv, deleteLog } from './rawlog.js';
import { resetGauge } from './telemetry.js';
import { act, ctl } from './link.js';
import { initScene } from './scene.js';
import { isOff } from './flags.js';

const DEF = { vOffset: 0, theme: 'auto' };
for (const [k, v] of Object.entries(DEF)) prefs[k] ??= v;

const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60e3); return m < 1 ? t('w9.now') : m < 60 ? t('w9.minAgo', { n: m }) : m < 48 * 60 ? t('w9.hAgo', { n: Math.round(m / 60) }) : t('w9.dAgo', { n: Math.round(m / 1440) }); };

function renderBattLine() {
  const sc = S.battScooter == null ? '--' : nf(S.battScooter);
  set('battSub', S.battSrc === 'rest' ? t('w9.b.rest', { s: sc }) : S.battSrc === 'count' ? t('w9.b.count', { s: sc }) : S.battScooter != null ? t('w9.b.wait') : '');
}

function renderCharge() {
  const live = S.battSrc === 'rest' && S.restV ? { v: S.restV, at: Date.now() } : null, rv = live ?? ls.get('restV', null);
  const v = rv ? rv.v : null, ver = chargeVerdict(v);
  set('chV', v ? `${nf(v, 2)} V` : '--'); set('chPct', ver ? `${ver.soc} %` : '--'); set('chAge', rv ? (live ? t('w9.now') : ago(rv.at)) : '--');
  set('chVerdict', ver ? t('w9.ch.' + ver.kind, { p: ver.soc, c: nf(ver.cell, 3) }) : t('w9.ch.none'));
}

async function renderLogs() {
  const logs = await listLogs(), el = $('logList');
  const html = logs.length ? logs.map((l) => {
    const d = new Date(l.id), mins = Math.max(1, Math.round((l.end - l.id) / 60e3));
    return `<li><span>${esc(d.toLocaleDateString())} ${esc(d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))} · ${mins} min · ${l.n} ${esc(t('w9.log.lines'))}</span>
      <span class="row"><button class="btn" type="button" data-exp="${l.id}">${esc(t('w9.log.exp'))}</button><button class="btn danger" type="button" data-del="${l.id}">${esc(t('w9.log.del'))}</button></span></li>`;
  }).join('') : `<li class="note">${esc(t('w9.log.none'))}</li>`;
  if (el.dataset.h === html) return;
  el.dataset.h = html; el.innerHTML = html;
  el.querySelectorAll('[data-exp]').forEach((b) => b.onclick = async () => {
    const id = +b.dataset.exp, csv = await getCsv(id);
    if (!csv) return toast(t('w9.log.gone'));
    const d = new Date(id), p = (x) => String(x).padStart(2, '0');
    download(`w9-ride-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.csv`, csv, 'text/csv');
  });
  el.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => { await deleteLog(+b.dataset.del); el.dataset.h = ''; renderLogs(); });
}

/* ---------- day / night (Meadow theme) ---------- */
const darkQ = matchMedia('(prefers-color-scheme: dark)');
export function applyTheme() {
  const night = prefs.theme === 'night' || (prefs.theme !== 'day' && darkQ.matches);
  document.documentElement.dataset.theme = night ? 'night' : 'day';
  document.querySelectorAll('meta[name=theme-color]').forEach((m) => m.setAttribute('content', night ? '#0F1622' : '#F3F7FB'));
  const b = $('themeBtn'); if (b) b.setAttribute('aria-label', t(night ? 'w9.toDay' : 'w9.toNight'));
  const sel = $('themeSel'); if (sel) sel.value = prefs.theme;
}
applyTheme();
darkQ.addEventListener?.('change', applyTheme);
const setTheme = (v) => {
  const go = () => { prefs.theme = v; savePrefs(); applyTheme(); };
  if (!isOff('vt') && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(go); else go();
};

/* ---------- quick buttons: same whitelisted, read-back commands as the Scooter tab ---------- */
function renderQuick() {
  $('qLight').setAttribute('aria-pressed', String(!!S.light));
  $('qLock').setAttribute('aria-pressed', String(!!S.locked));
}

export function initW9() {
  const num = (id, k, after) => { const el = $(id); el.value = prefs[k]; el.onchange = () => { const v = parseFloat(el.value); if (!Number.isNaN(v)) { prefs[k] = v; savePrefs(); after?.(); } else el.value = prefs[k]; }; };
  num('vOffset', 'vOffset', () => { resetGauge(); toast(t('w9.ch.offsetSet')); });
  try { localStorage.removeItem('ix4.overTop'); } catch {} // old experiment, removed in 2.2.5
  $('themeSel').value = prefs.theme; $('themeSel').onchange = (e) => setTheme(e.target.value);
  applyTheme();
  if (initW9.done) return; initW9.done = true;
  $('themeBtn').onclick = () => setTheme(document.documentElement.dataset.theme === 'night' ? 'day' : 'night');
  $('qLight').onclick = () => (S.light == null ? toast(t('set.waitData')) : act(() => ctl.setOne('light', !S.light)));
  $('qLock').onclick = () => (S.locked == null ? toast(t('set.waitData')) : act(() => ctl.setOne('lock', !S.locked)));
  $('qMode').onclick = () => (S.mode == null ? toast(t('set.waitData')) : act(() => ctl.setOne('mode', (S.mode + 1) % 4)));
  if (!isOff('scene')) initScene();
  if (!isOff('timers')) setInterval(() => { if (!st.quiet) renderQuick(); }, 500);
  if (!isOff('timers')) setInterval(() => { if (st.quiet) return; renderBattLine(); if (!$('v-more').hidden) renderCharge(); }, 500);
  if (!isOff('timers')) setInterval(() => { if (!st.quiet && !$('v-more').hidden) renderLogs(); }, 3000);
  addEventListener('hashchange', () => setTimeout(() => { if (!$('v-more').hidden) { renderCharge(); renderLogs(); } }, 50));
}
// expose the model for styling (W9-only texts)
document.documentElement.dataset.model = st.model;
