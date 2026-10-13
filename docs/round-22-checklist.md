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


# Orthodontics: ceph first, filled by itself, records in steps

On the **test site**, nothing on `main`. No database change. Open an Orthodontics case, go to **Diagnose**.

## Your test (about 10 minutes)

1. **The order.** In Records the tools now run: Tooth chart, **Cephalometric analysis**, **Orthodontic analysis**, Case complexity. The same order is used for the problems list order and the export slides.
   - If you had *never* reordered the orthodontic tools (in the console content or in your own template) they switch by themselves, once. If you had reordered them, nothing moves.
2. **Type a few numbers** in the Cephalometric analysis (for example SNA 86, SNB 78, FMA 33, U1-SN 112, IMPA 96, lower lip to E-line 1.5, angle of convexity 11).
3. **Open the Orthodontic analysis.** The first group, **From the cephalogram**, has six rows filled by themselves (skeletal class, vertical pattern, upper and lower incisors, lips, profile). Each shows a dashed, light choice, a small **From ceph** label and the reason ("ANB 8°: Skeletal Class II"). Nothing is saved yet.
4. **Make one your own.** Tap any choice (even the light one): it turns solid and is saved as yours. Change a ceph number so the cephalogram now says something else: your choice stays, and a quiet line says "ceph: ..." with a button **Use ceph value** that takes it back.
5. **Fill the rest yourself** (molar relationship, overjet and so on) as before.
6. **Export.** The six rows print their value with no "from ceph" words. If only the cephalogram has numbers and you wrote nothing in the Orthodontic analysis, that analysis gets no slide of its own.
7. **Clear Aligners.** The same six rows are there but stay empty (that specialty has no cephalogram).

## The Records as steps: three looks to choose from (pictures in `docs/round-22-preview/`)

- **A (built, this is what you see in the app):** numbered list; the circle shows the step number, a **tick** once the tool has something you recorded, a dashed circle with "6 from ceph" when it only has values taken from the cephalogram. A **Next: ...** button at the foot of each open tool closes it, opens the next and takes you to it; after the last one it says **Next: Diagnosis** and leads to the problems. On opening, the first tool you have not filled is open. Pictures: `records-A-phone.png`, `records-A-pc.png`.
- **B (picture only):** the same rows joined by a vertical line with the current step highlighted. `records-B-phone.png`.
- **C (picture only):** one tool at a time under a strip of steps, with Back / Next. `records-C-phone.png`.
- Also pictures of the new group: `ortho-from-ceph-phone.png` and `ortho-from-ceph-ar-phone.png` (Arabic).
- Tell me A, B or C. Only A is built.

## Please check (clinical directions)

The mapping and its order are listed as review questions in `docs/clinical-norms.md` (Orthodontic analysis). Limits are the cephalometric tool's own norms (and your template's edited norms, if you changed them).

- Skeletal class: the class you confirmed in ceph, else ANB (above = Class II, below = Class III). Wits is not used here.
- Vertical pattern: FMA, else SN-MP (above = high angle, below = low angle).
- Upper incisors: U1-SN, else U1-NA (above = proclined). Lower incisors: IMPA, else L1-NB (above = proclined).
- Lips: lower lip to the E-line, else upper lip (in front = protrusive). Ricketts' values are adult values, so a child may read as "protrusive" more easily.
- Profile: angle of convexity N-A-Pog (above = convex, below = concave).

## Small things to know

- The last button says "Next: Diagnosis" as you asked; the card it leads to is called "Problems".
- An app that is not updated yet (an old installed copy) will ignore a newly published content version until it updates; the new app reads such versions.

## Recharge: the screenshot is read on our server

What changed in plain words: the payment screenshot is no longer read on the dentist's phone (that failed on real phones and could be faked). An AI service on
our server reads it instead, in about 5 to 8 seconds, and the dentist waits on a "Checking your payment" screen. The dentist only types the transaction id if he wants to.

