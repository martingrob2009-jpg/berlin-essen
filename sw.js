// Legt die App beim ersten Öffnen vollständig ab. Bei Änderungen an der App VERSION erhöhen.
const VERSION = 'v10';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'osm.js', 'db.js', 'cards.js', 'diary.js', 'backup.js', 'live.js', 'look.js', 'drinks.json', 'maplibre-gl.js', 'maplibre-gl-worker.js', 'maplibre-gl.css', 'opening_hours.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const NAME = 'berlin-app-' + VERSION;
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('berlin-app-') && n !== NAME).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/data/')) return;
  e.respondWith(caches.open(NAME).then(async c => (await c.match(e.request.mode === 'navigate' ? 'index.html' : e.request, { ignoreSearch: true })) || fetch(e.request)));
});
