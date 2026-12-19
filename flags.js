// Test switches in the address, to find what in the app disturbs Bluetooth on some phones.
// Example: index.html?off=all   or   index.html?off=scene,avail
// Names: scene (animated scene), avail (Bluetooth on/off listener), audio (sound), sw (offline service worker),
//        wake (keep screen on), gps, motion (G-meter sensor), vt (page transition animations), timers (background refresh).
const raw = new URLSearchParams(location.search).get('off') || '';
const off = new Set(raw.split(',').map((s) => s.trim()).filter(Boolean));
export const isOff = (name) => off.has('all') || off.has(name);
export const offList = () => [...off].join(',');
