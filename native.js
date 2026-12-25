// Inside the W9 Custom Android app only (window.W9Native exists): gives the page the same Bluetooth API as Chrome,
// backed by the app's background service, so the rest of the code runs unchanged. In Chrome this file does nothing.
// Loaded as a plain script before the modules, so it is in place before link.js looks at navigator.bluetooth.
(() => {
  const N = window.W9Native;
  if (!N) return;
  document.documentElement.classList.add('native');
  window.W9N = { version: String(N.version()) };

  const cbs = new Map();
  let seq = 0;
  const err = (o) => Object.assign(new Error(o?.message || o?.name || 'error'), { name: o?.name || 'NetworkError' });
  const call = (fn, ...a) => new Promise((ok, ko) => {
    const id = ++seq; cbs.set(id, { ok, ko });
    try { N[fn](id, ...a); } catch (e) { cbs.delete(id); ko(e); }
  });
  const toHex = (b) => {
    const u = b instanceof Uint8Array ? b : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b);
    let s = ''; for (const x of u) s += x.toString(16).padStart(2, '0'); return s;
  };
  const fromHex = (h) => { const u = new Uint8Array(h.length >> 1); for (let i = 0; i < u.length; i++) u[i] = parseInt(h.substr(i * 2, 2), 16); return new DataView(u.buffer); };

  const chars = new Map();
  class Char extends EventTarget {
    constructor(service, c) { super(); this.service = service; this.uuid = c.uuid; this.properties = c.props; this.value = null; this.key = `${service.uuid}/${c.uuid}`; }
    async startNotifications() { return this; } // the service subscribes every channel itself
    async stopNotifications() { return this; }
    async readValue() { this.value = fromHex(await call('read', this.key)); return this.value; }
    async writeValueWithoutResponse(b) { await call('write', this.key, toHex(b), false); }
    async writeValueWithResponse(b) { await call('write', this.key, toHex(b), true); }
    writeValue(b) { return this.writeValueWithResponse(b); }
  }
  class Service {
    constructor(device, s) { this.device = device; this.uuid = s.uuid; this.isPrimary = true; this.chars = s.chars.map((c) => new Char(this, c)); }
    async getCharacteristics() { return this.chars; }
    async getCharacteristic(u) { const c = this.chars.find((x) => x.uuid === u); if (!c) throw err({ name: 'NotFoundError' }); return c; }
  }
  let device = null, services = [];
  const fireLost = () => {
    if (!device) return;
    const e = new Event('gattserverdisconnected');
    device.dispatchEvent(e); device.ongattserverdisconnected?.call(device, e);
  };
  class Device extends EventTarget {
    constructor(o) {
      super(); this.id = o.id; this.name = o.name || null;
      const gatt = this.gatt = {
        device: this, connected: false,
        // Resolves once the service is linked AND data is flowing; waits as long as the scooter is off.
        async connect() {
          const list = await call('connect');
          services = list.map((s) => new Service(gatt.device, s));
          chars.clear(); for (const s of services) for (const c of s.chars) chars.set(c.key, c);
          gatt.connected = true; return gatt;
        },
        disconnect() { const was = gatt.connected; gatt.connected = false; N.disconnect(); if (was) fireLost(); },
        async getPrimaryServices() { if (!gatt.connected) throw err({ name: 'NetworkError', message: 'not connected' }); return services; },
      };
    }
  }
  const useDevice = (o) => (device && device.id === o.id ? device : (device = new Device(o)));

  const bt = new EventTarget();
  bt.requestDevice = async () => useDevice(await call('pick'));
  bt.getDevices = async () => { const s = N.saved(); return s ? [useDevice(JSON.parse(s))] : []; };
  bt.getAvailability = async () => !!N.available();
  Object.defineProperty(navigator, 'bluetooth', { value: bt, configurable: true });

  // Keep-screen-on without the web API (not in the Android web view).
  if (!('wakeLock' in navigator)) {
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { async request() {
      N.keepScreen(true);
      const s = new EventTarget(); s.released = false; s.type = 'screen';
      s.release = async () => { if (s.released) return; s.released = true; N.keepScreen(false); s.dispatchEvent(new Event('release')); };
      return s;
    } } });
  }

  // With the screen off the web view slows its timers down; the app sends a pulse every second while linked and
  // every repeating timer that is due runs on it, so the heartbeat, trip and battery bookkeeping keep going.
  const ivs = new Map(), si = window.setInterval.bind(window), ci = window.clearInterval.bind(window);
  window.setInterval = (fn, ms = 0, ...a) => {
    const r = { ms: Math.max(+ms || 0, 1), last: performance.now() };
    r.run = () => { r.last = performance.now(); if (typeof fn === 'function') fn(...a); };
    const id = si(r.run, ms); ivs.set(id, r); return id;
  };
  window.clearInterval = (id) => { ivs.delete(id); ci(id); };
  const pulse = () => {
    const now = performance.now();
    for (const r of [...ivs.values()]) if (now - r.last >= r.ms * 0.9) { try { r.run(); } catch (e) { setTimeout(() => { throw e; }); } }
  };

  window.__w9n = {
    cb(id, ok, data) { const c = cbs.get(id); if (!c) return; cbs.delete(id); ok ? c.ok(data) : c.ko(err(data)); },
    ev(type, d) {
      if (type === 'value') { const c = chars.get(d.k); if (!c) return; c.value = fromHex(d.v); c.dispatchEvent(new Event('characteristicvaluechanged')); }
      else if (type === 'disc') { if (device?.gatt.connected) { device.gatt.connected = false; fireLost(); } }
      else if (type === 'pulse') pulse();
      else if (type === 'stopped') document.getElementById('disconnect')?.click(); // "Disconnect" in the notification
      else if (type === 'avail') { const e = new Event('availabilitychanged'); e.value = !!d; bt.dispatchEvent(e); }
    },
  };

  // Files (ride logs, backups, GPX) go to the phone's Downloads folder.
  window.W9N.save = (name, blob) => new Promise((ok) => {
    const r = new FileReader();
    r.onload = () => ok(N.saveFile(name, blob.type || 'application/octet-stream', String(r.result).split(',')[1] || ''));
    r.onerror = () => ok(false);
    r.readAsDataURL(blob);
  });
})();
