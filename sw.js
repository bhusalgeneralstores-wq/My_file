/* ═══════════════════════════════════════════════════════════
   POWER-GIF MEAL Dashboard — service worker

   Two different jobs, so two different strategies:

   · The programme data (data.xlsx) and the brochure are asked
     for over the network first. A dashboard that quietly shows
     last month's figures because they were cached would be
     worse than one that admits it is offline. The cache is
     only the fallback when the network cannot be reached.

   · Everything else — the page, the renderers, the icons — is
     served from cache at once and refreshed in the background,
     so the app opens instantly and still picks up a new
     deployment on the next launch.

   Bump VERSION on every deploy: it is what retires the old
   cache and lets the new page through.
   ═══════════════════════════════════════════════════════════ */

const VERSION = 'pgif-v2';
const SHELL = VERSION + '-shell';
const DATA  = VERSION + '-data';

/* Everything needed to open the dashboard with no network at all.
   The PDF renderer is deliberately left out: it is 1.3 MB and only
   matters on the brochure page, so it is cached when first used. */
const PRECACHE = [
  './',
  './index.html',
  './xlsx.mini.min.js',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './manifest.webmanifest'
];

/* asked for over the network first — these change */
const FRESH = /(\.xlsx|\.xls|brochure\.pdf)(\?|$)/i;

/* Video and audio are left to the network entirely. A player asks for
   byte ranges and expects 206 responses; the Cache API stores a plain
   200, so a cached film would download whole and refuse to seek —
   Safari will not play it at all. Not caching it keeps seeking right. */
const MEDIA = /\.(mp4|webm|ogv|mov|m4v|m4a|mp3|wav)(\?|$)/i;

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(SHELL)
      .then(c => Promise.allSettled(PRECACHE.map(u => c.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== SHELL && k !== DATA).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

/* let the page tell a waiting worker to take over now */
self.addEventListener('message', event => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const req = event.request;

  /* The dashboard polls data.xlsx with HEAD to see whether it changed.
     Offline that would hard-fail, so answer it from the cache instead —
     the page then treats the data as unchanged rather than missing. */
  if (req.method === 'HEAD') {
    event.respondWith(
      fetch(req).catch(() =>
        caches.match(req, { ignoreMethod: true })
          .then(hit => hit
            ? new Response(null, { status: 200, headers: hit.headers })
            : new Response(null, { status: 504 })))
    );
    return;
  }
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // leave other hosts alone
  if (MEDIA.test(url.pathname)) return;              // see MEDIA above
  if (req.headers.has('range')) return;              // any ranged request

  /* ── data: network first, cache only as a fallback ── */
  if (FRESH.test(url.pathname)) {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(DATA).then(c => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then(hit => hit || Response.error()))
    );
    return;
  }

  /* ── the page itself: network first, so a new deployment lands
        on the next launch rather than the one after ── */
  if (req.mode === 'navigate' || /\/(index\.html)?$/.test(url.pathname)) {
    event.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone();
          caches.open(SHELL).then(c => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html').then(hit => hit || caches.match('./')))
    );
    return;
  }

  /* ── everything else: serve from cache, refresh behind it ── */
  event.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(SHELL).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
