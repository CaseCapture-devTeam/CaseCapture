# Patient engine: free for 3 cases, then Pro (branch `feat/patient-engine-plan`)

What you decided on 21 October, as built.

## The rule, in plain words

- **Always free, for everyone, on every case:** patients rate each visit privately with stars; you see the average, the last 3 months and the early warnings ("1 needs a look").
- **The patient engine** is: reminders to late patients, check-ins after surgery, patient phone notifications, the Google / Facebook review buttons, the full Patient feedback details, and the rating on your public portfolio.
- **Without Pro** (free trial, wallet, Basic) the engine works on **3 cases (patient pages) in total**. A case counts from the first time its page uses the engine and keeps counting. From the 4th case on, those extras are Pro only: the page is built without the phone-notification card, the check-in card and the review buttons, and the screens show a calm lock.
- **Pro:** no limit. When Pro ends, the first 3 cases are free again (a Pro dentist's pages are not marked).
- **You can change the number** in the Owner Console: Settings, Rules, "Free cases for the patient engine (without Pro)". Default 3. 0 means Pro only.
- Server checks (so nobody can get round it from a phone): sending news to a patient's phone, the page details, the review numbers and the portfolio rating all answer **402 `patient_engine_locked`** beyond the free cases. One small table column does the counting (`patient_pages.engine_at`, migration 0055), so every device of the account agrees.

## What you see

- **Home:** the tall "Patient ratings" card is gone. One slim row: stars, the average, how many ratings, a tiny 6-month line, a warm chip "1 needs a look" (or "All well"), and "Free: 2 of 3 cases" (or the Pro mark). The whole row opens Patient feedback.
- **Menu:** "Patient feedback" sits right under Cases (side menu on a computer or tablet, the Menu on a phone). It is not there while the patient page is switched off in the Console.
- **Patient feedback page:** three chips at the top (Patient reminders, Review links, Portfolio rating), each saying how it stands (On / Off, Set / Not set, Needs 5 ratings / Pro / Opens at 10 cases); "Your portfolio rating badge: 2 of 5 patients have rated you"; a "Needs a look" list with the one-tap WhatsApp reply (this used to be on Home); the details cover your free cases, or every case with Pro.
- **Locked card (Settings, Patient reminders; Patient feedback; the case's patient-page window):** "Your 3 free cases are used", what Pro would do for your own patients ("2 patients have been silent for 5+ weeks: Pro would remind them for you", "1 patient finished this month: Pro would invite them to review you"), "Patients can always rate their visits", and **Upgrade to Pro** (opens Plans).
- **Portfolio rating badge:** it counts patients (not taps) and needs 5. Free cases hold 3 patients, so a free dentist sees a clear note and Upgrade instead of a bar that can never fill (if you raise the free number to 5 or more, the bar works for free dentists too).
- **The bell and the phone notice "A patient needs your attention"** now open Patient feedback.

## Test it (about 10 minutes)

1. Sign in as a dentist without Pro. Settings, Patient reminders: you see "Free: 0 of 3 cases" and the review link boxes are open. Type your Google review link.
2. Finish a case (tick its only step), make its patient page. Open the page on a phone: you see "Share your experience" with the Google button, and the "Notify me" card. Do the same for two more cases.
3. Make a 4th case and open its patient-page window before creating the page: a card says "Your 3 free cases are used" with Upgrade. Create the page: on the phone it has no review button and no notify card, but a patient can still rate a visit with stars.
4. Home: the slim row shows "Free: 3 of 3 cases". Tap it: you land on Patient feedback; the lock card shows your own silent / finished numbers.
5. Console, Settings, Rules: set the number to 4. In the 4th case's window it says "Free cases left: 1 of 4"; press Update and the phone page now has the buttons. Set it back to 3.
6. Make the dentist Pro (Console, Users, give a plan): the meter turns into the Pro mark, the locks disappear, the 5th case's page gets the engine after Update.
7. Arabic and phone: the same screens, right to left, nothing running off the screen.

## Known limits (honest)

- If two devices make the 3rd and the 4th page at the very same moment, the loser's page keeps the engine's cards until its next automatic update (the server still refuses its phone notifications). It corrects itself.
- The portfolio badge needs 5 patients; with the default 3 free cases a free dentist cannot reach it (shown plainly). Pro has no limit.
