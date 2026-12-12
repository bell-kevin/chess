/*
 * The service worker that lets the game be installed and played offline.
 *
 * The build prepends two constants (see vite.config.ts): VERSION, which
 * changes whenever any built file does, and PRECACHE, every file the app
 * needs. Installing caches all of them up front, the bot's worker included,
 * so the game works offline from the first visit onwards, not just for the
 * files that happened to be loaded.
 */
/* global VERSION, PRECACHE */

const CACHE = `chess-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
});

// A new version takes over once every tab of the old one has closed, and
// clears out the old version's cache as it does.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('chess-') && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/** Stores a good response for next time, without holding up this one. */
const remember = (request, response) => {
  if (response.ok) {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(request, copy));
  }
  return response;
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) {
    return;
  }

  if (request.mode === 'navigate') {
    // The page itself: from the network when there is one, so a new release
    // shows up on the next visit, and from the cache when offline.
    event.respondWith(
      fetch(request)
        .then((response) => remember('./', response))
        .catch(() =>
          caches.match('./', { ignoreVary: true }).then((cached) => cached ?? Response.error()),
        ),
    );
    return;
  }

  // Everything else has a content hash in its name or never changes, so the
  // cached copy is always the right one. `ignoreVary`, because a server that
  // sends `Vary: Origin` would otherwise make the module scripts, which are
  // requested with an Origin header, miss the copies cached without one.
  event.respondWith(
    caches
      .match(request, { ignoreVary: true })
      .then((cached) => cached ?? fetch(request).then((response) => remember(request, response))),
  );
});
