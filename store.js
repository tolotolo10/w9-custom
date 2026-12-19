// Historique des trajets dans IndexedDB (quota bien plus large que localStorage, surtout sur iPhone).
// Magasins : « trips » (fiches) et « samples » (courbes + tracé GPS, clé = début du trajet), version 2.
// Repli sur localStorage si IndexedDB est indisponible (navigation privée de vieux Safari) : fiches seulement, sans échantillons.
const LS = 'ix4.trips', KEEP_SAMPLES = 60; // échantillons gardés pour les 60 trajets les plus récents
let dbp = null;
function db() {
  dbp ??= new Promise((ok, ko) => {
    const r = indexedDB.open('ix4', 2);
    r.onupgradeneeded = () => { // installation neuve ou mise à jour depuis la v1 (qui n'avait que « trips »)
      const d = r.result;
      if (!d.objectStoreNames.contains('trips')) d.createObjectStore('trips', { keyPath: 'start' });
      if (!d.objectStoreNames.contains('samples')) d.createObjectStore('samples');
    };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; ok(r.result); }; r.onerror = () => ko(r.error); // version plus récente ouverte ailleurs : on libère la base
  }).then(async (d) => { // migration unique depuis l'ancien stockage localStorage
    const old = lsAll(); // lecture tolérante : un vieux JSON abîmé ne doit pas bloquer IndexedDB pour toujours
    if (old.length) { await tx(d, 'readwrite', (s) => old.forEach((t) => s.put(t))); localStorage.removeItem(LS); }
    return d;
  });
  return dbp;
}
// fn reçoit le magasin « trips » ; fn2 (facultatif) reçoit le magasin « samples ».
const tx = (d, mode, fn, fn2) => new Promise((ok, ko) => {
  const x = d.transaction(fn2 ? ['trips', 'samples'] : 'trips', mode), r = fn(x.objectStore('trips'));
  fn2?.(x.objectStore('samples'));
  x.oncomplete = () => ok(r?.result); x.onerror = () => ko(x.error); x.onabort = () => ko(x.error);
});
const txS = (d, mode, fn) => new Promise((ok, ko) => {
  const x = d.transaction('samples', mode), r = fn(x.objectStore('samples'));
  x.oncomplete = () => ok(r?.result); x.onerror = () => ko(x.error); x.onabort = () => ko(x.error);
});
const lsAll = () => { try { return JSON.parse(localStorage.getItem(LS)) || []; } catch { return []; } };

export async function allTrips() {
  let all;
  try { all = (await tx(await db(), 'readonly', (s) => s.getAll())) || []; } catch { return lsAll().sort((a, b) => b.start - a.start); }
  const have = new Set(all.map((x) => x.start)); // trajets rangés en repli (écriture IndexedDB ratée) : visibles aussi
  return [...all, ...lsAll().filter((x) => !have.has(x.start))].sort((a, b) => b.start - a.start);
}
export async function addTrip(t) {
  try {
    await tx(await db(), 'readwrite', (s) => s.put(t), (sm) => { // on garde les échantillons des 60 plus récents seulement
      sm.getAllKeys().onsuccess = (e) => e.target.result.sort((a, b) => b - a).slice(KEEP_SAMPLES).forEach((k) => sm.delete(k));
    });
  } catch { localStorage.setItem(LS, JSON.stringify([t, ...lsAll()])); } // plein aussi : l'erreur remonte (message à l'écran)
}
export async function getSamples(start) {
  try { return (await txS(await db(), 'readonly', (s) => s.get(start))) || []; } catch { return []; }
}
export async function putSamples(start, arr) {
  try { await txS(await db(), 'readwrite', (s) => s.put(arr, start)); } catch { /* pas de repli : les courbes sont facultatives */ }
}
// Supprime un trajet et ses échantillons.
export async function deleteTrip(start) {
  try { await tx(await db(), 'readwrite', (s) => s.delete(start), (sm) => sm.delete(start)); } catch { localStorage.setItem(LS, JSON.stringify(lsAll().filter((x) => x.start !== start))); }
}
export async function clearTrips() {
  try { await tx(await db(), 'readwrite', (s) => s.clear(), (sm) => sm.clear()); } catch { localStorage.removeItem(LS); }
}
