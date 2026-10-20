# Dates and time zones: the full audit (2026-10-20)

Rule you set: every date and time the app shows, sends, stores as a "day" or uses for a limit must be **true in the dentist's own country**, with that country's summer time, automatically.

## The two things you saw

| What you saw | Why | What we did |
|---|---|---|
| "Updated Oct 20, 12:35 AM, works until January 17, 2027" (should be 18 January) | The page lives 90 days. We counted 90 x 24 hours. Egypt put the clocks back on 29 October, so 90 x 24 hours ends at 11:35 PM on 17 January. | The end the dentist reads is now 90 **calendar** days later at the **same clock time** in the dentist's own time zone (18 January, 12:35 AM). The server keeps the page alive one extra day, so it can never stop before the date the dentist was shown. |
| "Updated Jan 1, 1970" on a link | A time of 0 (no time) was printed as a date. | Every place that prints a time now checks it is a real time first (after 2015, a real number). If not, the line is hidden (or shows a dash in tables). A test renders the main screens with 0, 1, NaN, missing and broken times and fails if "1970", "Invalid Date" or "NaN" ever appears. |

## How dates work now (the short version)

- There is **one small date module** (`packages/shared/src/dates.ts`). It knows every country's time zone and summer time through the phone's / server's own zone data (no library). It can add "N calendar days", find the start of a day, count days between two dates, read a date box, and tell if a time is real.
- A **day is never 24 hours**. When clocks change, a day is 23 or 25 hours. Anything a person reads as a date ("works until", "renews on", "ends") is worked out on the calendar, at the same clock time.
- Two kinds of value are never mixed: a **moment** (shown in the reader's zone) and a **date only** (next visit, date of birth, "start on 5 Nov"): a date only is printed exactly as picked and can never move to another day.
- The **phone** shows everything in its own zone (that is the dentist's country). The **account remembers the zone** (the app tells it when it opens, only when it changed; a place name such as `Asia/Riyadh`, never patient data). The server uses it for the dates it writes (e-mails, the WhatsApp list, the shared-case end). Unknown zone = Africa/Cairo, with its real summer time (never a fixed +2).
- **You (the owner) read the console on Egypt's calendar**: months, weeks and "today" in Finance, Overview, Marketing and Insights follow Cairo, summer time included.
- Where the server enforces a limit that a person reads as a date (patient page, share link, shared case), the server's own rule has **one day of room**, so the limit is never earlier than the date shown.
- No database change was needed (so migration 0050 was **not** used; 0048 and 0049 are untouched). The zone is one private row in the existing account-settings table, outside the list of synced settings.

## Every place checked

"Wrong" = the owner or a dentist could read a date that is not true. "Right" = already correct, kept (tests added where useful).

### What dentists read

| Place | Verdict | What was done |
|---|---|---|
| Patient page: "works until" | Wrong (90 x 24 h) | Calendar days in the device zone; server alive 91 days; stored bytes live 92 days |
| Share link: "stops" | Wrong (7 x 24 h) | Same rule (server 8 days, bytes 10 days) |
| Shared team case: "ends" (180 days) | Wrong | Calendar days in the viewer's zone; server +1 day |
| Team invite (14 days) | Wrong | Stored end is 14 calendar days later, Cairo clock |
| Paid plan end date (30 / 365 days, upgrades with extra days) | Wrong by an hour across a clock change, so the date could be a day early | `endAfterDays`: calendar days on Egypt's calendar |
| Plan "renews on" / monthly allowance window | Same problem (UTC months) | Month anniversaries on Egypt's calendar, same clock time |
| Owner "give N days" and "extend N days" (console) | Wrong | Calendar days |
| Free re-export window (30 days) | Wrong; app and server could disagree by an hour | Both use the same calendar rule |
| "N days left" on a plan | Showed one day too many after a clock change | Counted on the wall clock |
| Plan e-mails ("runs until 2026-11-19") | Wrong: printed the UTC date | The dentist's own day (their stored zone) |
| WhatsApp list message "your plan ends" | Wrong: UTC date | The dentist's own day |
| Portfolio: "you can change the address again on" (30 days) | Wrong (24 h) | Calendar days |
| Portfolio case month ("Nov 2026") | Wrong: UTC month | The dentist's month |
| Next visit (date box, patient page) | Right | Printed with a zone-free helper, so it can never shift |
| Step "done" date (date box) | Right (local noon) | Empty box instead of 1970 for a missing time; tests in UTC-5, UTC+3, Auckland |
| Age from date of birth / from X-ray text | Wrong on birthdays between midnight and 3 AM (UTC "today") | Dentist's own today; pure calendar arithmetic |
| Exports PPTX / PDF / HTML / video dates | Right (device zone) but could print "1 Jan" for a missing time | Zone written explicitly; missing time prints nothing; "year shown only if the story spans years" uses the local year |
| Recovery-codes file ("Created") | UTC date | Dentist's own day |
| Drive "(older copy 2026-10-20 03-35)" file names | UTC clock | Dentist's own clock |
| Step done dates, comments, activity, chat, balance, quota "renews", sync details, share/patient link cards | Could print 1970 for 0 / NaN | All guarded |
| Sample case dates ("three weeks ago") | 24-hour maths | Calendar days |

### What you read in the console

| Place | Verdict | What was done |
|---|---|---|
| Finance: month of a payment, new payers, active dentists, expenses "today" | UTC months: a payment at 00:30 on 1 November in Cairo counted in October | Egypt's calendar (SQL adds the real offset, including summer time, tested against JavaScript across both 2026 clock changes) |
| Overview: this / last month, 30-day chart, today | UTC | Egypt's calendar |
| Insights: revenue months, signup weeks (Monday start) | UTC | Egypt's calendar |
| Marketing: months, weeks, "beta starts on", "day N of 90" | UTC | Egypt's calendar |
| Price change: start date, "proposed on", notice text | Start at midnight UTC; "proposed on" showed the UTC day | Starts at 00:00 Egypt time; dates on your own calendar |
| Daily limits on the AI reader and on automatic approvals ("today") | UTC day | Egypt's day |
| Monthly caps (invite rewards, gift campaigns) | UTC month | Egypt's month |
| Weekly e-mail (Sunday 08:00 Cairo), busiest hours | Right | Its "from - to" dates now use calendar days |
| Payment screenshot times | Right (Cairo, with summer time) | Unchanged |
| Support hours | Right (own zone setting) | Unchanged |
| Console tables: moments that are 0 / missing | Could print 1970 | Dash |

### Reward weeks (changed, following your rule "control it automatically for each country")

| What | Before | Now |
|---|---|---|
| Reward week (weekly goal, streak) | A fixed UTC+2 start: in Egypt's summer a week began at 01:00 on Saturday | A week starts on **Saturday 00:00 on the real local clock**, summer time included. The server counts a dentist's cases in **that dentist's own zone**, and the app shows the same week. A week is 167 or 169 hours around a clock change. |
| Stored week numbers and ledger labels (`streak:2026-10-03`) | | **Unchanged**: the week number counts Saturdays on the calendar, so every old gift and streak keeps its meaning (tests across both 2026 clock changes, in Cairo, Riyadh, New York and Auckland). |

### Added by the newer work merged from preview/next (also fixed)

| Place | Verdict | What was done |
|---|---|---|
| "One more link" extra: "ends 18 Nov" (30 days) | 30 x 24 h | 30 calendar days, Cairo clock |
| Link insights: the 14-day line ("people who first opened it on each day") | Rolling 24-hour blocks | Real calendar days in the dentist's zone (two visits an hour either side of local midnight are two days) |
| Link/extra dates in the share lists | Could print 1970 | Guarded |
| Patient reminders: "late" note after N weeks | 7 x 24 h | Calendar weeks; a bad time makes nothing due |
| Patient reminders: "months of treatment" on the finished card | 30.4-day months | Calendar months |
| Photo visit albums: day names | Could print 1970 | Guarded; the year is the local one |
| Next visit shown to the dentist ("Tuesday 17 November") | Right | Printed with the zone-free helper |
| Calendar file (.ics) of a visit | Right (clinic wall-clock times, no zone, on purpose) | Unchanged |
| Photo date from the camera (EXIF) | Right (read as the clock of this device) | Unchanged |
| Patients' answers per day limit | UTC day | Kept: an unseen anti-abuse cap |

### Left as it was, on purpose (needs your word to change)

| What | Why it stays |
|---|---|
| **Usage & hosting** days and the **Issues** days | They are the hosting company's own day (UTC), so they match its bills and free limits. The Usage page now says so in one line (English and Arabic). |
| Abuse limits not shown to anyone (10 links in 24 h, e-mails per day, requests per minute) | Rolling hours or UTC days, never read as a date |
| Stored "day" keys of anonymous counters | Same as Usage |

## Tests

Shared module: Cairo (24 April and 29 October 2026), Riyadh, London, New York, Auckland, Kolkata, Honolulu, Lord Howe; the exact October bug; the server end is never before the shown end for hundreds of moments in every zone; date boxes in UTC-5, UTC+3 and more; no throw and no 1970 for bad input. Server: zone route, e-mail days, owner months and weeks against JavaScript, patient page alive until the shown date. App: the bug screen, the "no 1970" render test, date boxes (run with `TZ=America/New_York`, `TZ=Asia/Riyadh`, `TZ=Pacific/Auckland`).
