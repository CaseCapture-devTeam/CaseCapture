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

## Patient page: each photo with its problem

On the **test site**. Nothing is on `main`. No database change. Use a made-up case.

What changed: on the patient's page, a photo you linked to a problem (a tooth finding, a typed problem, a key finding) now shows
**directly under that problem's words**, not in a big group at the top. Photos linked to nothing (smile, front view, X-rays) stay in the
group at the top, and photos of a treatment step stay under their step. Nothing is shown twice in "What we found".

Two pictures to choose from (in `docs/round-22-preview/`):

- **Picture A (this is what the page does now):** the top group holds only the photos linked to no problem and no step. A linked photo is
  with its problem. `patient-beside-A-phone.png`, `patient-beside-A-ar-phone.png` (Arabic), `patient-beside-A-pc.png` (computer).
- **Picture B (only a picture, not on the page):** the top group holds every photo you ticked, and the linked ones are also under their
  problem (so they appear twice). `patient-beside-B-phone.png`.
  Tell me "A" or "B". If B, it is one switch in the build, no redesign.

Checks:

1. Link two photos to a tooth finding, one photo to a problem you typed (no tooth), three photos to a key finding you typed, and tick them all.
   Open the patient page: each problem is followed by its own photos. One photo is wide, two sit side by side, three or more go two to a row.
2. A problem with no photo stays a plain bullet. The order of the problems is the order of your list (a problem is not moved up because it has photos).
3. A key finding you typed that is not in the problem list now has its own line (so its photo has somewhere to sit). You can reword it in
   "What the patient will read" like any other line.
4. A photo taken for one tooth of a problem on several teeth has that tooth's name under it. A photo of a problem on one tooth has no name.
5. Tap a photo whose tooth has a "Your mouth" story: it opens that story, where the photo is big. A photo with no story is just a picture.
6. Photos linked to nothing (and the before / after pair) are still at the top of "What we found". Photos on a step are under the step only.
7. In the dialog, the words under a photo now say the truth: "With: Caries · deep: 16" for a linked photo, "Step: Extractions (before)" for a step photo,
   nothing for a photo linked to nothing.
8. Switch the page to Arabic and look again (right to left). Switch the mouth map off: the photos are still under their problems.
9. Tick many photos: the page still sends. If it is too big, unlinked photos are left out first, then linked ones; a photo left out disappears from every place at once.

## Diagnosis: finding or problem

On the **test site**. Nothing is on `main`. No database change. **Your note became this:** not every point of the diagnosis is a problem (a straight profile is a point, not a problem). The app now
guesses which points are findings and which are problems, and one tap on a dot flips any of them. Only problems wait for a treatment. Pictures to look at first:
`docs/round-22-preview/diagnosis-kinds-phone.png`, `diagnosis-kinds-phone-ar.png`, `plan-findings-folded-phone.png`, `patient-also-noted-phone.png` (made-up case, "Straight profile" is the finding).

**Please review the list of chips the app treats as findings:** `docs/round-22-neutral-findings.md` (one table: specialty, column, chip, Arabic). I kept it short on purpose: when unsure, a chip stays a problem.
Tell me which lines to remove or add; you can also change it yourself (Console, a problem column, "A finding, not a problem") and a dentist can in his own template.

### Your test (about 10 minutes, on your phone, English then Arabic)

1. **Diagnose is now "Diagnosis".** Every row has a dot at its start. A filled dot is a problem, a hollow ring is a finding. A finding reads quieter (lighter words).
2. **One tap flips it.** Tap the dot of "Straight profile": it becomes a problem (filled). Tap again: a finding. The row never moves under your finger. The same action is in the "..." menu of the row
   ("Mark as a problem" / "Mark as a finding"). The undo button takes your tap back (one tap is one undo step).
3. **On a 360 px phone the row stays one line of buttons:** dot, words, camera, star, "...". Long words wrap, the buttons do not.
4. **The star is now called "Key point"** (Arabic: "نقطة أساسية") on the Diagnose and Plan screens and in the "link a photo" window. The cover and the files still say "Key findings".
5. **Plan.** Only problems are counted and wait for a treatment: "N problems still need a treatment", "0 of N problems have a treatment". A tooth item you marked as a finding (for example a missing tooth you
   do not want treated) has no "Not planned yet" and leaves the numbers. A new folded line **"Findings · N"** (closed) lists the findings quietly; open it and tap **"Make it a problem"** to bring one back.
6. **Patient page.** "What we found" lists the problems; under it, a small heading **"Also noted"** lists the findings in a quieter list (never worded as a problem). A finding keeps its photos. Flip a point:
   the line moves between the two lists and **your own reworded sentence stays**. "What the patient will read" in the page dialog shows the same two groups.
7. **PowerPoint, PDF and web page.** The problem list prints the problems. After it, a quiet **"Findings"** line (cover and problem slide) or block (web page) holds the findings. A case with no finding prints exactly as before.
8. **Team case.** Open a shared case on a colleague's phone: the Diagnose tab and the Plan tab show the same split as yours (the colleague's page gets only the words of your findings, not your taps).
9. **Another device.** Flip a point on the phone; on the tablet it flips too (two devices merge by point; if both flipped the same point, the later device wins).
10. **Console and My templates.** Under each problem column's chips: "A finding, not a problem", one 44 px toggle per chip. Mark or unmark a chip, publish; a new case follows it.

### Things to know

- Your tap is remembered for that case and that point only; a better guess later never overrides it. Copying a case keeps your taps; "Use as template" starts clean.
- The guess: a clinical tool whose reading came out **normal** (for example a normal ANB writing "Class I skeletal") is a finding; a chip in its column's "finding" list is a finding; tooth-chart items are problems.
- The exported files made before your last flip are marked "made before your last changes" (a flip changes what the files print).
- Not done on purpose: key findings that are not in a problem column (typed in the cover only, or proposed by a tool for the cover) have no row on the Plan page, so a "Findings" line there does not list them. They still count in the chapter bar's "N found".
- **Before this goes live, the server must be deployed with this branch first** (the checker for the owner's content and for the templates library now accepts the new optional "finding" lists; an older server would refuse a document that has them).
