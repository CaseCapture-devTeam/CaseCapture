# CaseCapture prices for Egypt (decided 2026-10-15)

The research, the price calculator and the income estimate are now a live tab in the console: **Console, Marketing, Prices**
(it reads the real settings and plans, so it never goes out of date). This page keeps only the decided list and the how-to.

This page is for the owner. Money is in Egyptian pounds (EGP). Nothing here is a promise to a dentist until you have applied it
to the test site and looked at the Plans page.

## The price list

| What | Price | What the dentist gets |
| --- | --- | --- |
| Free start | free | 3 cases to try the app |
| Wallet (credits) | 20 EGP for 1 credit; 1 credit = 1 case | Pay only when you use it. Credits never expire. Recharge from 100 EGP (buttons: 100, 200, 500) |
| Wallet bonus | Recharge 500 EGP, get 50 EGP free | 27 cases instead of 25 (the little change that is left stays in the wallet) |
| Basic | 150 EGP a month (1,500 EGP a year, 2 months free) | 10 cases every month. A year gives 120 cases in one pool |
| Pro | 300 EGP a month (3,000 EGP a year, 2 months free). Shown as "Most popular" | 25 cases every month. A year gives 300 cases in one pool |

Rules that did not change: unused monthly cases start fresh every month, there is no automatic charge (the dentist renews by
sending a payment), patient pages and shared team cases use 1 case once, and the first ones are free. There is no student plan.

## Who saves with what

| How many cases a month | Cheapest choice | Why |
| --- | --- | --- |
| 1 to 7 | Wallet | 7 cases cost 140 EGP, less than Basic's 150 EGP |
| 8 to 17 | Basic | Basic is 15 EGP a case, and extra cases can come from the wallet at 20 EGP |
| About 18 and more (up to 25) | Pro | From about 18 cases, Basic plus wallet cases costs more than Pro's 300 EGP |

What one case costs on each plan:

| | Paid monthly | Paid yearly |
| --- | --- | --- |
| Wallet | 20 EGP | 20 EGP (a 500 EGP recharge: about 18.5 EGP) |
| Basic | 15 EGP | 12.5 EGP |
| Pro | 12 EGP | 10 EGP |

The Plans page shows each dentist a line "You made N cases in the last 30 days. ... saves you X". It is counted on the dentist's
own device and only points at one card with a small label; every plan stays visible.

## How to change a price later

| I want to change | Where | Notes |
| --- | --- | --- |
| The price of a credit, the smallest recharge, the buttons, the 500 EGP bonus | Console, Settings, Credits | Saved at once. A rise is better done through "Decisions" (next line) so dentists get notice |
| The free start (3 cases) | Console, Settings, Trial | Applies to every dentist who is still on the free start |
| A plan's price, cases, yearly price, name, "Most popular" label, or hiding a plan | Console, Plans | People already on a plan keep it until it ends. "Archive" hides a plan from new dentists and can be undone |
| A price rise that dentists must be told about | Console, Finance, Decisions | Choose the change; it can only start after 7 days' notice, and the dentists see a notice first |

The yearly pill on the Plans page ("2 months free") is worked out from the real prices: if you change a yearly price so it is
no longer exactly 2 months, the pill says "Save N%" by itself.

## What the market told us (short)

- A dental check-up costs about 300 EGP in Cairo and about 200 EGP in the provinces, so 150 EGP a month is less than one visit.
- WebCeph, the closest tool abroad, costs about 523 EGP a month.
- Streaming for comparison: Spotify 79 EGP (students 39), Netflix 110 / 190 / 270 EGP a month.
- A social-media agency charges a clinic 5,000 to 15,000 EGP a month, so 300 EGP for case pages and videos is small next to that.
- InstaPay has about 22 million users and mobile wallets about 46 million, so a transfer with a screenshot is how people pay.
- "Yearly = 2 months free" is the usual offer in Egypt (for example Wafeq), so dentists will understand it at once.
- Rate used for the dollar numbers: 1 USD is about 52.4 EGP (National Bank of Egypt, 12 October 2026).

## For the builder: how this reached the test site

The change is in the code (defaults, development seed, the Plans page, the recharge sheet) and in one SQL file for the test database,
`apps/api/scripts/pricing-egypt-2026-10.sql`. It sets the credits settings and the free start, creates or updates Basic and Pro,
archives the old "monthly" plan and removes the old extra-case packs. It is safe to run twice. A dentist who is on the old plan keeps it
until it ends.
