// G-mètre : téléphone sur un support incliné. Sans DOM (testé dans Node).
// Principe : à l'arrêt, accelerationIncludingGravity = gravité seule (vecteur g0, repère téléphone).
// On en tire un repère « route » : haut = g0 normé, avant = axe du téléphone le plus horizontal
// (dos du téléphone ou haut de l'écran), latéral = avant × haut. Ensuite chaque mesure a :
// linéaire = a − g0, puis projection sur avant / latéral → G longitudinal et latéral, quelle que soit l'inclinaison.
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((x, i) => x - b[i]);
const mul = (a, k) => a.map((x) => x * k);
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const G0 = 9.80665;

/** Droite de l'écran dans le repère du téléphone selon screen.orientation.angle (0/90/180/270). */
function screenRight(angle = 0) {
  return { 0: [1, 0, 0], 90: [0, -1, 0], 180: [-1, 0, 0], 270: [0, 1, 0] }[((angle % 360) + 360) % 360] ?? [1, 0, 0];
}

/** Repère route à partir de la gravité moyenne mesurée à l'arrêt. */
export function makeFrame(g0, angle = 0) {
  const up = norm(g0);
  const flat = (v) => sub(v, mul(up, dot(v, up))); // projection dans le plan horizontal
  // Sur un support de guidon, la droite de l'écran reste perpendiculaire à l'axe de la trottinette,
  // que le téléphone soit incliné en avant/arrière ou penché sur le côté. Repli : le dos du téléphone (−Z).
  let lat = flat(screenRight(angle)), fwd;
  if (len(lat) > 0.3) { lat = norm(lat); fwd = cross(up, lat); } else { fwd = norm(flat([0, 0, -1])); lat = cross(fwd, up); }
  return { g0: [...g0], up, fwd, lat, sign: 1 };
}

/** Mesure brute (m/s², gravité incluse) → { lon, lat, g } en G. lon > 0 = accélération, lat > 0 = vers la droite. */
export function project(a, f) {
  const lin = sub(a, f.g0);
  const lon = (f.sign * dot(lin, f.fwd)) / G0, lat = (f.sign * dot(lin, f.lat)) / G0;
  return { lon, lat, g: Math.hypot(lon, lat) };
}

/** Moyenne d'échantillons [x,y,z] ; null si le téléphone a bougé pendant la calibration. */
export function averageStill(samples, tol = 0.6) {
  if (samples.length < 10) return null;
  const m = mul(samples.reduce((s, v) => s.map((x, i) => x + v[i]), [0, 0, 0]), 1 / samples.length);
  if (Math.abs(len(m) - G0) > 1.5) return null; // pas de gravité lisible
  return samples.every((v) => len(sub(v, m)) < tol) ? m : null;
}

/** Couleur du point : vert < 0,3 G, orange < 0,5 G, rouge au-delà (adhérence d'un petit pneu sur route ≈ 0,7–0,8 G). */
export const level = (g) => (g < 0.3 ? 'ok' : g < 0.5 ? 'mid' : 'high');
