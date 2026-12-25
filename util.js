// Petits outils sans état : DOM, stockage local, plateforme, fichiers.
export const $ = (id) => document.getElementById(id);
export const ls = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('ix4.' + k)) ?? d; } catch { return d; } },
  put: (k, v) => localStorage.setItem('ix4.' + k, JSON.stringify(v)),
};
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`); // texte sûr dans du HTML
export const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function haptic(ms = 8) { // sans geste préalable, le navigateur refuse (et l'écrit en console) : on n'essaie pas
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try { navigator.vibrate?.(ms); } catch { /* iPhone : pas de vibration web */ }
}
// Bip d'alerte : le son n'est permis qu'après un geste (appui sur « Connecter ») : unlockAudio() est appelé à ce moment-là.
let actx = null;
export function unlockAudio() { try { actx ??= new AudioContext(); actx.resume?.(); } catch { /* pas de son web */ } }
export function beep(freq = 880, ms = 180, times = 2) {
  try {
    if (!actx) return;
    for (let i = 0; i < times; i++) {
      const o = actx.createOscillator(), g = actx.createGain(), t0 = actx.currentTime + i * (ms / 1000) * 1.6;
      o.frequency.value = freq; g.gain.setValueAtTime(0.3, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + ms / 1000);
      o.connect(g).connect(actx.destination); o.start(t0); o.stop(t0 + ms / 1000);
    }
  } catch { /* pas de son web */ }
}
export function download(name, text, type) { // text : chaîne ou Blob
  if (window.W9N?.save) { // Android app: straight to the phone's Downloads folder
    window.W9N.save(name, text instanceof Blob ? text : new Blob([text], { type })).then((ok) => import('./ui.js').then(({ toast }) => toast(ok ? `✓ Downloads/${name}` : '✗ ' + name)));
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(text instanceof Blob ? text : new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
