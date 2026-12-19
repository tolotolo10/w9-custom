// Connexion Bluetooth robuste, sans DOM (testée avec un faux appareil : tests/ble.test.mjs).
// - une seule connexion GATT à la fois (jamais « GATT operation already in progress ») ;
// - une seule boucle de reconnexion, avec attente croissante 1 → 2 → 4 → 8 → 10 s, en pause si l'appli est cachée ;
// - après chaque reconnexion, service, caractéristiques et notifications sont refaits ;
// - le même écouteur est réutilisé : jamais de trame reçue en double.
import { SERVICE, NOTIFY, WRITE } from './protocol.js';

// '0000ff61-0000-1000-8000-00805f9b34fb' matches 0xff61
export const isUuid = (uuid, n) => String(uuid).toLowerCase().startsWith(`0000${n.toString(16).padStart(4, '0')}-`);
export const BACKOFF = [1000, 2000, 4000, 8000, 10000];

// Type d'erreur Web Bluetooth → clé de message (err.ble.*).
export function bleError(e) {
  return { NotFoundError: 'cancel', SecurityError: 'security', NetworkError: 'network', NotSupportedError: 'unsupported', InvalidStateError: 'state', NotAllowedError: 'security', TimeoutError: 'timeout' }[e?.name] ?? 'other';
}

// onValue(u8) : trame reçue. onState(état, n) : 'wait' | 'on' | 'retry' (n = essai) | 'lost' | 'off'.
export function makeLink({ onValue, onState, onStep = () => {}, sleep, visible = () => null, slowMs = 20000, quickMs = 1000, quickTries = 2, onError = () => {}, stallMs = 8000, pauseMs = 1500 }) {
  let device = null, writeChar = null, want = false, attaching = null, looping = null, tries = 0;
  // Prête = liaison GATT ouverte ET caractéristique d'écriture trouvée (une attache à moitié faite est refaite).
  const connected = () => !!device?.gatt.connected && !!writeChar;
  const onChar = (e) => { const v = e.target.value; onValue(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); };

  // Connects exactly like the probe page, which works on the W9 when the app's earlier method jammed the phone:
  // connect, list every service and channel, subscribe, read the info channels. NO time limits and never a hang-up
  // in the middle of a request: on Android 10, cancelling a pending request left Bluetooth stuck for every page.
  // If a step is slow, onStep('slow') lets the app say so; the user can still tap Disconnect.
  async function doAttach(stallOk = false) {
    let slowTimer = null;
    const step = (name, p) => {
      onStep(name); clearTimeout(slowTimer);
      slowTimer = setTimeout(() => onStep('slow', name), slowMs);
      return Promise.resolve(p).finally(() => clearTimeout(slowTimer));
    };
    try {
      let srv;
      for (let k = 1; ; k++) { // a fast failure (nothing pending) can be retried safely, like tapping Connect again
        try { srv = await step('connect', device.gatt.connect()); break; } catch (e) {
          if (e?.name !== 'NetworkError' || k >= quickTries) throw e;
          onStep('quickRetry', `${e.name}: ${e.message}`);
          await new Promise((r) => setTimeout(r, quickMs));
        }
      }
      const svcs = await step('service', srv.getPrimaryServices());
      const chars = [];
      for (const svc of svcs) { try { chars.push(...await step('notify', svc.getCharacteristics())); } catch {} }
      const notifyCh = chars.find((c) => isUuid(c.uuid, NOTIFY)), writeCh = chars.find((c) => isUuid(c.uuid, WRITE));
      if (!notifyCh || !writeCh) throw Object.assign(new Error(`W9 data channels not found (${chars.length} channels seen)`), { name: 'ChannelError' });
      // Word for word what the probe does: subscribe to every channel that can notify, each in its own try/catch.
      let subErr = null;
      for (const c of chars.filter((x) => x.properties?.notify || x.properties?.indicate)) {
        try {
          if (c === notifyCh) c.addEventListener('characteristicvaluechanged', onChar);
          if (c !== notifyCh) { await step('notifications', c.startNotifications()); continue; }
          // A reconnection soon after a hang-up can stall here on Android 10: after stallMs, hang up once and retry
          // (the second attempt then works, as seen on the user's phone). Only the first attempt of a Connect does this.
          let stallT;
          const stall = stallOk ? new Promise((_, no) => { stallT = setTimeout(() => no(Object.assign(new Error('no answer to the data request'), { name: 'StallError' })), stallMs); }) : null;
          try { await step('notifications', stall ? Promise.race([c.startNotifications(), stall]) : c.startNotifications()); } finally { clearTimeout(stallT); }
        }
        catch (e) { if (e?.name === 'StallError') throw e; if (c === notifyCh) subErr = e; onStep('subFail', `${c.uuid}: ${e?.name}: ${e?.message}`); }
      }
      // then read every readable channel, each in its own try/catch (as the probe does)
      for (const c of chars) if (c.properties?.read) { try { await step('read', c.readValue()); } catch {} }
      if (subErr) throw subErr;
      onStep('write');
      writeChar = writeCh;
    } finally { clearTimeout(slowTimer); }
    tries = 0; onStep('ready'); onState('on');
  }
  // Un seul essai de connexion en cours : un second appel attend le même.
  const attach = (stallOk = false) => (attaching ??= doAttach(stallOk).finally(() => { attaching = null; }));
  // A user's Connect: if the data request stalls, hang up, pause, and try exactly once more.
  async function attachOnce() {
    try { await attach(true); } catch (e) {
      if (e?.name !== 'StallError') throw e;
      onStep('stallRetry');
      try { device.gatt.disconnect(); } catch {}
      await new Promise((r) => setTimeout(r, pauseMs));
      await attach(false);
    }
  }

  async function loop() {
    for (let i = 0; want && device && !connected(); i++) {
      await visible();
      if (!want) break;
      onState('retry', ++tries);
      try { await attach(); return true; } catch (e) { onError(e); await sleep(BACKOFF[Math.min(i, BACKOFF.length - 1)]); }
    }
    return connected();
  }
  function lost() { const was = !!writeChar; writeChar = null; if (!want || !was) return; onState('lost'); reconnect(); } // déconnexion voulue : rien à signaler
  const reconnect = () => (looping ??= loop().finally(() => { looping = null; }));

  return {
    connected,
    get device() { return device; },
    get tries() { return tries; },
    get wanted() { return want; },
    get retrying() { return !!looping; },
    // Choisit l'appareil (sans se connecter) : reconnexion auto après rechargement.
    use(d) { if (device !== d) { device = d; d.ongattserverdisconnected = lost; } want = true; },
    // Connexion demandée par l'utilisateur : en cas d'échec, l'erreur remonte (la boucle prend le relais si besoin).
    async open(d) { this.use(d); if (connected()) return; onState('wait'); await attachOnce(); },
    reconnect,
    // Releases the scooter without forgetting it (it can switch itself off); reconnects when the app is back on screen.
    pause() { if (device?.gatt.connected) device.gatt.disconnect(); },
    close() { want = false; writeChar = null; onState('off'); try { device?.gatt.disconnect(); } catch {} }, // plain hang-up, like the probe
    async write(u8) {
      if (!connected() || !writeChar) throw Object.assign(new Error('not linked'), { key: 'notLinked' });
      await writeChar.writeValueWithoutResponse(u8);
    },
  };
}
