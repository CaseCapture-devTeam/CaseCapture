# Round 17: your devices stay in step

On the **test site** (casecapture.pro). Nothing is on `main`. Built on 2026-10-10 after your two screenshots (PC up to date, tablet an hour
behind) and your three pop-up choices. No database change. Use made-up cases.

## What was wrong

Your cases travel between your devices through **your own Google Drive**. Three rules in the app caused what you saw:

| Rule before | What it did to you |
|---|---|
| An open app looked at Drive when it started, then only about every 30 minutes | A tablet left open could be half an hour behind |
| A case open on the screen was never replaced | Even after the tablet found the newer copy, it kept the old one until you closed the case |
| The only notice was one line in Settings | Nothing in the case told you a newer version was waiting |
| A device that could not send a case because of an unreadable picture also stopped its quick looks | A sending problem delayed receiving (your tablet had that picture problem in round 9) |

## What happens now

| | Now |
|---|---|
| **The other devices hear at once** | When a device finishes saving to Drive it tells our server only "my Drive changed". Your other open devices hear it within about 20 seconds and fetch from Drive |
| **An open case catches up by itself** | When it is safe: this device has nothing of its own waiting for that case, you are not typing, no pop-up is open, and you have not touched the screen for a second or two. It stays on the same page and place, and says **"Updated from your other device"** |
| **It tells you** | If it cannot update by itself, a bar inside the case says **"A newer version of this case is on your other device · Update now"**. The cloud icon says "Update waiting" |
| **Both devices changed the same case** | It never overwrites silently. The bar says so; **Update now** takes the other device's version and keeps what you changed here as an older version of the case. **Later** hides the bar for now |
| **Opening a case** | Opening a case looks at Drive right then, so a case that is behind catches up within seconds |
| **A picture problem on one device** | It no longer delays receiving cases from your other devices |

## What our server learns (privacy)

Only one thing: **the time** at which one of your devices changed your Drive. No patient, no case, no count, no name. The cases still travel
only through your Google Drive.

## Good to know

- A device hears the signal only while the app is **open and on the screen**. A phone in your pocket catches up when you bring the app
  back to the front.
- After an open case is updated from another device, **Undo** starts fresh for that case (an old Undo would bring the old version back).
- The setting "Keep my devices in step: Faster" is still there, but is rarely needed now.
- If the internet is off, nothing is lost: the half-hour look and the look when you open a case are still there.

## Test (two devices, the same account, Google Drive connected on both)

1. Open the same case on the **PC** and on the **tablet**. Leave the tablet on the Track page, hands off.
2. On the PC, add a step (or move one). Wait about half a minute.
3. Look at the tablet: the step appears by itself, with "Updated from your other device".
4. Now keep the tablet busy: tap into a text box on the tablet and leave the keyboard open. Change the case on the PC again. Close the
   keyboard on the tablet: after a moment the bar appears, or the case updates by itself.
5. Both at once: change the case on the tablet and, within a few seconds, on the PC too. One of them shows the bar that says the case
   was also changed on your other device. Tap **Update now**.
6. On the tablet: Settings → Data & privacy → the Google Drive card. If it says anything about pictures that cannot be read, or cases
   waiting, send me a screenshot.

## How I checked

- **The signal, with two real browsers on my local copy** signed in to the same account: one sent "my Drive changed" three times in a
  burst (it went out as one message); the other heard it after 10.8 seconds and asked for a look at Drive; the sender did not react to
  its own message.
- **An open case reloading in place** in a real browser, PC and tablet size: the new step appeared, the page and the scroll position
  stayed, Undo was cleared, and nothing was marked as changed on this device.
- **The bar**, both wordings, at PC, tablet and phone size, English and Arabic: it does not cover the top bar or the bottom bar and the
  page does not scroll sideways. Pictures: `docs/round-17-preview/`.
- **Tests**: the rules for an open case (safe, busy, changed on both devices, "Update now"), the signal, and the picture-problem case run
  against a stand-in for Google Drive. All suites passed (see my message for the numbers).

## Not checked (yours)

- **The real Google Drive leg on real devices.** My local copy cannot sign in to your Google, so the full chain "PC saves → Drive → signal
  → tablet fetches → case updates" was proven only in pieces. Your test above is the real proof.
- The feel on a real tablet: whether the case ever updates while you are in the middle of something. Tell me if it does.
- The new words, especially the Arabic.

