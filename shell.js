// Coquille de l'appli : navigation, présentation, installation, hors ligne, mises à jour.
import { $, ls, isIOS, standalone } from './util.js';
import { S, prefs, linked, APP_VERSION } from './state.js';
import { cache, toast, banner } from './ui.js';
import { t } from './i18n.js';
import { updateKind } from './calc.js';
import { refreshWeather } from './sensors.js';
import { renderTrips } from './trip.js';
import { render } from './dash.js';
import { buildPrefs } from './more.js';
import { isOff } from './flags.js';

/* ---------------- navigation (#dash, #scooter, #trips, #more) : 2 niveaux max, retour Android/iOS natif ---------------- */
const ROUTES = { dash: ['v-dash', 'nav.dash'], scooter: ['v-set', 'nav.set'], trips: ['v-trips', 'nav.trips'], more: ['v-more', 'nav.more'] };
export function go(r) { if (location.hash.slice(1) !== r) location.hash = r; else route(); }
// Position de défilement gardée par onglet pendant 2 min (aller-retour rapide) ; au-delà, ou en touchant l'onglet déjà ouvert : en haut (comme iOS).
const KEEP_SCROLL_MS = 2 * 60e3, scrollMem = {};
let curRoute = null;
export function route() {
  const vt = !isOff('vt') && curRoute && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (vt) { document.startViewTransition(doRoute); return; }
  doRoute();
}
// More's sections open as their own page: "#more/prefCard". A few sections bring a related card along.
const MORE_GROUPS = { updCard: ['updCard', 'helpCard'] };
function showMoreSub(sub) {
  const v = $('v-more'), ok = sub && $(sub)?.parentElement === v;
  if (!ok) { delete v.dataset.sub; return null; }
  v.dataset.sub = sub;
  const on = new Set(MORE_GROUPS[sub] ?? [sub]);
  v.querySelectorAll(':scope > .card').forEach((c) => c.classList.toggle('sub-on', on.has(c.id)));
  return document.querySelector(`.menu [data-goto="${sub}"] b`)?.dataset.i18n ?? null;
}
function doRoute() {
  const [base, sub] = location.hash.slice(1).split('/');
  const r = ROUTES[base] ? base : 'dash', [view, title0] = ROUTES[r], key = sub && r === 'more' ? `more/${sub}` : r;
  if (curRoute && curRoute !== key) scrollMem[curRoute] = { y: scrollY, at: Date.now() };
  const mem = curRoute !== key && scrollMem[key], backTo = mem && Date.now() - mem.at < KEEP_SCROLL_MS ? mem.y : 0;
  curRoute = key;
  const subTitle = r === 'more' ? showMoreSub(sub) : null, title = subTitle ?? title0;
  for (const [, [v]] of Object.entries(ROUTES)) $(v).hidden = v !== view;
  document.querySelectorAll('.tabs a').forEach((a) => { const on = a.dataset.v === view; a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
  $('pageTitle').dataset.i18n = title; $('pageTitle').textContent = t(title);
  $('backBtn').hidden = r === 'dash'; document.body.dataset.view = r;
  inSub = !!subTitle; document.body.classList.toggle('sub', inSub);
  if (r === 'trips') renderTrips();
  if (r === 'more') buildPrefs();
  cache.clear(); render(); scrollTo(0, backTo);
}
addEventListener('hashchange', route);
document.querySelectorAll('.tabs a').forEach((a) => a.addEventListener('click', () => { if (a.classList.contains('on')) scrollTo({ top: 0, behavior: 'smooth' }); }));
addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 24), { passive: true }); // barre du haut façon iOS
// Back from a More section returns to the menu (the phone's back button does the same through the history).
let inSub = false, fromMenu = false;
$('backBtn').onclick = () => { if (inSub) { if (fromMenu) history.back(); else go('more'); } else go('dash'); };
export function openMoreSection(id) { fromMenu = true; go(`more/${id}`); }
addEventListener('hashchange', () => { if (!location.hash.startsWith('#more/')) fromMenu = false; });

/* ---------------- présentation au premier lancement (4 écrans, « Passer » toujours visible) ---------------- */
const TOUR = [['tour.1', 'i-gauge'], ['tour.2', 'i-bt'], ['tour.3', 'i-target'], ['tour.4', 'i-gear']];
let tourI = 0;
export function showTour(i = 0) {
  tourI = i;
  const [k, ico] = TOUR[i];
  $('tourTitle').textContent = t(k + '.t'); $('tourTxt').textContent = t(k + (k === 'tour.2' && isIOS ? '.ios' : '.x'));
  $('tourIco').innerHTML = `<use href="#${ico}"/>`;
  $('tourDots').innerHTML = TOUR.map((_, j) => `<i class="${j === i ? 'on' : ''}"></i>`).join('');
  $('tourNext').textContent = t(i === TOUR.length - 1 ? 'tour.go' : 'tour.next');
  if (!$('tour').open) $('tour').showModal();
}
const endTour = () => { $('tour').close(); ls.put('toured', true); };
$('tourNext').onclick = () => (tourI < TOUR.length - 1 ? showTour(tourI + 1) : endTour());
$('tourSkip').onclick = endTour;
$('tour').addEventListener('cancel', () => ls.put('toured', true));
$('tourBtn').onclick = () => showTour(0);

