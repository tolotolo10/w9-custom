// Saved trips (Football, Work, Gym…) and the real cost each one has taken on your past rides (pure: tested in Node).
// A ride in the history counts for a saved trip when its distance matches one way (±25 %) or there and back (±20 %).
// Its cost is the energy it used (Wh, measured from the scooter's power) as a share of the 672 Wh battery.
import { PACK_WH } from './health.js';

export const DEFAULT_TRIPS = [{ id: 'football', name: 'Football', km: 2.4 }];

/** Trips from saved preferences; turns the old single round trip (rtName/rtKm, app 2.0) into the first saved trip. */
export function loadTrips(prefs) {
  if (Array.isArray(prefs.trips) && prefs.trips.length) return prefs.trips.filter((x) => x && x.name && x.km > 0);
  if (prefs.rtKm > 0) return [{ id: 'football', name: prefs.rtName || 'Football', km: +prefs.rtKm }];
  return DEFAULT_TRIPS.map((x) => ({ ...x }));
}

export const newId = (name, trips) => {
  const base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'trip';
  let id = base, n = 2; while (trips.some((x) => x.id === id)) id = `${base}-${n++}`;
  return id;
};

/** Battery % per one-way leg measured on matching rides (newest first in `history`). */
export function tripCost(trip, history, maxRides = 5) {
  const legs = [];
  for (const r of history) {
    if (!(r.dist > 0.1) || !(r.wh > 0)) continue;
    const pct = (r.wh / PACK_WH) * 100;
    if (Math.abs(r.dist - trip.km) <= Math.max(0.25 * trip.km, 0.3)) legs.push(pct);
    else if (Math.abs(r.dist - 2 * trip.km) <= Math.max(0.2 * 2 * trip.km, 0.4)) legs.push(pct / 2);
    if (legs.length >= maxRides) break;
  }
  if (!legs.length) return null;
  const leg = legs.reduce((s, x) => s + x, 0) / legs.length;
  return { leg, round: 2 * leg, n: legs.length, lo: Math.min(...legs) * 2, hi: Math.max(...legs) * 2 };
}
