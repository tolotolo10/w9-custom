// Connection log: the last 80 connection events (steps, errors, timings), kept on the phone so a failed
// connection can be copied and sent for diagnosis. Ride logs only start once connected, so this is separate.
const KEY = 'w9.connlog', MAX = 80;
let t0 = 0;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
export function clog(text, { start = false } = {}) {
  const now = Date.now();
  if (start || !t0) t0 = now;
  const d = new Date(now), hh = (n) => String(n).padStart(2, '0');
  const line = `${hh(d.getHours())}:${hh(d.getMinutes())}:${hh(d.getSeconds())} +${((now - t0) / 1000).toFixed(1)}s ${text}`;
  const all = read(); all.push(line);
  try { localStorage.setItem(KEY, JSON.stringify(all.slice(-MAX))); } catch {}
  onChange?.();
}
export const connLines = () => read();
export function clearConnLog() { try { localStorage.removeItem(KEY); } catch {} onChange?.(); }
let onChange = null;
export const onConnLog = (fn) => { onChange = fn; };
