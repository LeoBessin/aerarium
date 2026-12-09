/*
 * Aerarium service worker. It only makes the app shell load fast and open
 * offline (to the sign-in screen or a "can't reach the server" message); it never
 * stores your data:
 * - /api/… is never touched, so no financial data lands in the browser's cache.
 * - Page loads go to the network first; the last index.html is the offline fallback.
 * - Built files under /assets/ have a content hash in their name, so a cached
 *   copy is always the right one: they're served from the cache.
 * - Anything else (icons, manifest) is network-first with the cache as fallback.
 * Bump VERSION to drop everything cached by older versions.
 */
const VERSION = 'v1'
const CACHE = `aerarium-${VERSION}`
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/favicon.svg']

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('aerarium-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(CACHE)
  try {
    const response = await fetch(request)
    if (response.ok) cache.put(fallbackUrl ?? request, response.clone())
    return response
  } catch (err) {
    const cached = await cache.match(fallbackUrl ?? request)
    if (cached) return cached
    throw err
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE)
  const cached = await cache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.ok) cache.put(request, response.clone())
  return response
}

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return

  if (request.mode === 'navigate') {
    // Every route is the same single-page app, cached once under '/'
    event.respondWith(networkFirst(request, '/'))
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request))
  } else {
    event.respondWith(networkFirst(request))
  }
})