### How to try it (about 10 minutes)

1. Open the Owner Console, Settings, Payments, "Recharge without typing". Check that "Read the screenshot with AI" is on and the reader is "Cloudflare AI". Leave **Dry run first ON**.
   (Nothing is approved by itself while dry run is on. Dentists only ever see "Received, being checked".)
2. On a phone, as a test dentist, start a small recharge, pay it with InstaPay or Vodafone Cash, and attach the real screenshot. Press **Send**. You should see
   "Checking your payment…" for a few seconds, then "Received · being checked". The "Type the transaction id (optional)" line stays folded away unless you open it.
3. In the console, Requests: open "Checks" on that request. You see what the AI read (app, status, amount, transaction id, receiver, time, fee, sender, whether the picture
   looks edited), which AI read it and how many seconds it took, and the eleven checks with ticks and crosses. "The AI's own answer" is folded at the bottom.
4. If the AI read something wrong, press **Read again** (only you can; only on a request that is still waiting). It never approves anything.
5. Try the wrong-app case: choose InstaPay, then attach a Vodafone Cash screenshot. The dentist sees "This screenshot is from Vodafone Cash, but you chose InstaPay..." with a
   button to go back and choose the right method; the picture is kept.
6. Settings, Payments, under the switches: "How the reader is doing" shows how many screenshots were read, how many worked, the typical seconds, today's AI spend against your daily
   budget, and why some failed. The Usage tab has one line with this month's AI cost.

### Things to know

- The AI never approves alone while dry run is ON. When you later switch dry run off and a method on, a payment is approved only if **all eleven checks** pass.
- If the AI is off, over budget, too slow or breaks, the dentist is **never** blocked: the request is saved and waits for you ("Received · being checked").
- Limits you can change: reads per dentist per hour (10) and the daily AI budget (1 US dollar). The default model costs about a tenth of a cent per screenshot.
- **The honest limit:** a well-forged picture can pass any reader, human or AI. That is why "Always hold the first payment of a new dentist", the amount limit and the daily
  cap stay, and why the undo window exists. Keep them on.
- Payment screenshots (names and numbers of payer and receiver, never patient data) now reach an AI service and are stored for your review. Paste the paragraph from
  `docs/privacy-receipt-ai-paragraph.md` into Settings, Legal (privacy page) before you switch automatic approval on.
- An older app that still sends its own reading is not harmed: the server ignores that reading completely.

## Faster sync through Google Drive

**What changed, in plain words.** Before, a change you made on one device took about half a minute to several minutes to show on your
other devices. It now takes seconds. Nothing about your privacy changes: your cases still travel only through your own Google Drive.
Our server is only told "case number X changed at time T" (a random code, never a name, a photo or a note).

- **Your change is sent sooner.** The app waits 1.5 seconds after your last change (4 seconds at most if you keep on editing) instead of
  5 seconds, and a change made while a send is running goes out right after it.
- **A small text change is one request to Google Drive.** Before it was three or more. The app trusts "the folder is still there" for
  3 minutes. A folder you delete by hand is noticed on the next check (within 3 minutes, at once on "Sync now" or when the app is opened).
- **The text arrives before the big pictures.** For a case with a new photo: the small preview picture goes first, then the case text,
  then the other devices are told, and only then the full-size picture. On your other device you will see the new text and the small
  preview within seconds; the full-size photo follows a little later (the app asks for it again by itself after 15 seconds, 45 seconds,
  2 minutes). A photo is never lost or taken for deleted because its big file is not there yet.
- **Your other device fetches only that case.** It does not list every case and does not read the library again. If anything is unclear
  (a brand-new case, a lot of cases at once, a file it cannot find) it simply does the full look, as before. The full look every few
  minutes is still there as the safety net.
- **An open case keeps its newer copy.** When you are typing in a case and a newer copy from the other device has to wait for a calm
  moment, the app keeps the copy it already downloaded (for 10 minutes) and puts it in when you pause, without downloading again. A case
  changed on both devices still waits for "Update now", and a deleted case still disappears at once.
