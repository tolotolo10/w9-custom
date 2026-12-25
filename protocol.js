// Protocole iX4 (voir PROTOCOL.md). Pur : utilisable dans le navigateur et dans Node (tests).
// Trame : 1A A1 | CMD | TYPE | LEN | DONNÉES | CRC lo | CRC hi | 1F F1

export const SERVICE = 0xff60;
export const NOTIFY = 0xff61;
export const WRITE = 0xff62;
export const INFO_SERVICE = 0xff20; // ff21/ff22, read by the official app and the probe
// The exact service list the probe page asks for (the request that works reliably on the user's Android 10 phone).
export const PROBE_SERVICES = [0xff60, 0xff20, 0xfff0, 0xffe0, 0xffe5, 0xae00, 0xae30, 0xfee7, 0xffb0, 0xffc0, 0xffd0, 0xff00, 0xff10, 0xfe95, 0x180a, 0x180f,
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', '6d581e70-15c6-11ec-82a8-0002a5d5c51b', '0000abf0-0000-1000-8000-00805f9b34fb', '49535343-fe7d-4ae5-8fa9-9fafd205e455'];
// Bluetooth names accepted when connecting. The iScooter W9 (Voltix app) uses the same controller (XF13) and
// dashboard (XF03) as the iX4, and the exact same frames: verified on a real W9 log (395/395 CRC OK).
export const NAME_PREFIXES = ['W9', 'w9', 'ix4', 'iX4'];
export const isW9 = (name) => /^w9/i.test(name || '');

export const MODES = ['MARCHE', 'ÉCO', 'RACE', 'SPORT'];
// Plafond de chaque mode, mesuré roue levée (captures/trames_plafonds_modes.txt).
// Marche, Éco et Race sont FIXES : la commande vitesse max (36) ne joue qu'en Sport.
export const MODE_CAP = [15, 25, 35, null];
// Bridée sur la trottinette (lecture 62 = 6-25 km/h) : TOUS les modes baissent (roue levée, capture 2026-12-12).
export const BRIDE_CAP = [6, 10, 15, null];
// iScooter W9, measured by the owner with the rear wheel lifted. Only SPORT follows "max speed".
// Locked on the scooter (limit read 62 ≤ 25): WALK 5, ECO 10, RACE 15, SPORT 25.
// Unlocked (hold brake + press power 5 times): WALK 10, ECO 20, RACE 30, SPORT 45.
export const W9_CAP = [5, 10, 15, null];
export const W9_CAP_OPEN = [10, 20, 30, null];
let w9Caps = false;
export const useW9Caps = (on) => { w9Caps = !!on; };
/** Plafond du mode. `top` = vitesse max permise par la trottinette (lecture 62) ; inconnue = 45. */
export const capOf = (mode, vmax, top = 45) => {
  const cap = mode === 3 ? vmax : (w9Caps ? (top <= 25 ? W9_CAP : W9_CAP_OPEN) : top <= 25 ? BRIDE_CAP : MODE_CAP)[mode];
  return cap == null ? cap : Math.min(cap, top);
};

function crc16(bytes, start, end) {
  let c = 0xffff;
  for (let i = start; i < end; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xa001 : c >>> 1;
  }
  return c;
}

/** Construit une trame téléphone → trottinette (CRC sur CMD..fin des données). */
export function buildFrame(cmd, type, data = []) {
  const f = [0x1a, 0xa1, cmd, type, data.length, ...data];
  const c = crc16(f, 2, f.length);
  return Uint8Array.from([...f, c & 0xff, c >> 8, 0x1f, 0xf1]);
}

/** Lit une trame. Accepte les deux règles de CRC (la trottinette exclut les 2 derniers octets de données). */
export function parseFrame(u8) {
  if (!u8 || u8.length < 9 || u8[0] !== 0x1a || u8[1] !== 0xa1) return null;
  const len = u8[4];
  const end = 5 + len;
  if (u8.length !== end + 4 || u8[end + 2] !== 0x1f || u8[end + 3] !== 0xf1) return null;
  const stored = u8[end] | (u8[end + 1] << 8);
  const ok = stored === crc16(u8, 2, end) || stored === crc16(u8, 2, Math.max(3, end - 2));
  if (!ok) return null;
  return { cmd: u8[2], type: u8[3], data: u8.subarray(5, end), raw: u8 };
}

const u16 = (d, i) => d[i] | (d[i + 1] << 8);
const s16 = (d, i) => { const v = u16(d, i); return v > 32767 ? v - 65536 : v; }; // regen braking could be negative

/** Décode un rapport périodique. Index = position dans la trame complète (comme PROTOCOL.md). */
export function decodeReport(f) {
  if (!f || f.type !== 0x03) return null;
  const d = f.raw;
  if (f.cmd === 0x20) {
    const st = d[15], lit = d[5];
    // Octet 5 = masque d'éclairage (Meter1CarLight1Dto de l'app officielle 1.0.20, voir PROTOCOL.md §5).
    // Clignotants : noms APK gardés avec « Raw », côté réel encore à confirmer (capture : gauche → 0x02, droite → 0x04).
    return {
      light: (lit & 0x10) !== 0, // phare avant (largeLight) ; un clignotant seul ne l'allume plus
      rearLight: (lit & 0x08) !== 0,
      moodLight: (lit & 0x01) !== 0,
      rightIndicatorRaw: (lit & 0x02) !== 0,
      leftIndicatorRaw: (lit & 0x04) !== 0,
      brake: !!(d[6] & 0x08),
      locked: !!(d[6] & 0x20) || !!(st & 0x10),
      battery: d[8],
      // High byte in 13 (capture at 45 km/h), but only its low 2 bits: the W9 sets 0x04 in byte 13 while coasting
      // with the throttle released (ride of 2026-12-22: 0x05 → "135 km/h" at a real 32 km/h).
      speed: (d[9] | ((d[13] & 0x03) << 8)) / 10,
      coasting: !!(d[13] & 0x04),
      vmax: d[12],
      mode: st & 0x03,
      cruise: !!(d[16] & 0x40),
      kickStart: !!(d[16] & 0x80),
      ...(d.length >= 27 ? { info: { comm: d[17], dash: d[18], ctrl: d[19], region: d[20], dashId: d[21], ctrlId: d[22] } } : {}),
    };
  }
  if (f.cmd === 0x21) {
    return {
      power: s16(d, 5) / 10,
      voltage: u16(d, 7) / 100,
      current: s16(d, 9) / 100,
      trip: u16(d, 11) / 10, // km, compteur de trajet de la trottinette
      odo: u16(d, 13),
      motorTemp: d[19],
    };
  }
  return null;
}

/** Réponse à la lecture 62 : bornes de vitesse (débridée 0f 2d = 15-45 ; bridée sur la trottinette 06 19 = 6-25). */
export function decodeLimits(f) {
  if (!f || f.cmd !== 0x62 || f.type !== 0x04 || f.data.length < 2) return null;
  const [speedMin, speedMax] = f.data;
  return speedMax >= 1 && speedMax <= VMAX_MAX && speedMin <= speedMax ? { speedMin, speedMax } : null;
}

/* ---- Commandes : LISTE BLANCHE. Seules ces trames (vues dans l'app officielle) peuvent être envoyées. ---- */
const bool = (v) => { if (typeof v !== 'boolean') throw new Error('valeur oui/non attendue'); return v; };
export const VMAX_MAX = 45; // plafond de l'app officielle ; au-delà : jamais testé, refusé

export const CMD = {
  vmax(kmh) {
    if (!Number.isInteger(kmh) || kmh < 1 || kmh > VMAX_MAX) throw new Error(`vitesse max hors 1-${VMAX_MAX}`);
    return buildFrame(0x36, 0x02, [kmh]);
  },
  mode(m) {
    if (![0, 1, 2, 3].includes(m)) throw new Error('mode hors 0-3');
    return buildFrame(0x35, 0x02, [m, 0]);
  },
  cruise: (on) => buildFrame(0x38, 0x02, [bool(on) ? 0x05 : 0x00, 0x03]),
  kickStart: (on) => buildFrame(0x39, 0x02, [bool(on) ? 0x01 : 0x00, 0x00]),
  light: (on) => buildFrame(0x33, 0x02, bool(on) ? [0, 0xfa, 0, 0, 0, 0] : [0, 0, 0, 0, 0, 0]),
  lock: (on) => buildFrame(0x32, 0x02, [bool(on) ? 0x02 : 0x00]), // 0x02 = verrou TEMPORAIRE ; 0x01 jamais envoyé
  heartbeat: () => buildFrame(0x10, 0x01),
  limits: () => buildFrame(0x62, 0x01), // LECTURE des bornes de vitesse, comme l'app officielle à la connexion
  hello: () => [buildFrame(0x41, 0x02, [0x00]), buildFrame(0x30, 0x02, [0x01])], // séquence de connexion de l'app
};

/** Valeur attendue dans la télémétrie après chaque commande (pour vérifier qu'elle a pris). */
export const CONFIRM = {
  vmax: (s, v) => s.vmax === v,
  mode: (s, v) => s.mode === v,
  cruise: (s, v) => s.cruise === v,
  kickStart: (s, v) => s.kickStart === v,
  light: (s, v) => s.light === v,
  lock: (s, v) => s.locked === v,
};

export const hex =(u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join(' ');
export const fromHex = (s) => Uint8Array.from(s.trim().split(/\s+/), (h) => parseInt(h, 16));
