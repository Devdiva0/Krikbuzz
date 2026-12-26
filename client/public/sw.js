// Krikbuzz service worker (bonus): offline scorecard + Web Push wicket alerts.
//
// Caching strategy
//  - Page (navigations): network first, cached copy when offline. Network first
//    so a redeploy is picked up at once (a stale page would point at old assets).
//  - Built assets (/assets/*, hashed names): cache first. They never change.
//    They are precached at install by reading the asset URLs out of index.html,
//    because the first page load fetches them before this worker controls it.
//  - Match data (the match with its balls, leaderboard, chat): network first, last
//    good copy when offline, so the scorecard still shows without a network. A saved
//    copy carries the header x-kb-offline, so the page can say how old it is.
//    While a match is open the page keeps that copy up to date itself, so the polls for
//    new balls (one a second where live connections are blocked) are not saved.
const VERSION = 'v8';
const SHELL = `kb-shell-${VERSION}`;
const DATA = 'kb-data'; // the page writes here too (src/offline.ts)

async function precache() {
  const cache = await caches.open(SHELL);
  await cache.addAll(['/', '/manifest.webmanifest', '/icon-192.png', '/logo-64.png', '/favicon.png']);
  const html = await (await cache.match('/')).text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  await cache.addAll([...new Set(assets)]);
  // Fonts are referenced from the CSS, not the HTML: cache the woff2 files too. Only the Latin
  // ones: Greek, Cyrillic and the rest (340 KB) are fetched, and kept, if a name ever needs them.
  for (const css of assets.filter((a) => a.endsWith('.css'))) {
    const text = await (await cache.match(css)).text();
    const fonts = [...text.matchAll(/url\((\/assets\/[^)]+\.woff2)\)/g)].map((m) => m[1]).filter((f) => /-latin-\d/.test(f));
    await cache.addAll([...new Set(fonts)]);
  }
}

self.addEventListener('install', (e) => {
  e.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== DATA).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const offlineJson = () => new Response(JSON.stringify({ error: 'offline' }), { status: 503, headers: { 'content-type': 'application/json' } });

async function networkFirst(request, cacheName) {
  try {
    const res = await fetch(request);
    if (res.ok) {
      const copy = res.clone();
      caches.open(cacheName).then((c) => c.put(request, copy));
    }
    return res;
  } catch {
    const hit = await caches.match(request);
    if (!hit || request.mode === 'navigate') return hit || null;
    // Mark saved copies, so the app can tell them from fresh data.
    const headers = new Headers(hit.headers);
    headers.set('x-kb-offline', '1');
    return new Response(await hit.blob(), { status: hit.status, headers });
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith(networkFirst(req, SHELL).then((r) => r || caches.match('/')));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  if (/^\/api\/matches(\/[^/]+)?$/.test(url.pathname) || /^\/api\/matches\/[^/]+\/(leaderboard|chat)$/.test(url.pathname)) {
    e.respondWith(networkFirst(req, DATA).then((r) => r || offlineJson()));
    return;
  }
  if (['/manifest.webmanifest', '/icon-192.png', '/logo-64.png', '/favicon.png'].includes(url.pathname)) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
  }
  // Everything else (auth, posts, /ws) goes straight to the network.
});

// Web Push: wicket alerts even when the app is closed.
self.addEventListener('push', (e) => {
  let data = { title: 'Krikbuzz Live', body: 'Something happened in the match', tag: 'krikbuzz', url: '/' };
  try { data = { ...data, ...e.data.json() }; } catch { /* not JSON */ }
  e.waitUntil(self.registration.showNotification(data.title, {
    body: data.body, tag: data.tag, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: data.url || '/' },
  }));
});

// A click on an alert goes to its match: the tab last used, if the site is open (it is told where to
// go, because only the page knows which match it is showing: src/hooks/useRoute.ts), else a new one.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    const open = cs.find((c) => new URL(c.url).origin === location.origin);
    if (!open) return self.clients.openWindow(target);
    open.postMessage({ open: target });
    return open.focus().catch(() => self.clients.openWindow(target)); // it was being closed
  }));
});
