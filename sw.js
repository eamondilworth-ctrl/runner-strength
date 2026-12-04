// Bump CACHE when you change any file so phones pick up the new version.
const CACHE = 'runner-strength-v7';
const FILES = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./figure.js",
  "./planner/ui.js",
  "./planner/model.js",
  "./planner/runs.js",
  "./planner/dates.js",
  "./planner/intervals.js",
  "./manifest.webmanifest",
  "./icon.svg",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./img/bent-calf-finish.webp",
  "./img/bent-calf-start.webp",
  "./img/bird-dog-finish.webp",
  "./img/bird-dog-start.webp",
  "./img/dead-bug-finish.webp",
  "./img/dead-bug-start.webp",
  "./img/front-plank-finish.webp",
  "./img/front-plank-start.webp",
  "./img/glute-bridge-finish.webp",
  "./img/glute-bridge-start.webp",
  "./img/hip-hinge-finish.webp",
  "./img/hip-hinge-start.webp",
  "./img/pushup-finish.webp",
  "./img/pushup-start.webp",
  "./img/reverse-lunge-finish.webp",
  "./img/reverse-lunge-start.webp",
  "./img/side-leg-raise-finish.webp",
  "./img/side-leg-raise-start.webp",
  "./img/side-plank-finish.webp",
  "./img/side-plank-start.webp",
  "./img/split-squat-finish.webp",
  "./img/split-squat-start.webp",
  "./img/step-down-finish.webp",
  "./img/step-down-start.webp",
  "./img/straight-calf-finish.webp",
  "./img/straight-calf-start.webp",
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

// Network first so updates arrive quickly; fall back to the cache offline.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }).then((hit) => hit || caches.match('./index.html')))
  );
});
