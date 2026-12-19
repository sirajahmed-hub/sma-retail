// Keeps the app itself on this device so a till can open and sell with no connection.
// It never stores anything from /api: sales and prices are kept by the till, in one place.
const CACHE = 'sma-__VERSION__'
const FILES = ["__FILES__"]

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return
  if (e.request.mode === 'navigate') {
    // Newest version when there is a connection, the saved one when there is not.
    const saved = () => caches.match(url.pathname.startsWith('/till') ? '/till' : '/')
    e.respondWith(fetch(e.request).then(async (r) => (r.status < 500 ? r : (await saved()) ?? r)).catch(saved))
    return
  }
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)))
})
