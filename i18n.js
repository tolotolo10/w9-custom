// Traductions : textes dans locales/fr.json et locales/en.json (mis en cache par le Service Worker).
// Le HTML contient déjà le français (premier affichage instantané et indexable) ; on remplace si besoin.
let dict = {};
export let lang = 'fr';
export const t = (k, v = {}) => String(dict[k] ?? k).replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '');

export function pickLang(stored) {
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'fr' || q === 'en') return q;
  if (stored) return stored;
  return 'en'; // W9 Custom: English by default, French available in More → Preferences
}

export async function setLang(l) {
  dict = await fetch(`locales/${l}.json`).then((r) => r.json());
  lang = l;
  document.documentElement.lang = l;
  applyI18n(document);
}

export function applyI18n(root) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml); // textes locaux de confiance
  for (const el of root.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
  for (const el of root.querySelectorAll('[data-i18n-ph]')) el.placeholder = t(el.dataset.i18nPh);
}