- **Smaller fixes.** If another browser tab of yours is busy sending, the app tries again after 2 seconds (up to 3 times). Two devices
  that save at the same moment no longer miss each other. The line under "Keep my devices in step" now tells the truth: Standard checks
  when the app opens, about every 5 minutes while it is open, and at once when your other device saves.

**Test with two devices (for example your tablet and your phone), both with the app open and Google Drive connected:**

1. On the tablet open a case and change a word in a note (for example the doctor name). Wait about 5 seconds.
   On the phone the change should be there without touching anything. Try this three times.
2. On the tablet add a photo to a case. On the phone you should see the case and a small version of the photo within seconds. The
   full-size photo can take a little longer. Open the case on the phone after a minute: the photo is sharp.
3. Change two different cases at the same moment, one on each device. After a few seconds both changes are on both devices.
4. Open a case on the phone and type in it while you change the same case on the tablet. The phone keeps what you type; stop typing for
   two seconds and the tablet's change comes in. (If you changed the same case on both, the app still shows the "Update now" bar.)
5. Switch the phone's Wi-Fi off for a minute, change something on the tablet, switch Wi-Fi on. Within a few minutes the phone has it.

**Where to read the measured seconds:** Settings, Data, Sync details. On the device that RECEIVED the change, the line
**"Last change from another device"** says, for example, "on screen about 4.3 s after it was saved (through Google Drive)". Under it,
**"Requests in the last send"** says how many requests the last upload to Google Drive made (a small text change should say 1).
The "Copy details" button puts the same two lines in the text you can send me. The two clocks may differ a little, so the number is
"about", and it is never negative.

**Things I could not check without your real Google Drive:** the real speed of Google Drive (I measured the number of requests, not
the seconds), and the real phone with a real tab in the background. Please tell me the seconds you see on Sync details after a few
tries on your own devices.

# Round 22

## Share page that invites

On the **test site**. No database change (see the last line). Open any shared link in a private window (no account) to see what a colleague sees.

### Your test (about 5 minutes)

1. **The glow.** On a shared case, the top-right button (**Make a case like this, free** on a PC, **Try it free** on a phone) now has a light-blue halo that is always visible and slowly breathes a little wider and softer. It does not stop when you hover it. Press **Tab** until it is selected: a clear white ring appears around it.
2. **Less motion.** Turn on "reduce motion" in your phone or PC settings and reopen the link: the halo is still there, but it stands still.
3. **The greeting.** On a PC the bar says "Dr. Sara Hassan shared this case with you" when the case has the doctor's name, and the old line "A case shared with you via CaseCapture" when it has none. On a phone the bar has no room for the line; the name is on the card at the end instead.
4. **The card at the end.** Scroll to the very last page of the case (after "Thank you"). A centred card says "Dr. ... made this case with CaseCapture in minutes", "Photos and notes in, a case like this out: slides, PDF and this page", with two buttons: **Make a case like this, free** and **How it works**. Both open a new tab. Try the card in a few of the page looks / motion styles (slides, one-at-a-time, normal scroll): it should be reachable in each. It does not show when the case is printed.
5. **The slide-up bar.** Open a link, read down past the middle, and wait. After at least 20 seconds and half of the case, a small bar slides up from the bottom with one line, the button and an X. It does not take the keyboard focus, closes with the X or the **Esc** key, never shows while a photo is open full screen, and steps away when the end card is on screen. It shows once per link in a browser: reload and it is gone. (To see it again: use a private window, or clear the site data.)
6. **Arabic.** Switch the app to Arabic and open a link of an Arabic case: the button, the greeting, the card and the bar read right-to-left.
7. **The open count (your own dialogs).** Open **Share a link** on a case that has a link, and the patient page dialog: the first thing on the link card is now a small chip with an eye, **Opened 3 times** (grey **Not opened yet** until someone opens it), then the quieter line. Open the link in another window and wait up to 30 seconds (or click back into the app window): the number goes up by itself while the dialog is open.

