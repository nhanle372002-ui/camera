const CACHE = 'magic-card-camera-v5';
const HEAVY = /\/(vendor|models|cards|icons)\//;
const FILES = [
  './', 'style.css', 'app.js', 'photo-zoom.js', 'compositor.js', 'detector.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-512.png',
  'vendor/mediapipe/vision_bundle.mjs', 'vendor/mediapipe/wasm/vision_wasm_internal.js', 'vendor/mediapipe/wasm/vision_wasm_internal.wasm',
  'models/hand_landmarker.task', 'models/magic_touch.tflite',
  ...['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].flatMap((r) => ['S', 'H', 'D', 'C'].map((s) => `cards/${r}${s}.png`)),
];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
));

// Big immutable assets are served from the cache; the small app files are refreshed in the background
// so the trick keeps working with no signal but still picks up updates.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(e.request, { ignoreSearch: true });
    if (cached && HEAVY.test(url.pathname)) return cached;
    const fresh = fetch(e.request).then((res) => { if (res.ok) cache.put(e.request, res.clone()); return res; });
    if (!cached) return fresh;
    fresh.catch(() => {});
    return cached;
  }));
});