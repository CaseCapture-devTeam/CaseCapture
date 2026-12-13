# Round 23 checklist

(Each builder of this round adds its own heading below.)

## Share page: the How it works button moves

On the **test site** (casecapture.pro) once published; nothing is on `main`. No database change. Pictures to look at first: `docs/round-23-preview/share-how-motion-*.png`
and `share-end-card-how-phone.png` (made-up case only).

### Your test (about 3 minutes, on your phone and on a computer)

1. **Open any share link** (`/s/...`) as a visitor. In the top bar, the small picture in the "How it works" button now plays by itself: a little photo frame draws
   its outline, three short plan lines write themselves beside it, a tick lands, it rests for a moment and starts again (about 3.6 seconds a round, calm).
2. **Only the sign-up button glows.** "How it works" does not glow or pulse: it only moves inside. Check the two do not fight for attention.
3. **Nothing around it moves.** The button keeps the same width and height (44 px) the whole time; the sign-up button next to it does not shift.
4. **Hover or tap it**: the picture keeps playing (it does not stop). Press Tab on a computer: the usual focus ring shows around the button.
5. **Arabic.** Switch the page to Arabic: the frame is on the right and the lines write from the right; the tick keeps its normal shape and sits on the left.
6. **Closing card.** Scroll to the end of the case: the card there has the same moving picture in its "How it works" link, in English and in Arabic.
7. **Less motion.** In your phone or computer's accessibility settings turn on "Reduce motion" (or "Remove animations"), reload the link: the picture stands still and
   is complete (frame, three lines and the tick all drawn), never empty and never flickering.

### Things to know

- The words and the link ("How it works" / "كيف يعمل", opening in a new tab) are unchanged. The picture is hidden from screen readers; the button is read as before.
- The slide-up invitation at the bottom has no "How it works" link and is unchanged.
- The closing card is added when a link is opened, so links shared earlier get the picture too. A web page file saved earlier is a separate file and is not touched.

## How it works: two new scenes

On the **test site** (casecapture.pro) once this branch is published. Nothing is on `main`. No database change. Pictures to look at first:
`docs/round-23-preview/story-recharge-phone.png`, `story-recharge-ar-phone.png`, `story-mirror-phone.png`, `story-mirror-pc.png` (and two dark-theme ones).

The "How it works" story now has **28 scenes** (26 for a dentist whose Team cases switch is off, as before: the two team scenes are still hidden for them). Two scenes
were added at the end of **Part 3 "Your account, your way"** (which now has 9 scenes, about 30 seconds):

- **Scene "Tick it here, see it there at once"** sits right after "Change it once. It is everywhere." It shows two devices: a step is ticked on the left one, a small
  locked dot travels across, the same tick appears on the right one, and a line says "Pictures follow in a few seconds" (the right device still shows an empty picture
  slot with a cloud).
- **Scene "Pay, attach the screenshot, done"** is the last scene of Part 3, after Rewards. It shows the payment app's success screen being photographed, the screenshot
  flying into the recharge card, Send, "Checking your payment..." and then a green "Approved · credits added".

### Your test (about 5 minutes, on your phone and your computer)

1. **See them in the story.** Open **How it works**, choose **Part 3**. Count nine small bars at the bottom. Scene 4 of 9 is the two devices; scene 9 of 9 is the recharge.
   Watch each once. In each, one short headline and two short lines of words; read them and tell me if any word sounds wrong.
2. **The recharge scene tells the real order.** You should see: payment screen, a quick white flash (the screenshot), the picture sliding into the card, Send, the
   "Checking your payment..." line for a moment, then the green "Approved · credits added" card. Nothing to type anywhere.
3. **The devices scene tells the real order.** Tick on the left phone, a small lock travels, the right phone gets the same tick. The word "Locked" sits under the dotted
   arc. The line "Pictures follow in a few seconds" appears last.
4. **Arabic.** Switch the language (the translate button at the top). Both scenes should read right to left with natural words; the drawing itself does not flip, only the words.
5. **Dark theme.** Switch the theme (the sun / moon button): both scenes keep their colours and every word stays readable.
6. **Reduced motion.** In your phone's accessibility settings turn on "Reduce motion" (or "Remove animations"), reload, open the same scenes: nothing travels. The recharge scene
   shows the screenshot already attached and the green "Approved" card; the devices scene shows both ticks, the lock resting on the dotted arc, and the caption.

### What a dentist sees because the story version went from 6 to 7

