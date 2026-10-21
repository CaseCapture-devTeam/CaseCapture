# Layout sweep, 21 October 2026: no squeezed text, no stretched chips

## The bug (the owner's screenshot)

In the case's patient-page window, "What this patient told you", the answer card was squeezed: the name wrapped one word per line ("Basmallah / A." / "Rated / the / last / visit"), the red rating chip ("3 of 5 · private note: hi") was crushed into a vertical strip and the buttons sat on the same row.

Cause: the row switched to a side-by-side layout by the width of the **screen** (`sm:flex-row`, 640 px), but the window is only about 440 px wide on a desktop. The same mistake can hide in any row of text + chips + buttons inside a narrow box (a dialog, a card in a two-column grid, a side panel).

## The fix

- `PatientAnswers.tsx` (the row `AnswerRow`, used in the Cases list, the case window and the Patient feedback "Needs a look" list): the row is a **container** (`@container`) and answers to the width of its own box. Name + kind on one line that wraps sensibly, the chip on its own line (`max-w-full`, `min-w-0`, never a strip), the actions in a wrapping footer. Same component everywhere, nothing duplicated. (commit `fix(patient): the answer row no longer squeezes in a narrow dialog`)
- The patient-reminders table (`PatientRemindersTab.tsx`, found by the check at 1024 px in Arabic: the "every N weeks" steppers stuck out of their column): the table is a container and its columns appear from 672 px of **its own** width, otherwise each row stacks.

## The check (it stays in the test suite)

`apps/web/e2e/beta/support/squeeze.ts` runs inside the real page (real sizes, any language, either direction) and says what is wrong:

1. **Text sliver:** a visible text element narrower than about 6 letters that holds more than 8 characters.
2. **Word per line:** a text block that wraps to more than 3 lines for fewer than 3 words (or about one word per line in a narrow box): the "Rated / the / last / visit" look.
3. **Chip strip:** a pill or badge taller than 3 times its font size and thin (or a tower of 5 or more lines).
4. **Sticks out:** an element that sticks out sideways past the screen or past the box that clips it (a dialog, a card). Boxes meant to scroll sideways are left alone.

A **probe test** (`J21 probe`) feeds it the squeezed row of the screenshot and a calm one: the check says yes to the first (all four rules) and nothing to the second, so a green result means something.

`j21.layout-squeeze.spec.ts` (real server + database + built app, a Pro dentist with a case, a patient page and real locked answers: a 3-star rating with the private note "hi", then "Please call me") looks at:

- **Screens:** Home, Cases (with "Patients' answers"), Settings (account, profile, defaults, learning, Patient reminders, data, Sync details), Plans, Patient feedback, Public portfolio, How it works, My templates, shared with me, the case editor (photos, patient, diagnose, plan, track, notes page, export).
- **Dialogs and panels:** the case's patient-page window, new case, share link, share with colleagues, report a problem, recharge, subscribe / renew, the notification bell.
- **The owner's console:** Overview, Users, Requests, Subscriptions, Plans, Support, Content, Settings, Team, Audit log, Portfolios, Usage, Insights, Messaging, Finance, Marketing, Issues.
- **Widths:** 320, 360, 390, **440** (the width of a window on a desktop), 768, 1024, 1280.
- **Languages and looks:** English and Arabic (right to left), light at every width, dark at a phone (360) and a desktop (1280) width.

Result of the last full run: **531 looks at the dentist's app (210 + 60 + 203 + 58) and 238 at the console (17 pages x 7 widths x 2 languages), no violation.** Two screens could not be opened in that run (the share-link window at 768 px in English timed out once while the machine was busy, and "subscribe / renew" in Arabic did not find its button because the check looked for a different Arabic word); both were fixed in the check and looked at again (28 more looks, all widths, English and Arabic): no violation.

`J20` (the patient engine journey) also runs the check on what it adds: the Home row, Patient feedback with its chips and lock cards, Settings -> Patient reminders, the portfolio screen and the case window with its lock card, at 320, 390, 440, 768 and 1024 px in English and Arabic: no violation.

## The sweep: what the check found and what was fixed

Found by the check while it was written (every one was a real problem on a real screen), fixed at the root with container queries or by letting a text column keep room:

| Where | Problem | Fix |
| --- | --- | --- |
| Answer row (Cases, case window, Patient feedback) | the screenshot bug | row answers to its own width (above) |
| Owner console: Plans tabs, hosting cards, journey steps, source list, Marketing tiles | text shrank into slivers beside the side menu at tablet width | cards and rows follow the width of their own box (`28fab78b`) |
| Owner console: wide table scroller | its hidden caption made the page scroll sideways | the caption is screen-reader only inside the scroller |
| Export style cards (case editor) | six cards in a fixed 2-column grid stretched into 8-line towers at 440 px | `repeat(auto-fill, minmax(7.5rem, 1fr))` |
| Ceph banner, Device check "Protect" button, How it works, Settings section pills | long words forced narrow columns or tall buttons | long buttons wrap, text columns get a basis width, the pills hold their hidden text (`8b9e0294`) |
| Settings -> Patient reminders table | the steppers stuck out of their column at 1024 px (Arabic) | the table is a container: columns from 672 px of its own width |

Everything else the check looked at was already calm; nothing was rewritten for its own sake.

## Not covered (honest)

- WebKit and Firefox (the check runs on Chromium; the layout rules are plain CSS and container queries, which all three engines support).
- Screens that need a special state to appear (a team case with colleagues online, the public share page, the patient's own page) are covered by their own specs (`links-fit`, `export-share.phone`, J16 Arabic), not by this check.
- The first sign-in and sign-up pages (no dentist data in them to squeeze).

## Run it

```
cd apps/web
npx playwright test -c playwright.beta.config.ts --project=chromium j21        # everything (about 25 minutes)
J21_WIDTHS=440 J21_LANGS=ar J21_SCREENS=dialog-patient-page npx playwright test -c playwright.beta.config.ts --project=chromium j21 -g "light"   # one thing
```

Set `BETA_WEB_PORT`, `BETA_API_PORT`, `BETA_STATE_DIR` and `BETA_OUT_DIR` to run a second copy of the stack next to another one. Pictures of the answer window before and after: `docs/round-39-preview/squeeze-answer-dialog-before-en.png` and `-after-en.png`.
