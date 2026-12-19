// Connexion Bluetooth robuste, sans DOM (testée avec un faux appareil : tests/ble.test.mjs).
// - une seule connexion GATT à la fois (jamais « GATT operation already in progress ») ;
// - une seule boucle de reconnexion, avec attente croissante 1 → 2 → 4 → 8 → 10 s, en pause si l'appli est cachée ;
// - après chaque reconnexion, service, caractéristiques et notifications sont refaits ;
// - le même écouteur est réutilisé : jamais de trame reçue en double.
import { SERVICE, NOTIFY, WRITE } from './protocol.js';

export const BACKOFF = [1000, 2000, 4000, 8000, 10000];

// Type d'erreur Web Bluetooth → clé de message (err.ble.*).
export function bleError(e) {
  return { NotFoundError: 'cancel', SecurityError: 'security', NetworkError: 'network', NotSupportedError: 'unsupported', InvalidStateError: 'state', NotAllowedError: 'security' }[e?.name] ?? 'other';
}

// onValue(u8) : trame reçue. onState(état, n) : 'wait' | 'on' | 'retry' (n = essai) | 'lost' | 'off'.
export function makeLink({ onValue, onState, sleep, visible = () => null }) {
  let device = null, writeChar = null, want = false, attaching = null, looping = null, tries = 0;
  // Prête = liaison GATT ouverte ET caractéristique d'écriture trouvée (une attache à moitié faite est refaite).
  const connected = () => !!device?.gatt.connected && !!writeChar;
  const onChar = (e) => { const v = e.target.value; onValue(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); };

  async function doAttach() {
    const srv = await device.gatt.connect();
    const svc = await srv.getPrimaryService(SERVICE);
    const ch = await svc.getCharacteristic(NOTIFY);
    ch.addEventListener('characteristicvaluechanged', onChar); // même fonction : le navigateur ne l'ajoute pas deux fois
    await ch.startNotifications(); // télémétrie poussée par la trottinette (~3 trames/s) : aucun polling
    writeChar = await svc.getCharacteristic(WRITE);
    tries = 0; onState('on');
  }
  // Un seul essai de connexion en cours : un second appel attend le même.
  const attach = () => (attaching ??= doAttach().finally(() => { attaching = null; }));

  async function loop() {
    for (let i = 0; want && device && !connected(); i++) {
      await visible();
      if (!want) break;
      onState('retry', ++tries);
      try { await attach(); return true; } catch { await sleep(BACKOFF[Math.min(i, BACKOFF.length - 1)]); }
    }
    return connected();
  }
  function lost() { writeChar = null; if (!want) return; onState('lost'); reconnect(); } // déconnexion voulue : rien à signaler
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
    async open(d) { this.use(d); if (connected()) return; onState('wait'); await attach(); },
    reconnect,
    close() { want = false; writeChar = null; device?.gatt.disconnect(); onState('off'); },
    async write(u8) {
      if (!connected() || !writeChar) throw Object.assign(new Error('not linked'), { key: 'notLinked' });
      await writeChar.writeValueWithoutResponse(u8);
    },
  };
}
