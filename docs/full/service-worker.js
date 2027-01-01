/* KGB Finance (Full) — herstel-service-worker.
 *
 * De oude service-worker.js (cache kgb-finance-full-v1) was cache-eerst en
 * werd nooit bijgewerkt, waardoor telefoons de oude app bleven tonen
 * (invullen onmogelijk door focusverlies). Deze versie vervangt hem bij de
 * eerstvolgende updatecontrole: oude caches wissen, netwerk-eerst werken
 * en open pagina's één keer herladen zodat de nieuwe app verschijnt.
 * De pagina registreert daarna sw.js als definitieve service worker.
 * Gegevens in localStorage worden niet aangeraakt.
 */
const CACHE = 'kgb-full-v20';
const SHELL = ['./', './index.html', './manifest.webmanifest'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then(clients => Promise.all(clients.map(c => {
        try { return c.navigate(c.url); } catch (err) { return null; }
      })))
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then(resp => {
        if (resp && resp.ok && new URL(e.request.url).origin === self.location.origin) {
          const copy = resp.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy));
        }
        return resp;
      })
      .catch(() => caches.match(e.request).then(r => r || caches.match('./index.html')))
  );
});

/* Updatebalk (2026-12-28): activeer pas na tik op 'Bijwerken'. */
self.addEventListener("message", (event) => {
  if (event.data && (event.data.type === "SKIP_WAITING" || event.data === "skipWaiting")) {
    self.skipWaiting();
  }
});