### What to look at

- Is the halo noticeable but not shouting? On a light case page and on a dark one?
- Is "Make a case like this, free" the right promise? (Same words on the card and the bar.)
- On a phone: does the slide-up bar cover anything you need? It sits above the small "Made with CaseCapture" line.
- Insights: "Tapped Create your free account" now counts taps in all three places (top bar, end card, slide-up bar) as one number. The three places cannot yet be told apart: that needs one small database change (see the report of this round).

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


## Instant mirror between your devices

On the **test site** (casecapture.pro) once published. Nothing is on `main`. **No database change.** The server and the website go out in the same deploy (the server now
relays the new locked message; an older server simply does not, and then nothing changes: your devices keep using Google Drive only, as before).

**What it is, in one sentence:** when you tick a step or type something in a case on one device, your **other open device** shows it **within about a second or two**,
instead of waiting for Google Drive. The small change travels through our live line **locked with your account key**: our server only hands the locked text to your other
open devices, cannot read it and does not keep it. Google Drive is still where everything is stored, exactly as before.

### Your test (about 10 minutes, two devices, e.g. phone and tablet, both signed in to the same account with Google Drive connected)

Before you start: open **Settings > Data > Sync details** on each device. Under "Live line" you should see **Instant mirror: On**. (If you see "Off: this device has no
account key", type your password once on that device when it asks, or sign out and in again, then look again. "Off: live line closed" means the device is hidden or
offline for the moment.)

1. **Same list open on both.** On both devices open the case **list** (not a case). On device A open a case, tick a step, and go back to the list on A. Watch device B: the
   case's progress should change on B within a second or two, without you touching B and without waiting for Drive.
2. **The case open on both.** Open the **same case** on both devices. On A tick a step (or type a word in a note). On B the step should become ticked within a second or two. If
   you are typing on B at that moment, B waits for a calm moment (or shows the "Update now" bar if you changed the same case on B too) and does not jump under your finger.
3. **Both change at once.** Tick one step on A and add a different step on B at nearly the same time. After a few seconds both devices show **both** changes. Nothing is lost.
4. **Where to read the measured time.** On the receiving device open **Settings > Data > Sync details**: the line **"Last change by the instant mirror"** says "on screen about
   N s after it was saved (instant mirror)". The line above it, "Last change from another device", is the same measurement for Google Drive. Tap **Copy details** and both
   lines are in the text too (with the line "Instant mirror: on / off: ...").
5. **Switch the internet off on B for a minute**, tick on A, switch it back on: B catches up through Google Drive by itself (a little later than usual). Nothing is lost,
   nothing is doubled.

### What does NOT go through the mirror (these arrive through Google Drive a few seconds later, as before)

- **Pictures.** A new photo, a removed photo, an edited photo: the other device shows the change after the Drive round trip. (If you add a photo and tick a step in one go, the
  tick also waits for Drive: a change that touches pictures is never mixed with the instant copy.)
- **New cases** (a case the other device has never had) and **removing a case** (trash, delete for good, bring back): new cases come through Drive; removals have their own
  instant signal that was built before.
- A device that is **not signed in to the same account**, has **no account key**, or has **no Google Drive connected**: it simply does not use the mirror.
- A case that is very large (it would need more than four messages): Drive carries it.

### Things to know

- The mirror changes nothing about who uploads to Google Drive: the device where you made the change uploads it as always; the other device does not upload what it merely received.
  If the first device is switched off before it could upload, the other device uploads the change itself after five minutes.
- When your open case changes under you because of the mirror, no pop-up notice appears each time (the screen changing is the notice); a change that had to wait for a calm
  moment is announced as usual.
- To add to the Privacy page (Settings > Legal): the paragraph is in `docs/privacy-instant-mirror-paragraph.md` (English and Arabic).
