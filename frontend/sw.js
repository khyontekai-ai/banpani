// Banpani service worker.
// Strategy: NETWORK-FIRST for everything (so a live crisis tool is always up to date the
// moment it's online), falling back to the last cached copy only when the network fails -
// so the app still opens and the last-seen map still shows on a dead connection.
const CACHE = 'banpani-v123';
const PRECACHE = [
  './', 'index.html', 'world.html', 'world.js', 'styles.css', 'app.js', 'config.js', 'fullscreen.js', 'i18n.js', 'theme.js',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'about.html', 'privacy.html', 'press.html', 'how-it-works.html', 'manifesto.html', 'contributors.html', 'volunteers.html', 'archive.html', 'situation.html', 'sandbox.html', 'india-hazards.js', 'favicon.ico', 'doc.css', 'doc.js',
  'favicon.png', 'favicon.svg', 'icon-192.png', 'apple-touch-icon.png',
  'manifest.webmanifest', 'data/india-outline.json', 'data/assam-districts.geojson', 'data/relief-camps.json', 'data/odisha-districts.geojson', 'data/odisha-camps.json', 'data/colombia-districts.geojson', 'data/colombia-camps.json', 'data/bangladesh-districts.geojson', 'data/bangladesh-camps.json',
  'data/assam-live.json', 'data/barak-facilities.geojson',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE).catch(() => {})).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const requestUrl = new URL(request.url);
  if (requestUrl.origin === location.origin &&
      (/^\/api\/(?:reports|offers)\/[^/]+\/contact$/.test(requestUrl.pathname) ||
       requestUrl.pathname.startsWith('/api/admin/') || request.headers.has('authorization'))) return;
  // Network-first: fetch fresh, update the cache, and fall back to cache only if offline.
  e.respondWith(
    fetch(request).then(resp => {
      if (resp && resp.status === 200 && requestUrl.origin === location.origin &&
          !/\b(?:no-store|private)\b/i.test(resp.headers.get('cache-control') || '')) {
        const copy = resp.clone(); caches.open(CACHE).then(c => c.put(request, copy));
      }
      return resp;
    }).catch(async () => {
      // Offline fallback: serve the cached copy of THIS exact url if we have it. Never substitute a
      // different page. Event pages and other routes need their own cached copies.
      const hit = await caches.match(request);
      if (hit) return hit;
      // Only the Assam app shell falls back to index.html, and only for the root navigation.
      if (request.mode === 'navigate') {
        const p = new URL(request.url).pathname;
        if (p === '/' || p === '/index.html') { const shell = await caches.match('index.html'); if (shell) return shell; }
      }
      return Response.error();   // a real Response (not undefined) so the fetch handler never throws
    })
  );
});
