/*
 * The blank-page guard. After an update the browser's offline worker can keep serving an OLD copy of the page whose files are gone,
 * and the dentist sees nothing at all. This small script runs before the app: when a file of ours fails to load, or the app has
 * not drawn anything after a while, it drops the offline worker and the cached files (never the cases: the database and the
 * settings stay) and loads the page once more. A second failure in a row shows a plain message instead of trying for ever.
 * Plain script, no modules: it must run even where the module script is what failed.
 */
(function () {
  var KEY = 'cc.bootGuard';
  var WAIT_MS = 12000;
  var done = false;
  function flag() {
    try { return sessionStorage.getItem(KEY); } catch (e) { return null; }
  }
  function mark(v) {
    try { sessionStorage.setItem(KEY, v); } catch (e) { /* no storage: still worth a try */ }
  }
  function mounted() {
    var root = document.getElementById('root');
    return !!(root && root.childNodes.length);
  }
  function message() {
    var root = document.getElementById('root');
    if (!root || mounted()) return;
    // the loading screen of the link pages (index.html) would cover this message
    try { if (window.__ccLoader) window.__ccLoader.fail(); } catch (e) { /* no loading screen */ }
    root.innerHTML =
      '<div style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.25rem;line-height:1.6;color:#0A2E5E">' +
      '<p><strong>CaseCapture</strong> could not start. Check your connection and <a href="/" style="color:#0B3C7D">try again</a>. Your cases are safe on this device.</p>' +
      '<p dir="rtl" lang="ar">تعذّر تشغيل CaseCapture. تحقّق من اتصالك ثم <a href="/" style="color:#0B3C7D">حاول مرة أخرى</a>. حالاتك محفوظة على هذا الجهاز.</p></div>';
  }
  function reset(why) {
    if (done) return;
    done = true;
    if (flag() === 'tried') { mark(''); message(); return; }
    mark('tried');
    var jobs = [];
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); }));
      }
      if (window.caches && caches.keys) jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); }));
    } catch (e) { /* nothing to drop */ }
    var go = function () { try { location.replace(location.pathname + location.search); } catch (e) { location.reload(); } };
    Promise.all(jobs).then(go, go);
    setTimeout(go, 4000);
    if (window.console && console.warn) console.warn('CaseCapture: the page did not start (' + why + '); the cached copy was dropped and the page is loaded again.');
  }
  // a script or stylesheet of ours that does not load (an old copy naming files that are gone)
  window.addEventListener('error', function (e) {
    var t = e && e.target;
    var src = t && (t.src || t.href);
    if (t && t !== window && typeof src === 'string' && src.indexOf('/assets/') >= 0) reset('a file failed to load');
  }, true);
  // nothing drawn after a while
  setTimeout(function () {
    if (!mounted()) reset('nothing drawn after ' + WAIT_MS / 1000 + ' s');
    else mark('');
  }, WAIT_MS);
  // a page that did start forgets the mark, so the guard is ready again for the next update
  window.addEventListener('load', function () { setTimeout(function () { if (mounted()) mark(''); }, 1500); });
})();