- A dentist who is **new** (first sign-in, no cases): nothing different; they get Part 1 first, as before.
- A dentist who **already used the app and has at least one case**, and who had watched everything up to version 6: on Home, the quiet pill **"See what's new"**
  appears (once). It plays **only these two scenes** (the devices one, then the recharge one) and ends on "That's what's new" with "See the whole story". Tapping the
  pill, closing it with the small X, or watching all three parts marks it as seen on that device, so it does not come back. Nothing opens by itself and nothing pops up.
- A dentist who was further behind sees the same pill but the playlist also includes the older scenes they have not seen.
- To see the pill yourself on a device: it appears if the story has not been marked seen at version 7 on that device. After you tap it once it is gone.

### Things to know

- The wording of the recharge scene says "Only the payment screenshot is read, never patient photos." That is true to our privacy rule (payment screenshots are the one
  stated exception, patient data never goes to our server); the longer sentence about the AI service stays on the recharge screen itself.
- The mirror scene says the change "travels locked, so we cannot read it" and that pictures follow through Google Drive: same as the paragraph for the Privacy page
  (`docs/privacy-instant-mirror-paragraph.md`).
- The small **Guide** buttons (Photos, Diagnose, Plan, Track) are unchanged and still show the same scenes. I did not add a Guide button to the recharge screen or to
  Settings > Sync details: each would need its own short list of steps in English and Arabic, which is more than a one-line addition.

# Round 23 — checklist for the owner

## Insights: where sign-up taps come from

- On the Insights page, under the shared-links numbers, a new sentence says how many people tapped the sign-up button at the end of the case, how many from the bar that slides up while reading, and that the rest came from the top button. The sentence only appears once at least one of the two places has a tap; the big "Tapped the sign-up button" number still counts all three places together, so its history does not change.
- Taps made before this change are all counted as "top button", because the old shared page could not tell the places apart. Open a shared link in a private window, tap each of the three places (one per fresh visit), wait about ten minutes (or press Refresh on Insights) and check that the sentence matches.

## Small things finished

Plain-language lines for the owner. Nothing here needs a decision from you except the one marked "your call".

- **Owner Console, Audit log in plain words.** Every action the app records for staff now has a sentence in English and Arabic: expenses, the exchange rate, the usage meter filling a month, automatic approval of a payment and its undo, "read the screenshot again", e-mail settings, campaign sends, accepted team invitations, finance export. Before, those showed as a raw code. A test now reads the server and fails if a new action is added without a sentence. To check: open the audit log, and in the "Action" filter pick one of the new ones.
- **Owner Console, Usage tab: "how long the included storage lasts".** Under "Files stored for dentists" there is one new line: "Included storage: Ends in about N months", or "More than 10 years", "Not growing", "Not enough days yet" (it needs 7 days of history). It uses the last 30 days and the 10 GB that comes with the plan. The same growth now also feeds the sentence "the free file store ends in about N months" in "What the numbers say", which never had a growth to work with before. To check: open Usage; today it will say "Not enough days yet" until 7 daily counts exist.
- **A colleague's un-tick no longer comes back.** When a colleague (or you, through the team page) takes a tick off a step, your other device now remembers that it was taken off, the same way it does when you tap it yourself. Before, the other device could bring the tick back. To check: two devices on one account, the colleague un-ticks a step on your case, look at both devices after they sync: the step is un-ticked on both.
- **A removed stage or plan row stays removed.** If you remove a stage you added (or a row of the treatment plan) on one device while the other device is out of date, it no longer comes back on the next sync. Its ticks, step pictures and notes go with it. To check: remove an added stage on the phone, tick something else on the tablet without syncing first, then sync both: the stage is gone on both. (Hiding one of the built-in stages is a different thing and still follows the device that saved last.)
- **Perio chart and the team view read your template's norms.** The periodontal chart now reads the other records of the case through your template's edited norms, like the rest of the editor. A colleague's read-only view is wired the same way, but the shared copy does not carry your template's norms today, so a colleague still sees the standard ones. **Your call:** to make a colleague see your edited norms, the shared copy would have to carry your template's norms (no patient data, but it is new content in the shared copy and republishes the shared copies once). Say "yes" and it becomes its own small piece of work.
- **Words.** The empty Diagnose box now says "Add a point" (English) and «أضف نقطة» (Arabic), because the list holds findings too. No screen text still says "half an hour"; a few internal notes did and now say what the app really does (a visible app looks about every 5 minutes, otherwise every 30).

## Behind the scenes

- Our automatic checks are steadier now (they no longer fail just because the computer was busy); nothing changes for dentists.
