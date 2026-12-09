# Egypt prices: your test checklist (test site, build e35d1abc)

The new prices are live on the test site and in the test database. Nothing is on the real site (`main`).

## What changed
| What | Now |
|---|---|
| Free start | 3 cases |
| Wallet | 20 EGP a case; recharge 100 / 200 / 500 (500 gives 2 free cases = 27) |
| Basic | 150 EGP a month, 10 cases; yearly 1,500 EGP |
| Pro (Most popular) | 300 EGP a month, 25 cases; yearly 3,000 EGP |
| Plans page | Wallet, Basic and Pro side by side, one Monthly / Yearly switch, cost of one case on each card |
| Console → Marketing → Prices | live prices with Edit buttons, "Which is cheapest?" slider, price per case, what dentists already pay (with sources), income estimate, how Egypt pays |

Note: old test balances are kept in money, so a test account that had credits at 10 EGP now shows half as many cases (test accounts only).

## Please test (phone and computer)
1. As a dentist, open **Plans**: you see three cards (Credits wallet, Basic, Pro). Pro has "Most popular".
2. Tap **Yearly**: Basic shows 1,500 EGP and Pro 3,000 EGP, with "2 months free".
3. Tap **Recharge credits**: the chips are 100, 200, 500; the 500 chip says "+2 free cases".
4. Make a NEW throwaway account: it starts with **3 free cases**.
5. Switch to Arabic and dark mode: the plans page reads right and nothing moves sideways.
6. In the Console: **Marketing → Prices**. Move the slider; switch Monthly / Yearly; open one source link; change the numbers in the income estimate.
7. Change a price in **Console → Settings → Credits** or **Console → Plans** and check that the Prices tab and the dentist's plans page follow it.

## Things you can change any time (no code)
- Prices, cases per plan and recharge bonuses: Console → Settings → Credits, Console → Plans.
- Basic and Pro have the same features today; if Pro should get more (for example more devices or priority support), change it in Console → Plans.
- For a price RISE once dentists are paying: Finance → Decisions (dentists get 7 days' notice).

When you are happy, tell me "merge" and the prices go to the real site with the next release.
