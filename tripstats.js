// Calculs purs sur les trajets (sans DOM) : bilans, réduction d'échantillons, exports GPX / CSV, tracés SVG.
// Échantillon = [s depuis le départ, vitesse×10, batterie %, puissance W, moteur °C, lat×1e5, lon×1e5] (null si absent).
const T = 0, V = 1, B = 2, P = 3, M = 4, LA = 5, LO = 6;
const r1 = (x) => Math.round(x * 10) / 10;

// Garde au plus `max` points, répartis régulièrement ; premier et dernier toujours conservés.
export function downsample(samples, max) {
  const n = samples.length;
  if (n <= max) return samples;
  if (max < 2) return n ? [samples[0]] : [];
  return Array.from({ length: max }, (_, i) => samples[Math.round((i * (n - 1)) / (max - 1))]);
}

// Énergie (Wh) = puissance intégrée sur le temps, pour les trajets sans « wh ». Trou > 10 s ignoré. null sans donnée de puissance.
export function whFromSamples(samples) {
  let wh = 0, ok = false;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i], dt = b[T] - a[T];
    if (a[P] == null || b[P] == null || dt <= 0 || dt > 10) continue;
    wh += ((Math.max(0, a[P]) + Math.max(0, b[P])) / 2) * dt / 3600; ok = true;
  }
  return ok ? wh : null;
}

// Bilan depuis lundi 0 h (semaine) ou le 1er du mois 0 h, en heure locale.
export function periodStats(trips, now, kind) {
  const d = new Date(now); d.setHours(0, 0, 0, 0);
  if (kind === 'month') d.setDate(1); else d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const from = d.getTime(), r = { n: 0, km: 0, moveSec: 0, wh: 0 };
  for (const x of trips) {
    if (x.start < from) continue;
    r.n++; r.km += x.dist || 0; r.moveSec += x.moveSec || 0; r.wh += x.wh || 0;
  }
  return r;
}

const gpsPts = (samples) => samples.filter((s) => s[LA] != null && s[LO] != null);
const iso = (trip, s) => new Date(trip.start + s[T] * 1000).toISOString();

// GPX 1.1 : une trace, un point par échantillon GPS. null sans aucun point.
export function toGPX(trip, samples) {
  const pts = gpsPts(samples);
  if (!pts.length) return null;
  const name = new Date(trip.start).toISOString();
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="iX4 Custom" xmlns="http://www.topografix.com/GPX/1/1">\n<trk><name>${name}</name><trkseg>\n`
    + pts.map((s) => `<trkpt lat="${(s[LA] / 1e5).toFixed(5)}" lon="${(s[LO] / 1e5).toFixed(5)}"><time>${iso(trip, s)}</time></trkpt>`).join('\n')
    + '\n</trkseg></trk>\n</gpx>\n';
}

export function samplesCSV(trip, samples) {
  const f = (v, d) => (v == null ? '' : d == null ? v : (v / d).toFixed(d === 10 ? 1 : 5));
  return ['time;speed_kmh;battery_pct;power_w;motor_c;lat;lon',
    ...samples.map((s) => [iso(trip, s), f(s[V], 10), f(s[B]), f(s[P]), f(s[M]), f(s[LA], 1e5), f(s[LO], 1e5)].join(';'))].join('\n');
}

// Tracé GPS en points SVG « x,y x,y » ; projection équirectangulaire (longitude × cos(latitude)), ajusté à w×h avec marge pad.
export function pathPoints(samples, w, h, pad = 0) {
  const pts = gpsPts(samples);
  if (pts.length < 2) return null;
  const lat0 = pts.reduce((a, s) => a + s[LA], 0) / pts.length / 1e5, k = Math.cos((lat0 * Math.PI) / 180);
  const xy = pts.map((s) => [(s[LO] / 1e5) * k, -(s[LA] / 1e5)]);
  const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const dx = x1 - x0, dy = y1 - y0, aw = w - 2 * pad, ah = h - 2 * pad;
  const sc = dx || dy ? Math.min(dx ? aw / dx : Infinity, dy ? ah / dy : Infinity) : 1;
  const ox = pad + (aw - dx * sc) / 2, oy = pad + (ah - dy * sc) / 2;
  return xy.map(([x, y]) => `${r1(ox + (x - x0) * sc)},${r1(oy + (y - y0) * sc)}`).join(' ');
}

// Courbe en points SVG ; l'abscisse suit l'index, les valeurs nulles sont sautées. null s'il reste moins de 2 points.
export function linePoints(values, w, h) {
  const ok = values.map((v, i) => [v, i]).filter(([v]) => v != null && !Number.isNaN(v));
  if (ok.length < 2) return null;
  const lo = Math.min(...ok.map((p) => p[0])), hi = Math.max(...ok.map((p) => p[0])), n = values.length - 1;
  return ok.map(([v, i]) => `${r1((i / n) * w)},${r1(hi === lo ? h / 2 : h - 1 - ((v - lo) / (hi - lo)) * (h - 2))}`).join(' ');
}

// Série d'une courbe : au plus `max` points, en gardant le min et le max de chaque tranche (pics et arrêts restent visibles).
export function minMax(values, max) {
  const n = values.length;
  if (n <= max) return values;
  const b = Math.max(1, Math.floor(max / 2)), out = [];
  for (let k = 0; k < b; k++) {
    let lo = null, hi = null, iLo = 0, iHi = 0;
    for (let i = Math.floor((k * n) / b); i < Math.floor(((k + 1) * n) / b); i++) {
      const v = values[i]; if (v == null) continue;
      if (lo == null || v < lo) { lo = v; iLo = i; }
      if (hi == null || v > hi) { hi = v; iHi = i; }
    }
    if (lo == null) out.push(null); else if (iLo === iHi) out.push(lo); else out.push(...(iLo < iHi ? [lo, hi] : [hi, lo]));
  }
  return out;
}