## Added the same day: far fewer uploads of your templates-and-suggestions file

- **What was wrong:** Cloudflare kept warning that the daily limit of storage writes (1,000 on the free plan) was nearly used. I measured
  it: you alone used about 900 a day. The cause was in our app: every time you used a suggestion, the whole templates-and-suggestions
  file was sent to our server about a minute later, and each of your other devices then sent its own copy back.
- **Now:** the file is sent only when there is something **new** (a new word the app learned, a template or tooth-chart option you
  changed, a new photo-sorting correction). Plain "used again" counts travel at most once every half hour per device, or together with
  the next real change. In a simulated hour of work on two devices the uploads went from 23 to 4.
- **What you may notice:** nothing, except that the "most used first" order of suggestions on your OTHER devices catches up within half
  an hour instead of a minute. No word, template or case is affected, and nothing is lost if the app closes: the counts stay on the
  device until they go.
- **What I will do next:** read the real Cloudflare numbers again in two or three days. If they are still high, the next step is to keep
  that file in the database instead (no limit problem); if they are low, nothing more is needed.
- **Still yours:** the Cloudflare paid plan (5 USD a month) before launch, as you decided.
- Also: the Arabic hint under the steps now says "اتركها" instead of "أفلتها" (your choice).

## Added the same day: "Access blocked, Error 400" when connecting Google Drive from another PC

- **What was wrong:** the site also opens at **www.casecapture.pro**. To a browser and to Google that is a different address: Google only
  accepts the Drive sign-in for casecapture.pro without "www", so from the www address it answered "Access blocked … Error 400:
  redirect_uri_mismatch". The www address also kept its own separate login and its own cases on the device.
- **Now:** opening any page at www.casecapture.pro goes straight to the same page at casecapture.pro. There is one address only.
- **Test:** on that PC type www.casecapture.pro → the address bar changes to casecapture.pro → log in → Settings → Data & privacy →
  Connect Google Drive.

## Added the same day: "Shared with me" stuck on grey cards, and the real cause of the Cloudflare alerts

- **"Shared with me" stuck on grey cards (tablet and phone).** The list asked the server, and every time the app nudged it meanwhile (the
  20-second live check, the team engine, a key arriving) it threw the running answer away and started again on top of it. A PC was fast
  enough to finish between two nudges; a tablet or phone was not. **Now:** the cards this device showed last time appear at once, one
  look runs at a time, and a look that finished is always shown.
- **The real cause of the Cloudflare alerts (a server bug).** Saving the templates-and-suggestions file FAILED on the real database every
  time a device named the copy it had merged (which is every save after the first): the database refused the way the check was written
  ("pattern too complex"). Each failed save had already written the file and then deleted it again, and the app tried again every minute
  on every device. That loop, not normal use, was most of the 900 writes a day. It also means your templates and suggestions were NOT
  reaching your other devices after the first save. **Now:** the check is written the way the real database accepts.
  My earlier explanation ("the file is re-sent every minute of work") was only part of the truth: the fix from this afternoon (send only
  what is new) is still right, but this server bug was the bigger cause.
- **Test:** phone → Cases → Shared with me: the cards appear at once. Then change a template on the PC and look for it on the tablet
  after about a minute.

## Added the same day: names the app wrote follow the language

- **What was wrong:** a case made while the app was in Arabic kept its step names, plan lines and tooth-chart findings in Arabic after
  you switched to English, because the app saved them as plain words in the language of that moment.
- **Now:** names the app itself wrote are shown in the language in use: in Diagnose, Plan and Track, on the team page (each dentist in
  their own language), in exported files (the language of the file) and on the patient page (each side in its own language). Tooth numbers
  stay numbers; words like "full mouth" switch too.
- **What does not change:** the saved case (opening it in another language does not mark it changed), words you typed, and a name you
  edited by hand. Ready-made suggestion chips you picked (for example "Bond upper") stay as picked: the app holds them in one language.
- **Test:** open the Arabic case from your screenshot with the app in English: the steps should read in English. Switch back: Arabic.
  Then export it in English and look at the steps slide.

## Added on 11 October: a tick is done or not done

- **Before:** one tap on a step's tick in Track marked it done, a second tap marked it "skipped", a third put it back.
- **Now (your rule):** one tap marks the step **done**, a second tap **takes the tick off**. There is no "skipped" in between: a step that
  will not be done is removed from its "…" menu. The same on the team page for a colleague's tick.
