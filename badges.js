// Pip's achievements and kits (pure: tested in Node). Original kits in plain colours: no club crest, name or sponsor.
// `ctx` is built by the app from the scooter and the ride history:
//   { connected, odo, rides, lightKm, maxW, charges, fullCharge, streak, eco, topHit }
export const BADGES = [
  { id: 'kickoff', test: (c) => c.connected },
  { id: 'firstRide', test: (c) => c.rides >= 1 },
  { id: 'km10', test: (c) => c.odo >= 10 },
  { id: 'km50', test: (c) => c.odo >= 50 },
  { id: 'km100', test: (c) => c.odo >= 100 },
  { id: 'km250', test: (c) => c.odo >= 250 },
  { id: 'km500', test: (c) => c.odo >= 500 },
  { id: 'km1000', test: (c) => c.odo >= 1000 },
  { id: 'night', test: (c) => c.lightKm >= 1 },
  { id: 'hill', test: (c) => c.maxW >= 900 },
  { id: 'eco', test: (c) => c.eco },
  { id: 'topSpeed', test: (c) => c.topHit },
  { id: 'fullCharge', test: (c) => c.fullCharge },
  { id: 'charges10', test: (c) => c.charges >= 10 },
  { id: 'streak3', test: (c) => c.streak >= 3 },
  { id: 'streak7', test: (c) => c.streak >= 7 },
];

// shirt, shorts, socks, number colour
export const KITS = [
  { id: 'home', need: null, c: ['#DA291C', '#FFFFFF', '#16181D', '#FFFFFF'] },
  { id: 'away', need: { odo: 50 }, c: ['#F4F4F0', '#16181D', '#F4F4F0', '#DA291C'] },
  { id: 'third', need: { odo: 150 }, c: ['#1D2B4F', '#1D2B4F', '#F2C230', '#F2C230'] },
  { id: 'keeper', need: { odo: 300 }, c: ['#2FB37A', '#16181D', '#2FB37A', '#16181D'] },
  { id: 'night', need: { badge: 'night' }, c: ['#3B3F8F', '#16181D', '#3B3F8F', '#FFE08A'] },
  { id: 'gold', need: { odo: 1000 }, c: ['#E8B53A', '#FFFFFF', '#E8B53A', '#16181D'] },
];

export const earned = (ctx) => BADGES.filter((b) => b.test(ctx)).map((b) => b.id);
export function kitUnlocked(kit, ctx, badges) {
  if (!kit.need) return true;
  if (kit.need.odo != null) return ctx.odo >= kit.need.odo;
  return badges.includes(kit.need.badge);
}

/** Longest run of consecutive days with at least one ride (dates as timestamps). */
export function maxStreak(times) {
  const days = [...new Set(times.map((t) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5; }))].sort((a, b) => a - b);
  let best = 0, run = 0;
  for (let i = 0; i < days.length; i++) { run = i && days[i] === days[i - 1] + 1 ? run + 1 : 1; best = Math.max(best, run); }
  return best;
}
