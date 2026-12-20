// Bump CACHE when you change any file so phones pick up the new version.
const CACHE = 'runner-strength-v92';
const FILES = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./progress.js",
  "./figure.js",
  "./library.js",
  "./workouts.js",
  "./planner/ui.js",
  "./planner/model.js",
  "./planner/runs.js",
  "./planner/dates.js",
  "./planner/intervals.js",
  "./planner/activities.js",
  "./planner/trace.js",
  "./planner/load.js",
  "./planner/export.js",
  "./planner/wellness.js",
  "./planner/laps.js",
  "./planner/stats.js",
  "./planner/history.js",
  "./planner/rides.js",
  "./planner/minicharts.js",
  "./vendor/leaflet/leaflet.js",
  "./vendor/leaflet/leaflet.css",
  "./planner/sync.js",
  "./planner/importer.js",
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
  // cache: 'reload' skips the browser's HTTP cache so a new version never stores old files.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

// Saved copy first, so the app opens instantly whatever the signal. Every
// file still asks the network in the background and saves what comes back,
// so the next open has it; a new version (CACHE bumped) also installs in the
// background and the app reloads into it once (see app.js). Waiting on the
// network for every file used to mean one round trip per level of imports,
// several seconds on a phone, before anything showed.
// cache: 'no-cache' makes the browser re-check each file with GitHub Pages
// instead of reusing its own HTTP cache (which on iPhone home-screen apps
// could keep an old version around).
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const network = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(async (response) => {
      if (response.ok) { const cache = await caches.open(CACHE); await cache.put(req, response.clone()); }
      return response;
    });
    const cached = await caches.match(req, { ignoreSearch: true });
    if (!cached) return network.catch(() => caches.match('./index.html'));
    event.waitUntil(network.catch(() => {}));
    return cached;
  })());
});
