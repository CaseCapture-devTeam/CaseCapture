# Browser tests of the exports

These tests open the real, built app in real browser engines and check the files it makes: PowerPoint, PDF, the web page and the
story picture, in English and Arabic.

## Run them

```
npm run test:e2e -w @casecapture/web          # everything (builds the app first, about a minute)
npm run test:e2e -w @casecapture/web -- --project=webkit
npm run test:e2e -w @casecapture/web -- export-check
npm run test:e2e:ui -w @casecapture/web       # Playwright's window, to watch and re-run
```

First time on a machine: `npx playwright install chromium firefox webkit` (about 300 MB). A browser that is not installed, or that
cannot start (Firefox on Windows needs the Microsoft Visual C++ runtime), is left out with a note; `E2E_STRICT=1` makes that an error.
`E2E_REUSE_BUILD=1` skips the rebuild when `dist-e2e` is already there (only safe when the app code did not change).

The report is `apps/web/playwright-report/` (open `index.html`); a failed test keeps a trace in `apps/web/test-results/`
(`npx playwright show-trace <trace.zip>`). Both folders are git-ignored. `npm test` (Vitest) does **not** run these tests.

## How it works

- **The app** is built by `support/serve.mjs` with a throw-away test licence key and served with `vite preview` on port 4789
  (`E2E_PORT` changes it). The key is made once and kept in `e2e/.generated/` (git-ignored); it is not a secret of any kind.
- **The server** is answered inside the browser (`support/mockApi.ts`, `fixtures/api.ts`): the sign-in, the licence card (signed
  with the test key), the app settings, sync. Nothing leaves the machine and no database or account is needed. Each test signs in
  through the real login page.
- **The projects** are `chromium`, `firefox`, `webkit` (desktop) and two phone emulations: `Pixel 7` (Chromium) and `iPhone 14` (WebKit).
- WebKit as shipped by Playwright for Windows and Linux has no Ed25519 in WebCrypto (like Safari / iOS before 17). Nothing special is
  needed: the app checks the licence card in plain JavaScript there (`packages/shared/src/licenceFallback.ts`), so these projects also
  prove that an engine without Ed25519 can sign in.
- The export check page accepts an optional look in the address, only for these tests: `/export-check?motion=slides&istyle=ivory&ba=1`
  (`motion`, `istyle`, `arrange`, `bgfx`, `style`; `ba=1` adds a before / after pair). Unknown values are ignored.

## What each spec proves

| Spec | Proves |
| --- | --- |
| `export-check.spec.ts` | On every project, English and Arabic sample: all four files are made by the real export code; the "This device" panel says what the engine really is; the main button is the one the table in `features/export/deliver.ts` promises (Save / Share / Download). |
| `export-files.spec.ts` | The files taken out with the Download button, checked in Node: PowerPoint is a valid package (XML parses, relationships resolve, Arabic: `rtl="1"` on tables and cells, `lang="ar-SA"` runs); PDF has one page per slide, extractable text, the Arabic words, no replacement characters; the story picture is 1080 x 1920 with its photo really drawn (matters most on WebKit). |
| `export-html.spec.ts` | The web page, opened as a `file://` file, JavaScript on, in every mode (flow, slides, cinematic, kinetic, parallax, reveal, rise, tilt) and two web styles, English and Arabic: every section becomes visible, no console or page errors, no broken pictures. |
| `export-html.keys.spec.ts` | The keyboard moves through the sections and back (reversed in Arabic); the before / after slider follows a drag and the arrow keys (left to right in Arabic too). |
| `export-html.nojs.spec.ts` | JavaScript switched off: all text and photos are visible and in the flow of the page. |
| `export-html.arabic.spec.ts` | Arabic: right to left, nothing aligned to the left, no clipped text, list text on the right, slides move the right way. Print: one column, no fixed chrome, nothing hidden. |
| `export-html.phone.spec.ts` | A 375 px phone screen (flow, slides, cinematic, kinetic, parallax, reveal, tilt): nothing sticks out sideways and no box (page, scroller, section) can be dragged sideways, the top bar stays off the hero photo; "reduce motion": nothing fades, slides or smooth-scrolls. |
| `export-share.phone.spec.ts` | The PUBLIC share page (`/s/:id`) opened for real with a made-up case, encrypted the way the app does it (the server's two public answers come from the browser), at 320, 360 and 390 px, English and Arabic, in flow, slides, cinematic and kinetic: the page, the frame's document, the inner scroller and every section cannot be dragged sideways (also checked with a sideways push), nothing sticks out, the top bar stays on one line with its sign-up button whole; the reading counter does not say "almost read" at the top of a long page; and a page stored with the older style (a link shared before the fix) is put right when opened. Runs on Chromium and the two phone emulations (mobile WebKit has no mouse wheel: there the sideways push is left out). |
| `delivery.spec.ts` | With the user agents of the Facebook and Instagram browsers, an Android web view and a home-screen iPhone app, the check page reports the device and shows the right main button; the real export step warns about an in-app browser **before** Generate (Generate stays off until "Export anyway"). |
| `offline.spec.ts` | Chromium only. After one online visit the service worker lets English exports work offline; the first Arabic PDF made offline fails politely (that file only, the page stays alive); after one Arabic PDF made online, Arabic works offline too. |
| `app-link.spec.ts` | The "link for another app" (version 2: `/e/:id#key`, only the owner's signed-in devices, no PIN) framed by a page on ANOTHER site (two made-up https addresses answered inside the browser): the case opens as the shared case PAGE with edit buttons (a frame inside the frame); a tick leaves as one sealed entry with the owner's pass; not signed in -> "sign in first" and the sign-in opens as a page of its own; a browser that asks first shows ONE button; one that can never allow it ends in "open in my CaseCapture app"; another account sees "does not open on this account"; Arabic is right to left; and a slow phone (the app's main file held for 15 s) is NOT thrown back to the start by the blank-page guard. |
| `links-fit.spec.ts` | Desktop Chromium. The two link pages (the shared case `/s/` and the link for another app `/e/` framed by another site) at 320, 360, 390, 768, 820, 1024, 1280 and 1440 px, English then Arabic through the page's own `EN | العربية` switch, plus light and dark at two sizes: nothing can be dragged sideways (page, frame, sections), the top bar stays on one line with its parts apart, the switch has 44 px buttons and turns the bar, the direction and the case; the app link fills its frame without a second scroll bar and its edit buttons never sit on the words. Saves a picture of every size and language in `docs/round-39-preview/` (`links-<page>-<width>-<lang>[-dark].png`). |
| `probes.spec.ts` | The checks used by the web-page specs can say "yes": small made-up pages with hidden text, a too-wide box, a soft glow that makes the scroller or a section draggable sideways, and a broken picture. |

The phone projects repeat only the main web-page modes (the same engine's desktop project covers the rest); the whole suite takes
roughly 8 to 10 minutes on a 12-core laptop.

## What emulation can NOT prove

These need a real device and the owner's eyes, using **Settings > Data > Check exports on this device**:

- the real iPhone / iPad share sheet and "Save to Files" (Playwright's iPhone is desktop WebKit with a phone screen and user agent);
- where a download lands and whether the Files / Downloads app shows it;
- the installed (home-screen) app: only the "standalone" flag is faked here;
- real in-app browsers (Facebook, Instagram, TikTok, WhatsApp): only their user agents are faked;
- the Windows build of WebKit is not Safari: fonts, scrolling and gesture details can differ;
- how PowerPoint, Keynote, Google Slides or a PDF reader draw the files (the package and the text are checked, not the pixels);
- real mobile networks, memory limits of old phones, and Google Drive.
