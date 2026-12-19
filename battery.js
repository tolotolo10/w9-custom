// Santé de la batterie : ESTIMATION à partir de la télémétrie seule (aucune commande envoyée).
// Batterie 13S (13 éléments en série) : tension par élément = tension totale / 13.
// Résistance interne ≈ −ΔU / ΔI quand le courant change vite (accélération) : la tension chute d'autant plus
// que la batterie vieillit. On garde la médiane de nombreux essais, puis une valeur par jour pour suivre l'évolution.
export const CELLS = 13;
export const cellV = (v) => (v > 0 ? v / CELLS : null);

const MIN_DI = 5; // A : écart de courant minimal pour une mesure fiable
const MAX_DT = 1500; // ms : deux trames rapprochées (la charge n'a pas le temps de bouger)
const R_MIN = 0.02, R_MAX = 1; // Ω : en dehors, la mesure est fausse (trame abîmée, frein moteur…)

export function makeResistance(max = 200) {
  let prev = null;
  const vals = [];
  return {
    vals,
    // Renvoie la mesure retenue (Ω) ou null.
    feed(tMs, volt, amp) {
      if (!(volt > 0) || amp == null) { prev = null; return null; }
      const p = prev; prev = { t: tMs, v: volt, i: amp };
      if (!p || tMs - p.t > MAX_DT) return null;
      const di = amp - p.i, dv = volt - p.v;
      if (Math.abs(di) < MIN_DI || Math.sign(dv) === Math.sign(di)) return null; // la tension doit baisser quand le courant monte
      const r = -dv / di;
      if (r < R_MIN || r > R_MAX) return null;
      vals.push(r); if (vals.length > max) vals.shift();
      return r;
    },
    median() { return median(vals); },
  };
}

export function median(a) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Historique : une valeur par jour (médiane du jour, ≥ 10 mesures), 365 jours au plus.
// hist = [{ d: 'AAAA-MM-JJ', r: Ω, n }] ; renvoie un nouveau tableau.
export function addDay(hist, day, vals, min = 10) {
  if (vals.length < min) return hist;
  const r = median(vals), rest = hist.filter((h) => h.d !== day);
  return [...rest, { d: day, r, n: vals.length }].sort((a, b) => (a.d < b.d ? -1 : 1)).slice(-365);
}

// Évolution : moyenne des 5 premières journées comparée aux 5 dernières (en %). null si moins de 10 journées.
export function trend(hist) {
  if (hist.length < 10) return null;
  const avg = (xs) => xs.reduce((s, h) => s + h.r, 0) / xs.length;
  const first = avg(hist.slice(0, 5)), last = avg(hist.slice(-5));
  return { pct: Math.round(((last - first) / first) * 100), since: hist[0].d };
}
