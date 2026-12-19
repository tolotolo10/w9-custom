// État partagé : télémétrie, trajet en cours, records, préférences, formats d'affichage.
// Les valeurs remplacées en cours de route (trajet, appareil, démo…) sont dans `st` : un import ne peut pas être réassigné.
import { ls } from './util.js';
import { useW9Caps } from './protocol.js';
import { toSpeed, toDist, toPress, makeConsumption } from './calc.js';
import { t, lang } from './i18n.js';

export const APP_VERSION = '2.2.14'; // = package.json = version.json = sw.js (vérifié par les tests)
export const ALERT = { tempWarn: 80, tempHot: 100, voltLow: 42 }; // 42 V = 3,23 V/cellule en 13S : fin de décharge sous charge

export const prefs = { units: 'metric', battLow: 20, over: 0, wake: true, tireProf: 'std', tireDays: 14, weather: false, tapBoost: true, sound: 'beep', gpsTrace: true, ...ls.get('prefs', {}) };
export const savePrefs = () => ls.put('prefs', prefs);
export const U = () => prefs.units;

export const S = {}; // dernière télémétrie (trames 0x20 + 0x21)
export function newTrip() { return { start: Date.now(), dist: 0, moveSec: 0, vmax: 0, gmax: 0, tmax: null, bmin: null, wmax: 0, wh: 0, bstart: null }; }
export const st = {
  trip: ls.get('trip', null) || newTrip(),
  link: null, simTimer: null, manualOn: false, quiet: false, // quiet: animations and refreshes paused while Bluetooth connects model: ls.get('model', 'w9'), // 'w9' or 'ix4' (from the Bluetooth name) // link : connexion Bluetooth (ble.js), branchée par link.js
  chronoLast: ls.get('chronoLast', null),
  chronoZero: false, // dernier essai raté : le chrono reste à 0 jusqu'au prochain essai réussi
  recDirty: false, dv: 0, lastPos: null, lastPosAt: 0,
  samples: [], // échantillons du trajet en cours (courbes + tracé) : voir trip.js
};
useW9Caps(st.model === 'w9'); // W9 mode caps 5/10/15 (link.js updates it on connect)
export const records = { vmax: 0, gps: 0, chrono: {}, ...ls.get('records', {}) };
export const cons = makeConsumption(ls.get('cons', {}));
export const consNow = makeConsumption({}, 1.5); // last ~1.5 km only: "range at your current pace" while riding
export const ble = () => !!st.link?.connected();
export const reconnecting = () => !ble() && !!st.link?.wanted && !st.simTimer && !st.manualOn; // liaison voulue, pas encore revenue
export const linked = () => ble() || !!st.simTimer || st.manualOn;
export const real = () => ble(); // records et historique : seulement avec la vraie trottinette
export const danger = () => S.motorTemp >= ALERT.tempWarn || (S.battery != null && S.battery <= prefs.battLow) || (S.voltage > 0 && S.voltage < ALERT.voltLow);

// Fonctions branchées par app.js au démarrage : évite les imports circulaires entre modules.
export const hooks = {};

/* ---------------- formats ---------------- */
export const nf = (v, d = 0) => (v == null || Number.isNaN(v) ? '--' : v.toLocaleString(lang, { minimumFractionDigits: d, maximumFractionDigits: d }));
export const spd = (kmh) => toSpeed(kmh, U());
export const dst = (km) => toDist(km, U());
export const hm = (s) => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`; };
export const pressTxt = (p) => (U() === 'imperial'
  ? `${nf(toPress(p.min, 'imperial'))}–${nf(toPress(p.max, 'imperial'))} psi (${nf(p.min, 1)}–${nf(p.max, 1)} bar)`
  : `${nf(p.min, 1)}–${nf(p.max, 1)} bar (${nf(toPress(p.min, 'imperial'))}–${nf(toPress(p.max, 'imperial'))} psi)`);
export const modeName = (i) => t('mode.' + i); // MARCHE/ÉCO… traduits (WALK/ECO… en anglais)
