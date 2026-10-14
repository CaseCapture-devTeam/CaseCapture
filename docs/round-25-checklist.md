# Round 25 checklist

(Each builder adds its own heading. This one is "Sync details".)

## Sync details

What changed, in plain words: the "Sync details" page (Settings, then Sync details) now says **where the time went** in each step of a sync, whether the device paused the page, how the device's own storage is doing, how the app's start went, and whether the instant mirror really works. Nothing on it holds a patient name, an address or a key.

**Test 1 — the tablet (five minutes).** On the Huawei tablet:
1. Open CaseCapture from the installed app icon. Keep the screen on and the app in front for five minutes. Do not touch anything.
2. Open Settings, then Sync details, then press "Copy details".
3. Paste it into a message to me and send it.

What I will look for in it: for every step that took 2 seconds or more it now says `internet … (of it … before the request left), this device's storage … , waiting …, paused by the device …`. That tells us in one look whether the time went to the network, to the tablet's own storage, or to the tablet not running the page at all.

**Test 2 — the instant mirror, on two devices (two minutes).**
1. Open the same case on the phone and on the PC at the same time.
2. On the phone, tick a step.
3. The PC should show the tick within a second or two.
4. Now open Settings, then Sync details, on both and press "Copy details" on each. Send me both.

What I will look for: the "Live line" block now counts what the mirror sent, received and wrote, and gives a reason for every change that was not written (for example "already had this version or a newer one", or "could not open it").

**If the page says "Off: this device's account key is out of date"**: type your password once in the box right under it. That is the same "Open it now" box as in the shared cases. The line then turns to "On" by itself.

**Small things to look at while you are there**
- The page reads well on a phone (nothing runs off the side) and in Arabic.
- "Last backup" on the tablet: after the five minutes it should be recent. If your edits were waiting, they now go up first, right after Google Drive has been looked at once, before the slow parts.
- Nothing else in the app changed.

## Public portfolio

What it is: a page of your own (`/dr/your-name`) with the highlights of your finished cases, to send to patients and colleagues. It opens after 10 finished cases.

Try this on your phone:

1. On Home, open the gold rewards box. If you have fewer than 10 finished cases you see a locked line: "Your public portfolio opens at 10 cases", a bar with "6 of 10" and "See what it looks like". Tap that line: a sample page opens (made-up cases, drawn pictures).
2. With 10 finished cases you see ONE gold message: "Your public portfolio is open", with "Later" and "Choose my first case". It comes once for your account, never again on any device.
3. "Choose my first case" opens the Portfolio screen. Make your page: check your name, clinic, city and specialty, pick the address (3 to 30 letters or digits; it tells you at once if it is taken), tap "Create my page".
4. Tap "Add cases". Finished cases with before and after pictures can be ticked. The others are grey with the reason next to them ("Not finished yet: 2 steps left", "No after picture yet", "1 problem has no treatment").
5. Tick one and tap "Add 1 case". Check the pictures, the short title and the lines the public will read. A line you typed yourself starts switched off. You must tick "The patient agreed to show this case in public" before "Publish" works.
6. Back on the Portfolio screen: copy the link or send it on WhatsApp, open it in another browser. You should see your name, your clinic, the before and after picture you can slide with a finger, and the plan and what was done when you tap the case. There is no patient name anywhere.
7. Switch "Show a WhatsApp button" on (the number comes from Settings; if there is none it tells you where to add it). Open the public page again: the button is there.
8. Try the up and down arrows (or drag the grip) to reorder, "Take off" to remove a case (the public copy disappears at once), "Unpublish the page" (the address then says "This page is not available") and "Delete the page".
9. Open the public page in Arabic (the page follows the phone's language, with a language button at the top) and in dark mode.
10. In the Owner Console, open "Portfolios" (Admin group): the list shows each page with its cases, how often it was opened and its reports. "Take down" hides the page and the dentist gets a bell notice. Under Settings, Features: "Public portfolio" turns the whole thing off for everyone, and "Portfolios may appear on Google" is off.

The one thing only you can do: paste `docs/privacy-portfolio-paragraph.md` (English and Arabic) into the Privacy page of the console. It is the new, stated exception: the highlights the dentist chooses are kept readable on our server, with the patient's agreement for each case.

Also for you: the database step. Apply migration `0040_portfolio` to the test database before the new build goes live (it adds five tables and widens the bell notice types). The number of cases that opens the portfolio is 10; it is a setting in the database today (`portfolio_unlock_cases`), not yet a box in the Console.
