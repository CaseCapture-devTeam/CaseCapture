# Updates now really arrive (branch fix/update-reaches-latest, 2026-10-20)

## What was wrong

You saw the round "Updating to the latest version…" screen, but the app came back **without** the new features. Only Ctrl+Shift+R
brought them, and phones, tablets and normal users cannot do that.

Why, in plain words: the app keeps a saved copy of itself on the device, so it can open without internet. That saved copy is kept by a
small helper inside the browser (the "service worker"). After we publish, the update screen reloaded the page **while the old helper was
still in charge**, for example because the new copy had not finished downloading yet, or a slow phone had not switched to it yet. The old
helper then showed its old saved copy again. Worse, after one try the app gave up on that version until the app was fully closed, which
an installed app on a phone almost never is.

We proved it with a test that does exactly what a publish does: it builds the app twice (old and new), opens the old one with its helper
in charge, switches the server to the new one and waits, without pressing anything. On the old code the page stayed on the old version
in several cases, on Chrome and on Safari's engine: a slow network, a new helper that the browser could not find yet, and even a normal
network now and then.

## What was changed

1. **The app's page now comes from the internet first.** The helper still keeps the saved copy, but only uses it when there is no internet
   (or the internet does not answer within 3 seconds). So any reload while you are online shows what the server has, whichever helper is in
   charge. The few files that belong to that page follow it, so an old page and new files are never mixed.
2. **The switch waits until the new version has really taken over** (up to 15 seconds on a slow phone) before reloading.
3. **The app checks itself after every update.** Before the reload it notes on the device which version it is going to. The page that
   comes back compares. Still the old version? It does by itself what Ctrl+Shift+R does: it drops the saved copy (never your cases, photos
   or settings, which live elsewhere on the device) and loads the newest from the internet. This happens once per new version.
4. **If it still cannot update** (no internet, or the new version is not fully out yet) it says "Could not update now. We will try again."
   (in English or Arabic) and tries again later by itself: after 30 seconds, then 1, 2, 4, 8 and at most every 10 minutes, whenever the app
   is opened, comes back to the front, the internet returns, or our server announces the new version. Never in a fast loop.
5. **The round update screen stays on through the reload** until the new version is running, so you never see the old app flash in between.
6. Link pages (a shared case, a patient page, an invitation, a doctor page) and the page shown inside another company's system are still
   never reloaded by themselves.
7. Each time the "drop the saved copy" step was needed, the app files a small problem report (Console → Issues, kind "Update failed", with the
   explanation "The update reached the new version only after the app dropped its saved copy…"), so we can count how often it happens. No
   patient data is in it, only why and how many tries.
8. The by-hand reset page `/reset` can now send you back to the page you were on (`/reset?next=/cases`); it only accepts a page of our own site.

## What happens now on a phone or tablet

- Online: open the app after we publish and you see the round update screen for a few seconds, then the new version. No key, no closing
  the app, no clearing anything.
- App left open: within about a minute of a publish (or when you come back to it) the same screen appears and the new version comes.
- Offline: the app opens from its saved copy as before, and updates the next time it is online.
- One honest note: this fix arrives on a device through the old update path one last time. If a device stays on the old version after
  this publish, closing and opening the app once (or opening `/reset`) brings it; from then on every update follows the new path above.

## Your 3-step test

1. We publish this version to the test site. Then publish any small change after it (we will tell you when).
2. On your phone (and the tablet), just open the app, or switch back to it if it was open. Do not press any key or clear anything.
3. Within a few seconds you should see the round "Updating to the latest version…" screen, then the app with the small change (look for the
   change itself). Try once with the app in Arabic too.

If the app instead shows "Could not update now. We will try again.", check the internet and wait a minute; it should then update by itself.

## For the team (technical)

- `apps/web/public/shell-sw.js` is loaded into the generated worker before Workbox's routes (`importScripts`); navigations are network-first
  (3 s, then the precached `index.html`), fixed-name files (`/assets/index.js`, `/assets/i18n/*`, `/heavy-files.json`, `/boot-guard.js`) follow the
  navigation's source (same build as the precache → precache; newer → network; from the precache → precache).
- `apps/web/src/app/appUpdate.ts`: `UpdateTarget` note in localStorage (`cc.updateTarget`), `retryGap`, `verifyAfterUpdate`, `hardRecover`
  (`offlineCopy.ts`), `switchOn` waits for `controllerchange` / `activated` (15 s); `openUpdate.ts` runs the check first.
- `index.html`: the inline loader shows the update ring again on a page that came back still old, and has the "later" step; CSP hash updated in `public/_headers`.
- Proof: `npx playwright test -c playwright.update.config.ts` (see `apps/web/e2e/README.md`, "The update test").