/* ---------------- installation, hors ligne, compatibilité ---------------- */
let installEvt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('installBtn').hidden = false; $('installCard').hidden = false; });
addEventListener('appinstalled', () => { $('installCard').hidden = true; toast(t('inst.done')); });
$('installBtn').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('installBtn').hidden = true; };
export const netBadge = () => { $('offline').hidden = navigator.onLine; };
addEventListener('online', () => { netBadge(); checkUpdate(); if (prefs.weather) refreshWeather(); });
addEventListener('offline', netBadge);
export function compat() {
  $('installCard').hidden = standalone || !(isIOS || installEvt);
  if (isIOS && !standalone) { $('installTxt').textContent = t('inst.ios'); }
  $('iosUpd').hidden = !isIOS;
  if (!navigator.bluetooth) {
    $('connect').hidden = true; $('demoBtn').classList.add('primary');
    $('noBle').hidden = false; $('noBle').textContent = t(isIOS ? 'noble.ios' : 'noble.other');
    delete $('emptyTxt').dataset.i18n; $('emptyTxt').textContent = t('empty.noBle');
  }
}

/* ---------------- mise à jour automatique (version.json + Service Worker) ---------------- */
let pendingUpdate = null, lastCheck = 0, wantReload = false;
export async function checkUpdate() {
  if (!navigator.onLine || Date.now() - lastCheck < 60e3) return;
  lastCheck = Date.now();
  try {
    const v = await (await fetch('version.json', { cache: 'no-store' })).json();
    const kind = updateKind(APP_VERSION, v);
    if (!kind) return;
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update().catch(() => {});
    pendingUpdate = { kind, version: v.currentVersion };
    maybeApplyUpdate();
  } catch { /* hors ligne : on réessaiera */ }
}
// Correctif : appliqué sans rien demander, mais jamais pendant une session Bluetooth (on attend la déconnexion).
// Nouvelle version : bannière « Mettre à jour / Plus tard » (Plus tard = pas avant 24 h). Obligatoire : pas de « Plus tard ».
export function maybeApplyUpdate() {
  const u = pendingUpdate; if (!u) return;
  if (u.kind === 'silent') { if (!linked()) applyUpdate(); return; }
  const snooze = ls.get('updSnooze', {});
  if (u.kind === 'notify' && snooze.v === u.version && Date.now() - snooze.at < 86400e3) return;
  if (banner.has('upd')) return;
  banner('upd', `<p><b>${t(u.kind === 'force' ? 'upd.forceT' : 'upd.newT', { v: u.version })}</b> ${t(u.kind === 'force' ? 'upd.forceX' : 'upd.newX')}</p>
    <div class="actions"><button class="btn primary" type="button" data-go>${t('upd.now')}</button>${u.kind === 'force' ? '' : `<button class="btn ghost" type="button" data-later>${t('btn.later')}</button>`}</div>`,
  (el) => {
    el.querySelector('[data-go]').onclick = () => ((S.speed ?? 0) > 1 ? toast(t('upd.stopFirst')) : applyUpdate(true));
    el.querySelector('[data-later]')?.addEventListener('click', () => ls.put('updSnooze', { v: u.version, at: Date.now() }));
  }, u.kind === 'force' ? 'force' : '');
}
async function applyUpdate(manual = false) {
  // Anti-boucle : GitHub Pages garde les fichiers 10 min en cache CDN ; si version.json est neuf mais pas encore app.js,
  // on ne relance pas un rechargement automatique pour la même version avant 15 min.
  const last = ls.get('updTry', {}), v = pendingUpdate?.version;
  if (!manual && last.v === v && Date.now() - last.at < 15 * 60e3) return;
  ls.put('updTry', { v, at: Date.now() });
  wantReload = true;
  const reg = await navigator.serviceWorker?.getRegistration();
  const sw = reg?.waiting ?? (await new Promise((r) => { // attend la fin du téléchargement du nouveau Service Worker (15 s max)
    const inst = reg?.installing; if (!inst) return r(null);
    inst.addEventListener('statechange', () => inst.state === 'installed' && r(inst));
    setTimeout(() => r(null), 15000);
  }));
  if (sw) sw.postMessage('skip'); else location.reload(); // controllerchange → rechargement
}
navigator.serviceWorker?.addEventListener('controllerchange', () => { if (wantReload) location.reload(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
addEventListener('focus', checkUpdate);
$('updBtn').onclick = async () => {
  if (!navigator.onLine) return toast(t('upd.offline'));
  $('updBtn').classList.add('busy'); lastCheck = 0; await checkUpdate(); $('updBtn').classList.remove('busy');
  if (!pendingUpdate) toast(t('upd.upToDate', { v: APP_VERSION }));
  else if (pendingUpdate.kind === 'silent') applyUpdate(true);
};
// Ceinture de sécurité (iPhone surtout) : 5 appuis rapides sur le logo = vider le cache de l'appli et recharger.
// Les données (calibration, records, trajets) sont dans localStorage/IndexedDB : elles restent.
let taps = [];
$('logo').onclick = async () => {
  const now = Date.now(); taps = [...taps.filter((x) => now - x < 2000), now];
  if (taps.length < 5) return;
  taps = [];
  if (!navigator.onLine) return toast(t('upd.offline'));
  toast(t('upd.hard'));
  for (const r of (await navigator.serviceWorker?.getRegistrations()) ?? []) await r.unregister();
  for (const k of (await caches?.keys()) ?? []) await caches.delete(k);
  location.replace(`./?v=${Date.now()}${location.hash}`);
};
