// Démo sans trottinette : trames réalistes et réactions aux commandes (comme vu dans le journal HCI).
import { capOf, parseFrame, buildFrame } from './protocol.js';

export const SIM = { mode: 3, vmax: 45, cruise: false, kick: false, light: false, lock: false };

export async function simWrite(u8) {
  const f = parseFrame(u8), d = f.data;
  setTimeout(() => ({ 0x36: () => (SIM.vmax = d[0]), 0x35: () => (SIM.mode = d[0]), 0x38: () => (SIM.cruise = d[0] !== 0),
    0x39: () => (SIM.kick = d[0] === 1), 0x33: () => (SIM.light = d[1] !== 0), 0x32: () => (SIM.lock = d[0] === 2) })[f.cmd]?.(), 150);
}

// Trajet réaliste (commence par 3 s à l'arrêt, comme une vraie connexion) : 0 → 45 km/h en ~11 s (Sport), croisière ~40 km/h à ~610 W (≈ 15 Wh/km), batterie 87 % qui baisse,
// tension 13S cohérente (4,2 V/cellule à 100 %), moteur qui chauffe jusqu'à ~58 °C, compteur total 842 km.
export function simFrames(t) {
  const cap = SIM.lock ? 0 : capOf(SIM.mode, SIM.vmax), cyc = (t + 41) % 44, top = Math.min(cap, 50 * (1 - Math.exp(-14 / 4.8)));
  const cruise = Math.min(cap, 40 + 2 * Math.sin(t));
  const sp = cyc < 14 ? Math.min(cap, 50 * (1 - Math.exp(-cyc / 4.8))) : cyc < 30 ? cruise : cyc < 37 ? Math.max(0, Math.max(top, cruise) - (cyc - 30) * 7) : 0;
  const soc = Math.max(5, 87 - Math.floor(t / 40));
  const amps = cyc < 14 && sp < cap - 0.5 ? 16 : cyc < 30 && sp > 1 ? 12 : 0.2;
  const volt = 13 * (3.45 + 0.75 * soc / 100) - amps * 0.05, pw = volt * amps;
  const s10 = Math.round(sp * 10), v100 = Math.round(volt * 100), a100 = Math.round(amps * 100), p10 = Math.round(pw * 10);
  const brake = cyc >= 30 && cyc < 37 ? 0x08 : 0, temp = 28 + Math.round(30 * (1 - Math.exp(-t / 600)));
  return [
    buildFrame(0x20, 0x03, [SIM.light ? 0x18 : 0, brake | (SIM.lock ? 0x20 : 0), 0, soc, s10 & 255, 0x93, 0, SIM.vmax, s10 >> 8, 0,
      SIM.mode | (SIM.lock ? 0x10 : 0), (SIM.cruise ? 0x40 : 0) | (SIM.kick ? 0x80 : 0), 0x20, 0x20, 0x20, 2, 3, 0x0d]),
    buildFrame(0x21, 0x03, [p10 & 255, p10 >> 8, v100 & 255, v100 >> 8, a100 & 255, a100 >> 8, Math.floor(t / 10) & 255, 0, 842 & 255, 842 >> 8, 0, 0, 0, 0, temp, 0x0f, 3, 0x0d]),
  ];
}
