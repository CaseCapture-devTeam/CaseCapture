/*
 * The by-hand reset page (/reset, public/reset.html): drops the app's offline worker and its saved files (never the cases: the database and the settings stay),
 * then opens the app again from the network. This is what a hard reload (Ctrl+Shift+R) does, for a phone or a tablet that has no such key.
 * `/reset?next=/some/page` opens that page of the app afterwards. Only a path of THIS site is accepted (it must start with one "/"); anything else
 * (another site, "//other.site", "/\other.site", "javascript:") opens the app's start page instead.
 * Plain script, no modules (it must run whatever state the app is in). Not in the offline copy: it always comes from the network.
 */
(function () {
  'use strict';

  /** The page to open afterwards: a path of this site, or "/" for anything else. */
  function safeNext(raw, origin) {
    if (typeof raw !== 'string' || raw.charAt(0) !== '/' || raw.charAt(1) === '/' || raw.charAt(1) === '\\') return '/';
    for (var i = 0; i < raw.length; i++) if (raw.charCodeAt(i) < 32) return '/';
    try {
      var u = new URL(raw, origin);
      if (u.origin !== origin) return '/';
      if (u.pathname.charAt(0) === '/' && u.pathname.charAt(1) === '/') return '/';
      if (/^\/reset(?:\.html)?$/.test(u.pathname)) return '/';
      return u.pathname + u.search + u.hash;
    } catch (e) {
      return '/';
    }
  }
  // the tests read it from here (apps/web/src/app/resetPage.test.ts)
  window.__ccResetNext = safeNext;
  if (window.__ccResetTest) return;

  var next = '/';
  try {
    next = safeNext(new URLSearchParams(location.search).get('next'), location.origin);
  } catch (e) {
    next = '/';
  }
  var jobs = [];
  try {
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      jobs.push(
        navigator.serviceWorker.getRegistrations().then(function (rs) {
          return Promise.all(rs.map(function (r) { return r.unregister(); }));
        }),
      );
    }
    if (window.caches && caches.keys) {
      jobs.push(
        caches.keys().then(function (ks) {
          return Promise.all(ks.map(function (k) { return caches.delete(k); }));
        }),
      );
    }
  } catch (e) {
    /* nothing to drop */
  }
  var went = false;
  function link(text) {
    var a = document.createElement('a');
    a.href = next;
    a.textContent = text;
    return a;
  }
  function go() {
    if (went) return;
    went = true;
    var en = document.getElementById('en');
    var ar = document.getElementById('ar');
    if (en) {
      en.textContent = 'Done. ';
      en.appendChild(link('Open CaseCapture'));
    }
    if (ar) {
      ar.textContent = 'تم. ';
      ar.appendChild(link('افتح CaseCapture'));
    }
    setTimeout(function () { location.replace(next); }, 800);
  }
  Promise.all(jobs).then(go, go);
  // a browser that never answers: go anyway
  setTimeout(go, 5000);
})();
