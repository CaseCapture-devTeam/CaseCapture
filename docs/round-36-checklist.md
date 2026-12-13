# Round 36: the loading screen of links (branch `feat/link-loader`)

Why: a colleague opened a shared case from WhatsApp, saw an empty grey page and a thin browser line, and thought "it does not open". It did open, a bit later.
Now a link page shows a loading screen at once, with a ring that fills round the CaseCapture logo, a percentage and a line that says what is happening.

Pictures: `docs/round-36-preview/` (phone 390 wide).

## What changed

- **Loading screen** on shared case links (`/s/`), patient pages (`/p/`) and team invitations (`/j/`): logo that breathes gently, ring with a soft glow, percentage, one line of what is happening ("Connecting…", "Getting the app ready…", "Downloading the case (locked)…", "Unlocking on this phone…", "Almost there…").
- **Shared case only:** a glowing button "Make cases like this, free" (it never blocks the case) and one line of benefits that changes every few seconds.
- **After 6 seconds:** "Slow network: still working. Keep this page open." **After 20 seconds with nothing arriving:** a "Try again" button and a tip (switch between Wi-Fi and mobile data).
- English and Arabic (follows the language you chose in the app, else the phone's), light and dark.
- **Faster first open (about 10 percent less to download):** the owner's console words are no longer part of every visitor's first download. The offline copy of the app (about 3 MB) now starts only after the link page is drawn, so it no longer fights with the page for the connection.

## Test on your phone

1. Open a shared case link from WhatsApp (best: on mobile data, or switch Wi-Fi off for a moment). You should see the loading screen at once, the ring filling, the percentage going up, and then the case. It should never be a blank grey page.
2. Do the same with a patient page link: ring, logo, percentage; **no** sign-up button and **no** benefit lines there.
3. Turn on airplane mode, open a link: after about 20 seconds you should see "Try again" and the tip. Turn the network on and press "Try again".
4. Change the phone to Arabic (or choose Arabic in the app first): the loading screen reads right to left and the ring runs the other way round.
5. Switch the phone to dark mode: the loading screen is dark.
6. Phone set to "reduce motion": the logo and the glow of the button still move gently (slower), they do not freeze.
7. A link with a wrong or cut key: the loading screen goes away at once and the usual message ("this link is incomplete") shows.
8. Open the owner console (Owner, on your phone or computer): it should open as before, only a split second of the CaseCapture loading sign first. Check one page of each section for any word shown as a long code like `console.nav.overview`; tell me if you see one.
9. Open the normal app, log in: nothing should look different.

## Known limits (honest)

- The loading screen can only show once the first small files of the page (the page itself and its style sheet, about 60 KB) have arrived. On a very bad line there can still be a moment of white before it.
- The percentage of the first part is the app's own files arriving (counted by file); when the phone cannot tell, it moves slowly by itself and stops at 45 until the app really starts.
- The first open still downloads about 1.1 MB (packed). Cutting it much further means splitting the app itself into a small part for links and a big part for dentists: a bigger job, to plan together.
