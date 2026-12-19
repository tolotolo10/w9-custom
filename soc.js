// Honest battery % for a 13S Li-ion pack (pure: no DOM, tested in Node with a real W9 log).
//
// Why: the scooter's own % is a straight line on the *instant* voltage (W9 log: 47.0 V → 66 %, 47.4 V → 71 %),
// so it jumps on hills and with the lights, and it reads ~68 % when the pack is really ~20 %.
//
// How:
//  1. At rest (current ≈ 0) the voltage is meaningful: we map volts per cell to % with a Li-ion (NMC) resting curve.
//     That sets the starting point ("anchor").
//  2. While riding we count amp-hours used (current × time) and subtract them from the anchor. Hills and lights
//     make the count go down faster, as they should, but the number never jumps around.
//  3. After a few minutes at rest the voltage has recovered, so we re-anchor on it.

export const CELLS = 13; // W9 and iX4: 48 V nominal, 54.6 V full (charger DC 54.6 V)
export const CAP_AH = 14; // W9: 48 V 14 Ah
export const FULL_V = 54.6; // 4.20 V per cell

// Resting voltage per cell → state of charge (typical NMC 18650/21700). Good to about ±5–10 %.
export const OCV = [[3.00, 0], [3.40, 5], [3.55, 10], [3.63, 20], [3.68, 30], [3.73, 40], [3.79, 50], [3.85, 60], [3.92, 70], [4.00, 80], [4.10, 90], [4.20, 100]];

export function socFromCell(v) {
  if (v == null || Number.isNaN(v)) return null;
  if (v <= OCV[0][0]) return 0;
  for (let i = 1; i < OCV.length; i++) if (v <= OCV[i][0]) {
    const [v0, s0] = OCV[i - 1], [v1, s1] = OCV[i];
    return s0 + ((s1 - s0) * (v - v0)) / (v1 - v0);
  }
  return 100;
}
export const socFromPack = (v, cells = CELLS) => socFromCell(v / cells);

/** Verdict after charging, from a resting pack voltage. */
export function chargeVerdict(v, cells = CELLS) {
  if (!(v > 0)) return null;
  const cell = v / cells, soc = Math.round(socFromCell(cell));
  // Straight off the charger the voltage reads a little high, then settles 0.1–0.3 V within ~30 min.
  const kind = cell >= 4.17 ? 'full' : cell >= 4.12 ? 'almost' : 'notFull';
  return { kind, soc, cell };
}

export const IDLE_A = 0.3; // below this the scooter is resting (the W9 reports 0.00 A when stopped)
export const REST_MS = 3 * 60e3; // voltage has mostly recovered after 3 min without load
export const RESUME_MS = 15 * 60e3; // Bluetooth dropout shorter than this: keep counting instead of re-anchoring
const MAX_DT = 3; // s: a longer gap between frames is not integrated (dropout)

/**
 * feed(tMs, volts, amps) → { soc, src, usedAh, restV } where src is 'rest' (from voltage) or 'count' (amp-hours).
 * `saved` = { soc, at } persisted by the caller, used to resume after a short Bluetooth dropout while riding.
 */
export function makeGauge({ capAh = CAP_AH, cells = CELLS, offset = 0, saved = null, now = () => Date.now() } = {}) {
  const g = { soc: null, anchor: null, usedAh: 0, src: null, restV: null, restAt: null, lastT: null, lastI: 0, restSince: null, vAvg: null };
  function anchorOn(v) { g.anchor = socFromPack(v, cells); g.usedAh = 0; g.src = 'rest'; g.restV = v; g.restAt = now(); }
  g.feed = (t, volts, amps) => {
    if (!(volts > 20) || amps == null || Number.isNaN(amps)) return g;
    const v = volts + offset, idle = Math.abs(amps) < IDLE_A;
    const dt = g.lastT == null ? null : (t - g.lastT) / 1000;
    if (dt > 0 && dt <= MAX_DT) g.usedAh += (Math.max(0, g.lastI) * dt) / 3600; // regen ignored: small and unproven
    // The resting voltage wobbles ±0.1 V (W9 log): average it over ~1 min so the % stays still while parked.
    g.vAvg = !idle ? v : g.vAvg == null || !(dt > 0) || dt > MAX_DT ? v : g.vAvg + (v - g.vAvg) * Math.min(1, dt / 60);
    g.lastT = t; g.lastI = amps;
    g.restSince = idle ? (g.restSince ?? t) : null;
    if (g.anchor == null) {
      // First reading of this session. Within 15 min of the last saved value (Bluetooth dropout, short stop):
      // keep counting from there; the voltage may still be recovering from the ride. Re-anchored after 3 min at rest.
      // Otherwise the scooter was off or parked for a while: its voltage is a resting voltage.
      if (saved?.soc != null && now() - saved.at < RESUME_MS) { g.anchor = saved.soc; g.src = 'count'; }
      else anchorOn(v);
    } else if (idle && t - g.restSince >= REST_MS && (g.src === 'count' || g.usedAh > 0)) anchorOn(g.vAvg);
    else if (idle && g.src === 'rest' && g.usedAh < 0.01) { g.anchor = socFromPack(g.vAvg, cells); g.restV = g.vAvg; g.restAt = now(); } // still parked: follow the averaged voltage
    if (g.usedAh >= 0.01) g.src = 'count';
    g.soc = Math.max(0, Math.min(100, g.anchor - (g.usedAh / capAh) * 100));
    return g;
  };
  return g;
}
