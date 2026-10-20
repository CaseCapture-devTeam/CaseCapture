/* global self, caches, fetch, URL, Response, Promise, Map, setTimeout */
/*
 * THE APP'S FRONT DOOR IS ALWAYS THE NEWEST ONE. A plain script loaded INTO the generated service worker by `workbox.importScripts` (apps/web/vite.config.ts),
 * BEFORE Workbox sets up its own routes, so it sees every request first. It has no imports and must stay ES2017-safe.
 *
 * Why: the offline copy (Workbox's precache) used to answer the app's page (index.html) and the files with a FIXED name (the first file of the app
 * assets/index.js, the text files assets/i18n/*, heavy-files.json, boot-guard.js) straight from the saved copy. So any reload while the old worker was still in
 * charge (the new one not downloaded or switched on yet, a slow phone) showed the OLD app again, even though the server had the new one: the
 * "Updating…" ring came, and the old app came back.
 *
 * Now:
 *  - THE PAGE (every navigation of the app) comes from the network first. The saved copy is used only when there is no network, or when the network has not
 *    answered within 3 seconds (a very slow line): then the app opens from the saved copy as it always did, and the app's own update check takes over.
 *  - THE FIXED-NAME FILES follow the page they belong to, so a page never runs with the files of another version:
 *      * the page came from the network and it is the SAME version as the saved copy (nothing was published since): the saved copy answers (fast, offline-safe);
 *      * the page came from the network and it is ANOTHER version: the network answers (the saved copy only if the network fails);
 *      * the page came from the saved copy: the saved copy answers.
 *  - Everything else (the files with a hash in their name, pictures, fonts...) is left to Workbox as before: a hashed name changes with its content, so a saved
 *    one can never be stale, and a new page asking for a new hashed file the old worker does not have simply gets it from the network.
 * The by-hand reset page, the server's addresses and the text reader's files are never touched here.
 */
(function () {
  'use strict';

  /** How long a navigation waits for the network before the saved copy is shown (only when there is a saved copy). */
  var SHELL_TIMEOUT_MS = 3000;
  /** How long a fixed-name file waits to learn where its page came from (normally already known). */
  var MODE_WAIT_MS = 1500;
  /** The files without a hash in their name that the app needs to start (see vite.chunks.ts). */
  var FIXED = /^\/(?:assets\/index\.js|assets\/i18n\/[^/]+\.js|heavy-files\.json|boot-guard\.js)$/;
  /** Navigations that are not the app's page: the server, the health check, the text reader's files, the by-hand reset page. */
  var SKIP = /^\/(?:api\/|v1\/|health|ocr\/|reset(?:\.html)?$)/;
  var PRECACHE = /^workbox-precache/;
  var BUILD = /<meta\s+name=["']cc-build["']\s+content=["']([^"']*)["']/i;

  /** Where each open page came from: client id -> Promise of 'cache' | 'net'. */
  var modes = new Map();
  /** The version of the saved copy of the page (read once per worker start, only once it exists). */
  var savedBuild = null;

  function wait(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function remember(id, mode) {
    if (!id) return;
    modes.set(id, mode);
    if (modes.size > 40) modes.delete(modes.keys().next().value);
  }

  /** A file from the saved copy (Workbox keeps it under the address with a revision added, hence ignoreSearch), or undefined. */
  async function saved(path) {
    try {
      var names = await caches.keys();
      for (var i = 0; i < names.length; i++) {
        if (!PRECACHE.test(names[i])) continue;
        var cache = await caches.open(names[i]);
        var hit = await cache.match(new URL(path, self.location.origin).href, { ignoreSearch: true });
        if (hit) return hit;
      }
    } catch (e) {
      /* no saved copy can be read: the network is the only way */
    }
    return undefined;
  }

  function buildOf(html) {
    var m = BUILD.exec(html || '');
    return m && m[1] ? m[1] : null;
  }

  async function savedVersion() {
    if (savedBuild) return savedBuild;
    var page = await saved('/index.html');
    var id = page ? buildOf(await page.text()) : null;
    if (id) savedBuild = id;
    return id;
  }

  /** Is the page that came from the network the same version as the saved copy? Then its files may come from the saved copy. */
  async function modeOf(res) {
    try {
      if (!res || !res.ok || res.type === 'opaqueredirect' || (res.headers.get('content-type') || '').indexOf('text/html') < 0) return 'net';
      var both = await Promise.all([res.clone().text(), savedVersion()]);
      var net = buildOf(both[0]);
      return net && both[1] && net === both[1] ? 'cache' : 'net';
    } catch (e) {
      return 'net';
    }
  }

  async function fallbackFor(path) {
    // a file opened directly (a picture, the manifest) is its own saved copy; any address of the app is the app's page
    if (/\.[a-z0-9]+$/i.test(path) && path !== '/index.html') {
      var file = await saved(path);
      if (file) return file;
    }
    return saved('/index.html');
  }

  async function navigation(event) {
    var path = new URL(event.request.url).pathname;
    var setMode;
    var mode = new Promise(function (resolve) {
      setMode = resolve;
    });
    remember(event.resultingClientId, mode);

    if (self.navigator && self.navigator.onLine === false) {
      var offline = await fallbackFor(path);
      if (offline) {
        setMode('cache');
        return offline;
      }
    }
    var net = fetch(event.request).then(
      function (res) {
        setMode(modeOf(res));
        return res;
      },
      function () {
        return null;
      },
    );
    var first = await Promise.race([
      net,
      wait(SHELL_TIMEOUT_MS).then(function () {
        return 'late';
      }),
    ]);
    if (first && first !== 'late') return first;
    var copy = await fallbackFor(path);
    if (copy) {
      setMode('cache');
      return copy;
    }
    // no saved copy (the very first visit): wait for the network however long it takes
    var late = first === 'late' ? await net : null;
    setMode('net');
    return late || Response.error();
  }

  async function fixed(event) {
    var path = new URL(event.request.url).pathname;
    var known = event.clientId ? modes.get(event.clientId) : undefined;
    var mode = known
      ? await Promise.race([
          known,
          wait(MODE_WAIT_MS).then(function () {
            return 'net';
          }),
        ])
      : 'net';
    if (mode === 'cache' || (self.navigator && self.navigator.onLine === false)) {
      var copy = await saved(path);
      if (copy) return copy;
    }
    try {
      var res = await fetch(event.request);
      if (res.ok) return res;
      var keep = await saved(path);
      return keep || res;
    } catch (e) {
      var backup = await saved(path);
      if (backup) return backup;
      throw e;
    }
  }

  self.addEventListener('fetch', function (event) {
    var req = event.request;
    if (req.method !== 'GET') return;
    var url;
    try {
      url = new URL(req.url);
    } catch (e) {
      return;
    }
    if (url.origin !== self.location.origin) return;
    if (req.mode === 'navigate') {
      if (SKIP.test(url.pathname)) return;
      // this answer is final: Workbox (which would answer from the saved copy) does not see the request
      event.stopImmediatePropagation();
      event.respondWith(navigation(event));
      return;
    }
    if (FIXED.test(url.pathname)) {
      event.stopImmediatePropagation();
      event.respondWith(fixed(event));
    }
  });
})();
