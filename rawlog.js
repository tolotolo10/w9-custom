// Ride recorder: every Bluetooth frame received, saved on the phone automatically (IndexedDB) and exportable as CSV
// in the same format as the Scooter BLE probe (time_s, characteristic, hex, note), for analysis on a computer.
// A reconnection within 15 minutes continues the same log; otherwise a new log starts. The last 20 logs are kept.
const DBN = 'w9raw', KEEP = 20, JOIN_MS = 15 * 60e3, MAX_LINES = 400000;
export const CHAR = '0000ff61-0000-1000-8000-00805f9b34fb';
let dbp = null;
function db() {
  dbp ??= new Promise((ok, ko) => {
    const r = indexedDB.open(DBN, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('logs', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
  });
  return dbp;
}
const run = async (mode, fn) => {
  const d = await db();
  return new Promise((ok, ko) => { const x = d.transaction('logs', mode), r = fn(x.objectStore('logs')); x.oncomplete = () => ok(r?.result); x.onerror = () => ko(x.error); });
};

export const rec = { cur: null, dirty: false, lastAt: 0 };

/** Called when the scooter connects. Continues the previous log if it was less than 15 min ago. */
export function startLog(name, nowMs = Date.now()) {
  const c = rec.cur;
  if (c && nowMs - rec.lastAt < JOIN_MS) { note(`reconnected to ${name || 'scooter'}`); return c; }
  rec.cur = { id: nowMs, name: name || 'scooter', t0: performance.now(), lines: [], end: nowMs };
  note(`connected to ${rec.cur.name}`);
  return rec.cur;
}
const stamp = () => ((performance.now() - rec.cur.t0) / 1000).toFixed(3);
export function addFrame(hexStr) {
  const c = rec.cur; if (!c || c.lines.length >= MAX_LINES) return;
  c.lines.push(`${stamp()},${CHAR},${hexStr},""`); rec.dirty = true; rec.lastAt = Date.now(); c.end = rec.lastAt;
}
export function note(text) {
  const c = rec.cur; if (!c) return;
  c.lines.push(`${stamp()},,,"${String(text).replace(/"/g, '""')}"`); rec.dirty = true; c.end = Date.now();
}
export async function flush() {
  if (!rec.dirty || !rec.cur) return;
  rec.dirty = false;
  const c = rec.cur, doc = { id: c.id, name: c.name, end: c.end, n: c.lines.length, lines: c.lines.slice() };
  try {
    await run('readwrite', (s) => {
      s.put(doc);
      s.getAllKeys().onsuccess = (e) => e.target.result.sort((a, b) => b - a).slice(KEEP).forEach((k) => s.delete(k));
    });
  } catch { rec.dirty = true; }
}
export async function listLogs() {
  try { return ((await run('readonly', (s) => s.getAll())) || []).map(({ id, name, end, n }) => ({ id, name, end, n })).sort((a, b) => b.id - a.id); } catch { return []; }
}
export async function getCsv(id) {
  if (rec.cur?.id === id) await flush();
  const doc = await run('readonly', (s) => s.get(id));
  return doc ? 'time_s,characteristic,hex,note\n' + doc.lines.join('\n') + '\n' : null;
}
export async function deleteLog(id) { await run('readwrite', (s) => s.delete(id)); if (rec.cur?.id === id) rec.cur = null; }
setInterval(flush, 10000);
addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
addEventListener('pagehide', () => { flush(); });
