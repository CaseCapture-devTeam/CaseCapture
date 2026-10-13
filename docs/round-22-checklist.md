
## The Guide button

On the **test site** once published. Nothing is on `main`. One small addition on the server side: a new remembered preference ("which guide buttons already drew your attention"); no database change. The website and the server must go out in the same deploy (an older server would refuse the new remembered preference).

- **What changed:** the grey "?" at the end of **Diagnose**, **Plan** and **Track** is now a **Guide** button (a soft blue pill with a play icon). The **Photos** step has one too. Tap it and a pop-up opens: the page's name, a small moving picture (the same drawn scene as in "How it works"), a few short numbered points, and a **Watch the full story** button at the bottom.
- **You choose the look from the pictures in `docs/round-22-preview/`:**
  - **Pill** (`guide-button-pill-phone.png`, `guide-button-pill-pc.png`): the word "Guide" with the icon. On a phone narrower than 360 px it shrinks to the round icon by itself.
  - **Icon** (`guide-button-icon-phone.png`, `guide-button-icon-pc.png`): only the round icon.
  - The pill is what is built now. Tell me "icon" and it is a one-word change.
  - `guide-button-pill-phone-first-visit.png` shows the soft ring that pulses around the button the first time.
- **The pop-up:** `guide-sheet-phone.png` (English), `guide-sheet-phone-ar.png` (Arabic, right to left), `guide-sheet-pc.png`. On a phone it slides up from the bottom and the button to the full story stays at the bottom where the thumb is.

## Your test (about 5 minutes)

1. Open a case on your phone, go to **Diagnose**. The first time ever, the Guide button should pulse a soft ring three times and then rest. Open another chapter (**Plan**, **Track**) and the Photos step: each one pulses once, on its own. Come back later, or on your other device: no ring any more (it is remembered for your account).
2. Tap **Guide**. The picture should start by itself and loop. Tap the small pause button on the picture: it stops. Tap again: it plays. Count the points: 4 for Diagnose, 5 for Plan, 4 for Track, 4 for Photos. Each should be one short line you can follow.
3. Nothing should jump: the title row has the same height whether the button is pulsing or resting.
4. Press the cross, or Escape on a computer: the pop-up closes and the Guide button is highlighted again for the keyboard.
5. Tap **Watch the full story**: you land on "How it works" (part 1). Go back and your case is exactly as you left it.
6. Switch the app to Arabic: the button says «الدليل», the points read right to left, the picture does not mirror (like the story).
7. Phone settings, "Reduce motion" on (Accessibility): no ring at all, and the picture waits as a still image with a **Play** button until you tap it.

## What to look at

- Are the points really short enough on your phone, and in the right order? Tell me any line to tighten.
- Does the pause button sit over the picture awkwardly? (It is a small round button in the corner of the picture.)
- Which look: **pill** or **icon**?

## Which screens have a guide, and which picture each shows

- **Photos** → story scene 1 ("Drop your photos in, they sort themselves"), part 1.
- **Diagnose** → scene 3 ("Diagnose: record once"), part 1.
- **Plan** → scene 4 ("Plan: every problem gets a treatment"), part 1.
- **Track** → scene 5 ("Track: tick, and everything follows"), part 1.
- To give another screen a guide later: one entry in `apps/web/src/features/guide/guides.ts`, its words in `apps/web/src/features/guide/i18n.ts` (English and Arabic), and one `<GuideButton id="..." />` in the screen's title row.