- A step that an older version left as skipped is still shown as skipped; one tap puts it back to not done.
- **Test:** Track → tap a step (done, with today's date) → tap it again (not done).

## Added on 11 October: a removed case stays removed, on every device

- **What was wrong:** you removed a case (to the trash, then for good) while two other devices had it open. It came back on the first
  device, vanished on one, stayed on another, then came back on all. The app decided by "which copy was saved last", every save counted
  as a change (also the app's own background saves, and an open copy on another device), and each device used its own clock. So an open
  copy elsewhere looked "later" than your removal and won.
- **Now (your rule: every device mirrors what you did, no questions):**
  - Remove from Home → the case is in the trash on every device. Restore from the trash → it is back on every device.
  - Delete from the trash → it is gone on every device, and nothing brings it back: not an open copy, not the app's own saves, not a clock
    that runs ahead.
  - A device that has the case open closes it and says "This case was removed on your other device" (or "…moved to the trash…").
  - The only way a case deleted for good returns is if you import a backup file that contains it. That is your own deliberate act.
- **Good to know:** other open devices follow within about 20 to 40 seconds; a closed device follows when you next open the app.
  When a case is deleted for good, its written record is removed from your Google Drive backup too (photos and exported files in the
  patient's folder stay, unless you chose to bin the folder).
- **One honest risk:** if an old device that has been off for a long time still remembers a deletion for a case that came back under the
  OLD rule and that you kept using, that device will now remove it everywhere when it comes online. I think this is unlikely for you;
  tell me if you have such a case and I will check it before you switch that device on.
- **Test (three devices):** open one made-up case on the PC, tablet and phone. On the PC remove it from Home: within half a minute the
  tablet and phone close it and show it in their trash. Restore it on the phone: it returns on all three. Then delete it from the trash
  on the PC: it disappears from all three and does not come back.

## Added on 11 October: the page says why a case closed

- A case that closes because it was removed on another device no longer says "case not found". It says "This case was removed on your
  other device" (deleted for good) or "This case was moved to the trash on your other device" (with how to bring it back).
- Still open (for Monday, with real-time sync): removals reach the other devices late, because they travel through Google Drive.

## Added on 11 October: every link carries casecapture.pro

- **What was wrong:** every link the app wrote used the address you happened to be on. A file exported while you were on
  casecapture.pages.dev said "Made with CaseCapture · casecapture.pages.dev/register". The same for share links, patient pages, team
  invites, the invite-a-colleague link and the Specialist invite.
- **Now:** all of them carry **casecapture.pro**, whichever address you are on. (Google Drive sign-in is the one exception: it must use
  the address in the browser.)
- The web page opened inside the app ("View") blocked taps on its links; the "Create your free account" line opens a new tab now.
- **Good to know:** files and pages made before today keep the old address inside them (it still works). A patient page gets the new
  address the next time you tap Update. When you are signed in, a tap on "Create your free account" takes you to your own Home: that is
  the right behaviour for someone who already has an account. Test it in a private window to see what a new dentist sees.
- **Test:** export a web page → open it → the line at the bottom shows casecapture.pro and opens the sign-up page in a private window.
  Make a share link and a patient page: both addresses start with casecapture.pro.

## Added on 11 October: an organised WhatsApp message for the patient

- "Send on WhatsApp" and "Tell the patient" now write a message in short blocks: greeting (with the first name only when the page
  shows it), who prepared the page (or the good news that just came), **On your page:** a bullet list of what the page really holds
  (what we found, the map of the teeth, the plan, progress "3 of 7 steps done", photos, next visit, the questions button),
  **Open your page:** the link on its own line, then a closing line that the page is private.
- A bullet shows only when the page has that part. Progress and the next visit are quoted only when the sent page is up to date.
- Never a tooth number, never a promise of a result. English and Arabic: please review the Arabic wording.
- **Test:** Patient page → Send on WhatsApp, and tick a tooth as finished → Tell the patient. Read the message in WhatsApp before sending.

## Added on 12 October: each problem waits for its own treatment

- **What was wrong (your example):** calculus on the full mouth and stains on 11, 21. After you chose Scaling for the calculus, the
  stains also showed "Scaling", lost "Choose a treatment", and the page said "2 of 2 problems have a treatment". The app only asked
  "is there any treatment on these teeth?".
- **Now (your rule):** a treatment answers the problem you chose it for. The stains stay "Not planned yet" with "Choose a treatment".
  Because Scaling already sits on 11 and 21, the row also offers one tap: **"Scaling also treats this"**. You decide, never the app.
- A treatment you tap straight onto a tooth on the chart still counts for a problem of that tooth when it is one of its usual
  treatments (root canal for deep caries, scaling for calculus).
- **Good to know:** in a case planned before today, a problem whose treatment is not one of its usual ones (a crown for a deep caries)
  now reads "Not planned yet" with the one-tap offer. One tap puts it right.
- **Test:** Diagnose → Full mouth → Calculus; then 11 + 21 → Surface stain. Plan → Choose a treatment on the calculus → Scaling.
  The stain row must still say "Not planned yet" and "1 of 2". Tap "Scaling also treats this" (or choose Whitening): "2 of 2".

## Added on 12 October: one patient, one link, for good

- **What was wrong:** the same case showed two different patient links on the phone and on the tablet, so an update from the tablet
  never reached the patient. And "Stop this page" followed by a new page gave a new link every time.
- **Why:** the link was kept only inside the case on each device. A device that had not received the link yet made a second page.
- **Now:**
  - Our server remembers which page belongs to which case (by the case's anonymous code) and keeps a LOCKED copy of the page's key
    that only your account can open. We still cannot read the page.
  - A second device asks "does this case have a page?" and shows the SAME link. It never makes a second one.
  - "Stop this page" is now **Switch the page off**. Switch it on again and the link is the same. A page past its 90 days also comes
    back under the same link.
  - **Change the link** (small button, with a warning) makes a new link only when you really want one, for a link that reached the
    wrong person.
  - **Use a link I already sent**: paste a link from your WhatsApp chat and the case takes it back.
  - When two links already exist for one case, the one your patient opened stays and the other is switched off.
- **For Ahmed's page:** open Patient page on the phone or the tablet and tap Update. If the device still shows the new link
  (8zsv9…), tap "Use a link I already sent" and paste the old link (-2KAg4…) from your chat with him.
- **Good to know:** a device that was signed in long ago may ask for your password once to bring a link from another device.
- **Test:** make a page on the phone → open Patient page for the same case on the tablet: the same link, no second page. Switch the
  page off: the link stops opening. Switch it on: the same link opens again.

## Added on 12 October: photos in the web page and the share link open under the finger

- **What was wrong:** opening a picture in the exported web page (and the same page behind a share link) started with the pen, so a
  finger drew instead of moving; there was no way to the next photo; on a phone the toolbar took three rows.
- **Now, in both (they are the same page):** a picture opens with the **finger** tool: swipe left or right for the next or previous
  photo, swipe up to close, pinch to zoom, one finger moves a zoomed picture, double-tap zooms in and out. The pen, highlighter and
  laser are one tap away; the colours, Undo and Clear show only while drawing, so the toolbar is one row on a phone.
- On a computer the arrow keys turn to the next photo, a mouse drag works like a swipe, and the wheel zooms.
- **Checked by me** on a phone-sized touch browser (Pixel size), as a file and inside the share frame, English and Arabic: the picture
  stays fully on screen, under neither the toolbar nor the hint; every gesture above did what it should.
- **Test on your phone:** export the web page, open it, tap a photo → swipe to the next, swipe up to close, pinch; then open a share
  link of the same case and repeat.

## Added on 12 October: a blank page fixes itself

- **What was wrong:** after today's updates, casecapture.pro opened as a blank page on one of your devices while casecapture.pages.dev
  worked. The browser's offline copy of the app was serving an old page whose files were gone.
- **Now:** a small guard runs before the app. If a file of ours fails to load, or nothing is drawn after 12 seconds, it drops the cached
  copy (never your cases or settings) and loads the page again by itself. A second failure in a row shows a plain message with
  "try again" instead of a blank screen.
- **By hand, on any device:** open **casecapture.pro/reset**. It drops the cached copy and opens the app. Cases stay.
- **Test:** nothing to do unless a page is blank; then open casecapture.pro/reset.

## Waiting for you

- Rounds 2 to 17 are on the test site waiting for your test. Say "merge" when you are happy.
