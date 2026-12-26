/**
 * The service worker (`PL-10`).
 *
 * Hand-written rather than generated, and the reasons are worth stating because
 * the obvious move was `vite-plugin-pwa`:
 *
 *   - A generated precache manifest would pull the whole build down on first
 *     visit — the Leaflet chunk, the Recharts chunk, the React Flow canvas —
 *     about a megabyte of code a caretaker's phone never opens. The crew app is
 *     the part of this product most likely to be on a weak connection and a
 *     cheap handset, so it caches what each person actually loads instead.
 *   - Push and the install flow need a hand-written worker anyway, which leaves
 *     the plugin contributing only that precache list.
 *
 * **What this does not do.** It does not keep the bus reporting while the phone
 * is locked, and nothing can: a service worker cannot read geolocation, and
 * `watchPosition` belongs to the page. What closes the iOS half of `CA-09` is
 * *installation* — a standalone app from the home screen is suspended far less
 * aggressively than a Safari tab, and the screen wake lock in
 * `useTrackingPublisher` is honoured there. This worker is what makes the app
 * installable at all, and `PwaInstallCard` is what asks the crew to do it.
 *
 * It also does not drain the attendance outbox in the background. Background
 * Sync would fire with no page running, and the access token lives in memory in
 * the page by design (`docs/SECURITY.md`) — a worker has no credential to send
 * with, and giving it one would mean persisting a bearer token to storage to
 * save a few seconds on a retry the page already performs when it reopens.
 */

/*
 * Bumping this is how a cache generation is retired. `activate` deletes every
 * cache that does not carry the current version, which is safe precisely
 * because activation waits for the last controlled page to go — see the note
 * on `skipWaiting` below.
 */
const VERSION = 'v1';
const SHELL_CACHE = `shell-${VERSION}`;
const ASSET_CACHE = `assets-${VERSION}`;

/** The document every route renders into. An SPA has exactly one. */
const SHELL_URL = '/';

/**
 * How many hashed build files to keep.
 *
 * Vite names them by content, so a deploy adds a new set rather than replacing
 * the old one and nothing here ever becomes invalid — only unreachable. Without
 * a bound the cache would grow by a full bundle per deploy for ever on a phone
 * that is never reinstalled. 120 is comfortably more than one build's worth of
 * chunks, so a single generation is never evicted mid-session.
 */
const ASSET_CACHE_LIMIT = 120;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.add(new Request(SHELL_URL, { cache: 'reload' }))),
  );

  /*
   * Deliberately no `skipWaiting()`.
   *
   * Taking over from the previous worker while its pages are still open, and
   * then deleting its caches in `activate`, strands a running tab: the user
   * navigates, React lazily imports a chunk from the build it was served, and
   * that file is gone from both the cache and — after a deploy — the server.
   * The screen dies with a chunk-load error in the middle of a trip. Waiting
   * costs one reload and cannot do that.
   */
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name !== SHELL_CACHE && name !== ASSET_CACHE)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

/* -------------------------------------------------------------------------- */
/* Fetching                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Paths this worker must never answer from a cache.
 *
 * This is the safety rule of the whole file. A cached `/api/tracking/fleet`
 * would put a bus on a parent's map where it was twenty minutes ago, with no
 * sign that anything was wrong — and `docs/REALTIME.md` names showing a dead
 * position confidently as the single thing this product most needs to avoid.
 * The same goes for a manifest that no longer reflects who is aboard. Live data
 * is fetched or it is absent; it is never remembered.
 */
const isLiveData = (url) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/');

/** Content-addressed build output: the name changes when the bytes do. */
const isHashedAsset = (url) => url.pathname.startsWith('/assets/');

async function trim(cacheName, limit) {
  const cache = await caches.open(cacheName);
  const entries = await cache.keys();
  // `keys()` is insertion-ordered, so the head is the least recently added.
  await Promise.all(entries.slice(0, Math.max(0, entries.length - limit)).map((k) => cache.delete(k)));
}

/**
 * Navigations: the network first, the shell as a fallback.
 *
 * Network-first and not cache-first, so a deploy reaches the crew on their next
 * load rather than whenever a cache generation happens to retire. The fallback
 * is what makes the app open at all in a basement car park or a tunnel — the
 * shell renders, the routes mount, and the screens that need the API show their
 * own error and retry states, which they already have.
 */
