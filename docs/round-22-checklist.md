# Round 22 checklist

(Each builder of this round adds its own heading below.)

## Photo viewer

On the **test site** (casecapture.pro) and in the app's own preview of the web page. Nothing is on `main`. No database change. Use a case with a dozen
made-up photos, ideally with a hero photo, a few cover photos, photos under findings and photos on treatment steps. Pictures to look at first:
`docs/round-22-preview/viewer-*.png` (made-up tooth pictures only).

### Your test (about 10 minutes, on your phone)

1. **Photos go category by category.** Open the web page of a case, tap any photo, then swipe through them (or press the arrows on a computer). You first see all the
   face photos, then all the inside-the-mouth photos, then X-rays, and so on, each category together, until the last treatment photos. The hero photo and the cover photos
   are no longer at the front: each stands among the photos of its own category.
2. **The gallery has small headings.** Back on the page, the photo section now has a small grey heading per category ("Intraoral", "Panoramic (OPG)" ...) instead of one big
   mixed block of pictures.
3. **A row of small pictures under the tools.** While a photo is open, a row of small squares sits under the tool bar, one per photo, with a small label before the first
   photo of each category. The photo you are looking at has a coloured frame. Slide the row sideways with a finger; tap any small picture to jump to it.
4. **The row gets out of the way.** Zoom in on the photo: the row disappears. Pick the pen and start drawing: it disappears while you draw. Zoom back out (or the "fit" button): it returns.
   On a phone held sideways (very short screen) there is no row at all, on purpose, so the photo keeps its room.
5. **Zoomed in: pull past the edge.** Zoom in with two fingers and move the photo around: it moves freely and nothing else happens. When the photo is already at its bottom
   edge and you keep pushing your finger **up**, the photo follows you a little (like a rubber band); let go after a good long pull (about a finger's width) and the viewer **closes**.
   A short pull just springs back. At the left or right edge, a good long sideways pull moves to the **next / previous photo** (finger to the left = next, like when not zoomed).
6. **Two fingers never zoom the page.** With a photo open, pinch as hard as you like: only the photo zooms, never the whole page or the app around it. Close the photo: the page
   can be pinched as before. Try this on the shared link (`/s/...`) and on the preview inside the app.
7. **Arabic.** Open an Arabic case page: the row runs right to left, the labels are in Arabic, the tool bar stays as it is.

### Things to know

- Pictures in the row are the same pictures (nothing extra is stored or sent), so the page is no bigger than before.
- A web page file you saved earlier is a separate file and keeps working exactly as it did; only pages made from now on have the new viewer.
- The tool bar wraps to two lines on a narrow phone: the row follows it and the photo always stays clear of both.

## Recharge: settings to fill and what dry run shows

- Type your InstaPay phone number in the Owner Console under Settings, Payments, InstaPay ("InstaPay phone number"), then press Save: dentists see it with a Copy button, and the app uses it to recognise your name on their payment screenshot.
- Every payment request now shows in the "Automatic check" column what the automatic check would do, even while the switches for InstaPay and Vodafone Cash are still off ("Would approve" or "Would hold"); nothing is approved by itself until you turn dry run off and switch the method on.
- A dentist now sees only "Received, being checked" or "Approved"; the list of checks (and notes such as "this picture was sent before") is for you in the console only.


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
