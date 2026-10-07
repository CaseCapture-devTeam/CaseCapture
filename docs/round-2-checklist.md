# Round 2: what was built while you were away (7 October 2026)

**Not on the test site yet.** Everything below is built, tested and saved on the test branch, but two steps are left that I was not allowed to do myself: updating the test database, then publishing. See "First: two commands" below. Nothing is on the real site.

## First: two commands

Open a terminal in `D:\Business\CaseCapture` and run these, in this order.

1. Update the test database (it asks you to confirm: answer `y`). It adds two small changes: a new kind of notice, and a "what was charged" column for the patient page credit. No data is removed.

   ```bash
   npm run db:migrate:preview
   ```

2. Publish to the test site.

   ```bash
   npm run deploy:preview
   ```

Do them one after the other without a long gap: between the two, the old test site cannot record a new charge.

Until then the test site still shows the previous version, and it works as before.

Pictures of every new screen are in `docs/round-2-preview/` on this computer.

## 1. The two things you reported

**A suggested chip now unselects.** In Clinical records and in the Treatment plan chart, tap a "Suggested for this case" chip to add it, tap it again to take it out.

**No more silent "Extraction case".** A new case has no case type. The Treatment plan step shows the choices with "Not set"; tap one to choose it, tap it again to clear it. When the plan chart has extractions the page only *suggests* "Use Extraction Case".

Cases you already saved keep the case type they had, because the app cannot tell an old silent default from a real choice. Please clear it by hand where it is wrong.

## 2. Treatment-step photos in every file

Photos are now attached to a specific step, with a label: Before, During or After.

Please try:
1. Open a case, go to **Treatment journey**. Under a stage's steps, tap **Add photo**. Choose the step, choose Before / During / After, then **From this case** or **Camera / files**.
2. In the **Photos** step, a photo in "Treatment-step photos" has a **Which step?** chooser.
3. Export. Look for the slide **Treatment photos by step** (a before and after pair always sits side by side), and the slide **Treatment photos** for step photos you did not attach to any step. Check PowerPoint, PDF and the web page, in English and Arabic.
4. Make a patient page: each step shows its before and after photos under it.

Not changed: the social story pictures still use only the main before and after photos.

## 3. Patient page: your teeth, tap a tooth

Please try:
1. In Treatment journey, under a stage, tap **Add teeth** (or the pencil beside "Teeth: 16, 26"). The app suggests teeth it reads in the step's text, for example "Root canal treatment 16".
2. Tap **Patient page** and create it. Send the link to your own phone.
3. On the phone: the section **Your teeth** shows the chart and a chip for every treated tooth. Tap a tooth or a chip: you see what was found, the plan, the steps and the photos for that tooth.
4. In the dialog you can reword any line, and switch **Show the teeth chart** off.

The page still runs no code at all and our server still cannot read it.

## 4. Tooth chart options: branches, and your own

Both charts (Clinical records and Treatment plan) now have sub-options.

Please try:
1. Tap a tooth, tap **Extraction**, then **Surgical**, then **With cyst removal**. You can tick more than one, for example cyst removal and bone removal on the same tooth.
2. Read the summary under the chart: "Extraction · surgical · with cyst removal: 38".
3. Open **Cases → My templates → any specialty → Tooth chart**. Add your own option or sub-option, choose a shape and colour or 1 to 3 letters, hide options you never use, and set which options show first for that specialty. These settings are shared by all your specialties and follow you to your other devices.
4. As the owner: **Console → Content → Tooth chart** lets you change the standard list for every dentist.

**Please review the list:** `docs/tooth-options-review.md` has every option in English and Arabic (65 findings, 99 treatments). Tell me any line to change, add or remove.

## 5. The Specialist field (was "Owner")

It names who does a stage. It prints as "with Dr …" in your files and on the patient page. Nothing is sent to anyone unless you tap Invite or Notify.

Please try:
1. Type a name: **Invite** opens WhatsApp with a ready message and a sign-up link.
2. Type the first letters of a dentist who is on CaseCapture: pick them from the list, then tap **Notify**. They get a notice in their bell. Sharing the case itself comes with the team feature.
3. Settings → Profile & branding → **Colleagues can find me by name**. Switched off, you never appear in that search. Only name, specialty and governorate are ever shown.

## 6. Your own stages and templates

1. **Add stage → Write my own…**: type any stage name. Any stage can be renamed from its three-dot menu.
2. **My templates → New template**: a name, an icon, and a specialty to start from.
3. A new standard specialty: **Full-mouth Rehabilitation**, with six phases. Its patient wording is in `docs/patient-wording-review.md` for your review.

## 7. Patient page credit

The rule you chose: an export costs one case as before. A patient page costs one case, **once per case**. Updating, stopping and re-creating it for the same case are free. **Each dentist's first 2 patient pages are free.**

Please try: create patient pages on a test account and read the line beside the Create button ("Your first 2 patient pages are free · 1 left after this one", then "Uses 1 case from your plan").

Setting: Console → Settings → Rules → **Free patient pages per dentist** (0 to 20).

Pages that existed before this change are never charged.

## 8. "See what's new"

Four new scenes in the How it works story. Dentists who saw the story before get the chip on Home once.

## What I could not check myself

- Real phones, and the camera button on a real phone.
- A file opened in real PowerPoint (I checked the real PDF and the real web page).
- The Console → Content → Tooth chart screen: I have no console login, so only its automated tests ran.
- Tapping a tooth on a real iPhone. It passed on the same browser engine in a simulator.
- Own tooth options moving between two real devices.
- Firefox for the patient page.
- The Arabic wording of the new options: it is my draft until you have read it.

## Decisions I took for you (say if any is wrong)

- Several sub-options of one item can sit on one tooth. Only an item and its own parent exclude each other.
- In the caries score (DMFT), a congenitally missing or unerupted tooth no longer counts as "missing because of caries".
- A photo belongs to one step. Attaching it to another step moves it.
- Deleting one of your own templates is refused while a case uses it. You can hide it from new cases instead.
- Full-mouth Rehabilitation appears for every dentist without a click in the console.
- A patient page charge does not count toward levels, weekly goals or invite rewards. Only exports do.
- Prices and plans are unchanged. The Pro plan waits for your decision.

## Found and fixed along the way

- The first tick after opening a case used to close the tooth picker (an older bug).
- On a PC, a long option list ran off the bottom of the screen.
