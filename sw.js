// Service Worker : tout marche sans réseau (zones blanches, parkings, sous-sols).
// Le nom du cache porte la version : changer la version = nouveau Service Worker = mise à jour + purge des anciens caches.
const V = 'ix4custom-2.2.17';
const FILES = ['./', 'index.html', 'native.js', 'style.css', 'app.js', 'util.js', 'state.js', 'ui.js', 'sim.js', 'alerts.js', 'backup.js', 'battery.js', 'sensors.js', 'ble.js', 'link.js', 'telemetry.js', 'trip.js', 'tripstats.js',
  'settings.js', 'dash.js', 'more.js', 'shell.js', 'protocol.js', 'control.js', 'calc.js', 'gmeter.js', 'i18n.js', 'store.js', 'soc.js', 'rawlog.js', 'connlog.js', 'flags.js', 'w9.js', 'scene.js', 'cat.js', 'meadow.css', 'features.js', 'health.js', 'savedtrips.js', 'badges.js',
  'fonts/nunito-latin-600-normal.woff2', 'fonts/nunito-latin-700-normal.woff2', 'fonts/nunito-latin-800-normal.woff2', 'fonts/nunito-latin-900-normal.woff2',
  'locales/fr.json', 'locales/en.json', 'manifest.webmanifest', 'icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'a-propos.html', 'about.html'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(V).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('ix4custom-') && k !== V).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()),
));
// La page décide quand prendre la nouvelle version (jamais en pleine session Bluetooth).
self.addEventListener('message', (e) => { if (e.data === 'skip') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return; // Open-Meteo & co : réseau seul
  if (url.pathname.endsWith('/version.json')) return; // toujours le réseau (détection de mise à jour)
  if (req.mode === 'navigate') { // HTML : cache immédiat, rafraîchi en arrière-plan (stale-while-revalidate)
    const key = new Request(url.pathname.endsWith('/') ? './' : url.pathname.split('/').pop());
    e.respondWith(caches.open(V).then(async (c) => {
      const hit = await c.match(key, { ignoreSearch: true });
      const net = fetch(req).then((r) => { if (r.ok) c.put(key, r.clone()); return r; });
      if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
      return net.catch(() => c.match('./'));
    }));
    return;
  }
  // Fichiers statiques : cache d'abord (versionné), réseau en secours.
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(V).then((c) => c.put(req, copy)); }
    return r;
  })));
});
