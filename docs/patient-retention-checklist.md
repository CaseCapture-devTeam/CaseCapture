# The patient page that brings patients back (branch `feat/patient-retention`)

Set 4 of the plan, built as in the pictures you chose (`docs/round-37-pictures/s4-*`). In one line: the patient's page now helps the patient come back, and tells the clinic what the patient answered, and your phone and the patient's phone can buzz.

## What is new, in plain words

**On the patient's page** (only when "Patient reminders" is on in Settings; the page gets these cards after you update it once):
1. **Today's visit** on the day of the visit: the time, what will be done today, "Before you come", and a button **I am running late**.
2. **Your next step and why it matters**, in plain words (elastics, wire change, retainer, extraction, implant, root canal, crown, filling, cleaning ...).
3. **Your next visit**: the date and, if you gave one, the time. The patient taps **Yes, I will come**, or **I need another time** (earlier / later / a different day, then WhatsApp opens with a ready message; the old time stays until you reply), or **Add to my calendar** (the calendar file is made on the phone).
4. **A friendly note** when too many weeks passed since the last visit ("It has been 5 weeks ..." with **Book my visit**, which opens your WhatsApp). It never scolds, and the patient can say "I already booked".
5. **Care after a tooth removal, an implant or a root canal** (days 1 to 7) with **How do you feel today?**: *I feel fine / I have some pain / Please call me*. Each answer has its own calm reply screen. "Please call me" offers a button to call the clinic at once.
6. **Five stars after a visit.** 4 or 5 stars lead to a thank-you and **Leave a Google review** (your link). 1 to 3 stars lead to a **private note that only you read**.
7. **A celebration when the treatment is finished**: before and after, a few numbers, the advice to keep the result (retainer, check-up in 6 months), the Google review button and **Send to a friend**.
8. **Notify me about my treatment** (on / off), and on an iPhone the two steps to add the page to the Home Screen first.

**For you:**
- **Cases -> "Patients' answers"** at the top: *Please call me* first (red), *Some pain*, *Confirmed*, *Needs another time*, ratings and private notes. Each row has **Reply on WhatsApp**, **Open case** and **Done**.
- **Settings -> Patient reminders**: one main switch; how often each specialty comes back and after how many weeks of silence the gentle note appears; the five messages (day before, ask to confirm, check-in after surgery, gentle note when late, finished); your Google review link; the time of day.
- **Next visit** now has an optional **time** next to the date (in the journey step and in the Patient page window). Old dates still work.
- Your phone gets a short buzz when a patient answers ("A patient answered on their page."), and a different one for "Please call me" ("A patient asked you to call."). Neither has a word about the patient.
- Your device decides **who is due a reminder** (the day before a visit, the day after surgery, weeks of silence, finished and the 6-month check-up) and asks the server to buzz that patient's phone. At most **one reminder a week** for one patient, except the short check-ins after surgery (day 1, 3 and 7): up to **three** of those in the first week, on top.

## What stays private (nothing readable reaches our server)

- An answer is **locked on the patient's phone** with your account key. We store the locked text, the page's random id and the time, for 180 days. We cannot read it; only your signed-in devices can.
- The only thing we see in clear: an answer arrived, and "Please call me" was marked.
- A patient's phone address for notifications is kept against the page's random id and is removed with the page. The buzz says only **"News about your treatment"**. The clinic's name and the way back to the page stay on the patient's phone.
- The paragraph for your Privacy page: `docs/privacy-patient-reminders-paragraph.md` (English and Arabic). Paste it in Settings -> Legal.

## Test it (on a phone, and on the computer)

Use a **test patient** (not a real one). You need the app on the test site, signed in, with a patient page that has a next visit.

1. **Settings -> Patient reminders.** Check it looks like the pictures. Switch everything on, type your Google review link (it must start with https), choose the time of day. Try the minus/plus on a specialty. Try Arabic.
2. **Case -> Patient page.** Set the **next visit** to **today** with a time (for example the next hour). Press **Update**. Open the patient link **on a second phone**.
   - Expected: the **Today's visit** card on top, then "Your next step", then the next-visit card with **Yes, I will come**.
3. On the patient phone tap **Yes, I will come**. Expected: the card turns green. On your phone, open **Cases**: a **Confirmed** row with a Reply on WhatsApp button. (It can take up to 2 minutes, or arrives at once when your phone buzzes.)
4. Tap **I need another time** -> pick **Later in the day** -> **Send to the clinic on WhatsApp**: WhatsApp opens with the message. In **Cases** a **Needs another time** row appears.
5. Tick a step called **Extraction** (or any removal) in the case and update the page. On the patient phone: **Care after your tooth removal** with the three buttons. Tap **Please call me**: the reply screen shows a **Call the clinic now** button; your phone buzzes "A patient asked you to call." and **Cases** shows the red row first.
6. Tick any step, update the page, open it the same day: the **five stars** appear. Tap 5 stars: **Leave a Google review** (your link). Tap 2 stars on another try: a private note box; type something and send; in **Cases** the row shows "2 of 5" and the note.
7. **Add to my calendar**: the phone offers to open the calendar file; the visit shows at the right time with two reminders.
8. **Notifications on Android:** on the patient phone tap **Notify me** and allow. Expected: "Notifications are on". On **your** device, make a test reminder (set the next visit to **tomorrow**, set the time of day to the next window, keep the app open; the app checks every 30 minutes and a few seconds after it opens). The patient phone shows a notification **"News about your treatment"** under the clinic's name, with a vibration. Tap it: the page opens (with the key). Tap **Turn off**: no more messages.
9. **Notifications on iPhone:** open the link in **Safari**: the card teaches **Share -> Add to Home Screen**. Add it, open the page from the **Home Screen icon** (it carries the clinic's name), tap **Notify me**, allow. Then as in step 8.
10. **Arabic and dark:** switch the patient page to Arabic (and the phone to dark): all cards read right to left and stay readable.
11. Finish the last step of the plan and update: the **celebration** card shows (before and after if the pictures are on the page).

## Known limits (honest)

- A website can only use the phone's **own** notification sound (a custom sound needs a real Android/iPhone app, possible later as a wrapper).
- A phone that blocks notifications, or an old browser, simply does not show the "Notify me" card.
- The patient's answers only work when your device has opened your account lock at least once (the dentist's public key is needed to lock an answer); a page without it shows the date and the calendar button only.
- Reminders are decided when **your app is open** (a few seconds after it opens, then every 30 minutes). If no device of yours is open, no reminder goes out until one is.
- The server allows **one reminder a week per page** (also if two of your devices are open), plus up to **three after-surgery check-ins** in a week. Your device tells it only which of the two kinds it is ("check-in" or "reminder"), nothing about the patient.
- Pages made before this update get the cards after the next update of the page (automatic, a minute after any change, or press Update).
