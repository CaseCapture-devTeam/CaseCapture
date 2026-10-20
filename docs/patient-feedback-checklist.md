# Patient feedback overview: your test checklist

Branch `feat/patient-feedback-overview`. Everything below is the owner's idea of 2026-10-20: every patient rating is tracked for the dentist it belongs to, he sees how he is doing, and it can grow his public portfolio.

## What is new, in plain words

1. **A "Patient feedback" page** (open it from Home, the "Patient ratings" card, "See all feedback", or from Settings, Patient reminders). It shows: your average stars, the last 3 months, a line month by month, the words patients wrote.
   - **Free for everyone:** the average, how many ratings, the last 3 months, the month line (3 months), the words.
   - **Pro:** the line for all 6 months, which visits feel worst, the ratings by specialty and by case type, how many patients answer, how fast you handled early warnings, and how many opened a review invitation.
   - A Basic dentist sees a faded preview with "Upgrade to Pro" where the Pro numbers would be.
   - All the numbers are worked out on the dentist's own device; our server still cannot read a single rating.
2. **A bell row** "A patient needs your attention" when a patient leaves a low rating (1 to 3 stars), says they have some pain or asks for a call. It never says who or why. Opening it takes you to Home, where the card lists the patient. A run of low answers makes **one** row until you have read it.
3. **Your rating on your public portfolio** ("Show my patient rating", off until you switch it on, on the portfolio screen). The page then says for example "4.8★ from 37 patients" (only once 5 patients have rated you; it counts patients, not taps).
4. **Patients' own words on your public portfolio.** A patient who writes a few words on their page (now also after a good rating) sees an empty box "The doctor may show my words on their public page, without my name". Only if they tick it can you choose those words. You may shorten them (keep one stretch exactly as written), you cannot rewrite them, and a text that says the patient's name, phone or file number is refused. Only a month and year show, never a day or a name.

## Please test on your phones and your computer

- [ ] Open a patient page on a phone. Rate a visit with 5 stars: a box for a few words appears, with the empty tick. Write something, tick, send. Do it again with another patient and **do not tick**.
- [ ] Rate 2 stars on another patient page: the box for words appears with the same tick.
- [ ] On your own device the bell shows one row "A patient needs your attention" (no name). Tap it: you arrive on Home.
- [ ] Home, "Patient ratings": tap "See all feedback". Check the average, the last 3 months, the line, and the words list with its four filters.
- [ ] A word the patient did **not** allow has no "Show on my portfolio" button at all.
- [ ] Portfolio screen: switch on "Show my patient rating". The preview says what visitors will see. Choose a comment: you see the original words and can shorten them; try to change a word and it is refused.
- [ ] Open your public address in a private window: the rating and the comment show, with no name anywhere.
- [ ] Switch it off: both vanish from the public page at once.
- [ ] A Basic account: the free numbers and the words show, the details are a faded preview with Upgrade.
- [ ] Arabic: the page reads right to left and nothing runs off the screen.

## Things to know

- The server keeps a patient's answers **180 days** and at most the newest 200 across all your patients. The feedback page says so; very old ratings fall off.
- A rating on this device is only counted for patients whose case is on this device (any device you sign in on that holds your account lock shows the same).
- Taking the portfolio page down (unpublish, delete, or staff take-down) also removes the rating and the comments from our server; switching "Show my patient rating" on again starts empty.
- New privacy sentences are ready in `docs/privacy-portfolio-paragraph.md` and `docs/privacy-patient-reminders-paragraph.md` (English and Arabic) for you to paste into the Privacy page.
- Database change: **migration 0053** (the bell row type, the rating on the portfolio page, the chosen comments). Nothing was applied to any remote database.
