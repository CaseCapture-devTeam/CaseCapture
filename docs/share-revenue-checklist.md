# Round 37 (Set 6): shared links as a way to earn (branch `feat/share-revenue`, migration 0048)

You chose all six ideas from the pictures. This list is what to try on your phone, your tablet and your computer, in plain words. Nothing here changes what a patient sees: the case page is still locked, and only the link holds the key.

## What was built

1. **How many live links you can hold.** Free trial 2, only wallet credit 3, Basic 5, Pro 15. In Console you can change each: Settings -> Rules ("Live share links on the free trial", "... with wallet credit only"), and each plan has its own box (Plans -> "Live share links"; leave it empty for the usual number). The Share dialog shows a small bar ("3 of 5 live links"). When it is full you see the box with **Upgrade to Pro** and **One more link**.
2. **One more link.** 1 credit (EGP 20 on the price list) keeps one extra link alive for 30 days. The link made with it shows "Extra - ends 18 Nov - Renew". **Renew** costs 1 credit again and adds 30 days after the end. When the 30 days end, that link ends too. The credit is taken from the usual place (trial case, plan case, extra pack, wallet) and is listed in your wallet history as "One more share link".
3. **Pro clinic link.** The page opens under your clinic's bar: logo, colours, **Book at <clinic>** (your clinic WhatsApp number from Settings) and a small "Made with CaseCapture". Pro links get an address you can read and remember, `casecapture.pro/dr/<your address>/<name>` (the name comes from the case type; **Edit name** changes it). It needs your public address (the portfolio address): if you have none, the dialog lets you choose one. Pro links can also have **No expiry** and a **Password** (the link then opens without the key part; visitors type the password). A Basic dentist sees these two switches with a **Pro** badge and a line about Pro.
4. **Link insights (Pro).** On the link's card: opened N times by N people, a small 14-day line, the cities, phones / tablets / PCs, how many read to the end, the photos opened most. A Basic dentist sees one line about it with the **Pro** badge.
5. **Questions from viewers (Pro only).** A viewer sees **Ask Dr ... about this case**, types a question and their WhatsApp number, ticks that you may contact them, and sends. The viewer's browser locks it with your account key before it leaves, so we store only locked text. You get the bell notice "New question about a shared case" (and a phone notice); open the bell or the link's card to read it and tap **Reply on WhatsApp**.
6. **Download this case (PDF).** A switch in the Share dialog (**Allow download**). Pro: included. Everyone else: 1 credit for that link. Your device builds the PDF (the same patient-name choice as the page; a "highlights" link gives a PDF of the cover, problem list, plan and steps) and locks it with the same key. The viewer sees **Download this case (PDF)**.
7. **"Made on another device" fix.** Every device where you are signed in can show and copy every live link. The full-box list now shows the case name even for a link made elsewhere.

## Before you test

- You need a **Pro** test account (give it from Console -> Users -> plan Pro) and a **Basic** one. Pro features need the new build on the test site.
- For questions: sign in once on the device that should receive them, so it has your account lock (it does after any sign-in).
- Migration **0048** must be applied to the test database first (it rebuilds three small tables and adds four).

## Test steps

**A. Limits and the meter (Basic account)**
1. Open a case -> Share a link. The bar shows "0 of 5 live links - Basic plan - 5 spots left - Pro holds 15".
2. Make links for 5 different cases. The 6th time you open Share: the box "Your Basic plan holds 5 live links. Pro holds 15." with **Upgrade to Pro** and **One more link**, and your links with Remove. Create link is off.
3. **One more link** -> the sheet says "1 credit (EGP 20)" and "Renew or let it end" -> **Use 1 credit**. The bar now says 5 of 6. Make a 6th link: it shows "Extra - ends <date> - Renew".
4. **Renew** on it -> same sheet, "Renewed for 30 days". Wallet history shows two lines "One more share link".
5. Remove a link: the box goes away and the bar comes back.
6. With no credit left: the sheet says there is no credit and nothing is made.

**B. Pro clinic link (Pro account)**
1. Settings: fill your clinic name, logo and clinic WhatsApp number.
2. Share: the options show **No expiry** and **Password** (no Pro badge). If you have no public address, a small box offers to choose one: choose it.
3. Turn on **No expiry** and **Password** (6+ characters). Create link. The card shows **Link address** with `.../dr/<address>/<name>` and **Edit name**.
4. Open the link in a private window: it asks for the password; wrong password says so; the right one opens the case under your clinic bar. Tap **Book at ...**: WhatsApp opens your clinic chat.
5. **Edit name** -> change it, save. The old address stops working, the new one opens it. Try a name you already use for another link: it says so.
6. Leave a no-expiry link unopened for more than 7 days (or ask me to move the date on the test site): it stays open.
7. Basic account: the two switches show a Pro badge and a line "Pro gives your link a readable address, no expiry and a password.".

**C. Insights and questions**
1. Open the Pro link on your phone and your computer, scroll to the end, tap a photo big. On the card: "Opened N times by N people", the places, "N phone - N PC", "N of N read to the end", "Photos zoomed most: ...".
2. On the page tap **Ask Dr ... about this case**, write a question with your own number, tick, send: "Sent". Within a minute the bell shows "New question about a shared case" and the question with **Reply on WhatsApp**. Also on the link's card. **Remove** forgets it.
3. A Basic account's link has no Ask button.

**D. PDF**
1. Share -> **Allow download** (Pro: nothing to pay; Basic: "1 credit (EGP 20)"). Create link. The viewer page shows **Download this case (PDF)**; tapping it saves a PDF. With "Show the patient's name" off the PDF has no name.
2. Basic with no credit: the link is made, a message says the PDF could not be added.
3. **Update the shared copy** also updates the PDF.

**E. Phones, tablets, Arabic, dark**
Every new box and sheet works at phone, tablet and computer widths, in Arabic (right to left) and in dark mode, with 44 px buttons.

## What the server keeps (privacy)

No new patient information. New: the link's readable name and its "no expiry" flag, the password-locked key (we cannot open it), the PDF as a second locked file, counts (browsers, a city / region / country, phone / tablet / PC, read to the end, picture group names), the locked text of a question (we cannot open it), and your paid extras (dates only). No IP address is stored. The paragraph for the Privacy page is in `docs/privacy-share-insights-paragraph.md` (English and Arabic).

## Known limits

- A link that rides on an extra ends when that extra ends, even if you upgrade to Pro in between (make a new link then).
- "People per day" in the 14-day line counts the day a browser **first** opened the link.
- If you change your public address, old readable links stop working (the link with the plain `/s/` address always keeps working).
- A password that is easy to guess can be guessed by somebody who holds the locked key: choose a longer one.