async function handleNavigation(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(SHELL_CACHE);
      await cache.put(SHELL_URL, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(SHELL_URL, { cacheName: SHELL_CACHE });
    if (cached) return cached;
    throw new Error('Offline and the app shell has not been cached yet.');
  }
}

/** A hashed file can be served from the cache without revalidating: see above. */
async function handleAsset(request) {
  const cached = await caches.match(request, { cacheName: ASSET_CACHE });
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(ASSET_CACHE);
    await cache.put(request, response.clone());
    void trim(ASSET_CACHE, ASSET_CACHE_LIMIT);
  }
  return response;
}

/**
 * Everything else same-origin: serve what we have, refresh behind it.
 *
 * The icons, the manifest, the favicon — small, stable, and unhashed, so they
 * must not be pinned the way `/assets/` is.
 *
 * The refresh is handed back to the caller for `event.waitUntil` rather than
 * left running on its own. A service worker is killed as soon as the browser
 * decides it is idle, and `respondWith` resolves the moment the cached copy is
 * returned — so an unheld revalidation is routinely terminated before it
 * writes. The cache would then never update, and the one guarantee this
 * strategy exists to give, that an unhashed file eventually changes, would
 * quietly not hold.
 */
function handleStatic(request) {
  const run = caches.open(ASSET_CACHE).then(async (cache) => {
    const cached = await cache.match(request);

    const network = fetch(request)
      .then((response) => {
        if (response.ok) return cache.put(request, response.clone()).then(() => response);
        return response;
      })
      .catch(() => cached);

    return { cached, network };
  });

  return {
    response: run.then(({ cached, network }) => cached ?? network),
    done: run.then(({ network }) => network),
  };
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only plain GETs. A POST is a write and has no business being replayed.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Another origin's problem: map tiles, Google's sign-in script, fonts.
  if (url.origin !== self.location.origin) return;

  if (isLiveData(url)) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (isHashedAsset(url)) {
    event.respondWith(handleAsset(request));
    return;
  }

  const { response, done } = handleStatic(request);
  event.respondWith(response);
  // Keeps the worker alive until the background refresh has actually written.
  event.waitUntil(done);
});

/* -------------------------------------------------------------------------- */
/* Push (`PL-11`, `PA-07`)                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Show what the server sent, and nothing it did not.
 *
 * The payload arrives rendered — `notificationService` writes the wording when
 * the notification is created, so a parent reads what was true at the time —
 * and this worker could not improve on it even if it wanted to: it has no
 * access token, so it cannot call the API to look anything up.
 *
 * A push that fails to parse still raises a notification. Chrome and Firefox
 * both revoke a site's push permission after repeated "silent" pushes, so
 * swallowing a malformed payload quietly would cost the subscription itself.
 */
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }

  const title = payload.title || 'School Transport Manager';

  event.waitUntil(
    self.registration.showNotification(title, {
      body: payload.body || '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: payload.tag || payload.id || undefined,
      /*
       * A safety notice overrides the phone's quiet handling and stays on
       * screen until it is dealt with. An arrival at a stop does not: a parent
       * who gets a persistent, vibrating alert for every routine event stops
       * reading them, and the one that mattered arrives looking like the
       * hundred that did not.
       */
      requireInteraction: payload.priority === 'CRITICAL',
      silent: payload.priority === 'LOW',
      data: { url: payload.url || '/' },
    }),
  );
});

/**
 * Open the thing the notification is about.
 *
 * An already-open window is focused and navigated rather than joined by a
 * second one. A crew member with two copies of the app open is a crew member
 * whose taps are landing in the tab they cannot see.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin);

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

      for (const client of windows) {
        if (new URL(client.url).origin !== target.origin) continue;
        await client.focus();
        if ('navigate' in client) await client.navigate(target.href);
        return;
      }

      await self.clients.openWindow(target.href);
    })(),
  );
});

/**
 * The browser rotated or dropped the subscription.
 *
 * It cannot be renewed from here — the page owns the API client and the token —
 * so the open tabs are told, and `push.js` re-subscribes and re-registers with
 * the server. With no tab open there is nothing to do but wait for the next
 * one, which `push.js` also handles by reconciling on every start.
 */
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) client.postMessage({ type: 'push-subscription-lost' });
    })(),
  );
});
