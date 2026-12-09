# Chat link previews: what to test (branch `feat/chat-link-preview`)

What it is, in one line: when you send a shared-case link or a patient-page link in WhatsApp (or Telegram, iMessage, Facebook, X, LinkedIn), the chat now shows a proper card (a picture, a title, a line of words) instead of the tiny logo and the generic title.
The pictures you approved are in `docs/link-preview-options/` (B2, B3, B4, B5 and the branded card A).

## On your phone (the real test, needs the test site with migration 0056 applied)

1. Open a case that has a shared link. Open **Share a link**. Find the new block **Chat preview**: you see the card exactly as the chat will show it, and under it the line that goes with the link ("Dr. Yousef shared an Orthodontics case with you:").
2. The block lists **only photos of the teeth**. Check that a face photo, a profile photo and an X-ray are **not** offered. "No photo" is chosen at first and the card is the branded one (big logo, specialty, case type, "Shared by Dr ...").
3. Tap a teeth photo. A yellow box asks **"The patient agreed to show this photo in the link preview"**. Until you tick it the card still has **no photo**. Tick it: the card now shows your photo with the ribbon (top-left) and the CaseCapture pill (bottom-left).
4. Switch **"Show the patient's name and details"** on and off: the patient's **first name** appears in the card only when it is on, never the surname.
5. Tap **Update the preview of my link** (shown when the case already has a link). Then **Send on WhatsApp** to yourself: the chat shows the new card within a minute. (WhatsApp keeps a copy of a link's card for a while; if you still see an old one, send the link in a new chat.)
6. Untick the agreement (or choose "No photo") and update the preview again: the photo disappears from the card. Stop the link: the card goes back to the plain landing card.
7. Do the same on **Patient page**: the block is in the form; your choice is used when you tap **Create** or **Update**. In Arabic the ribbon is top-right and the words are right to left ("رحلة علاجك · د. ...").
8. Paste a link in WhatsApp **that is not yours** (an old link made before this update): it shows the generic card until the next update of that link (the automatic update does it).
9. Check **Copy**, **WhatsApp** and **Share** on a shared link: the line "Dr. Yousef shared an Orthodontics case with you:" comes before the link.
10. Check that opening the link yourself still works as before and that the **"opened N times"** number does **not** go up when WhatsApp only draws the card.

## What to read once

- The privacy sentence (rule 7, the eighth stated way) and the Privacy page paragraph: `docs/privacy-chat-preview-paragraph.md` (English and Arabic).
  **In short:** the title, the dentist's name, an optional patient first name and one photo the dentist picked (a face photo included, only after the per-case confirmation) are readable on our server for the life of the link; nothing else about the patient; removed with the link.
- The case type you type (for example "Non-extraction case") goes into the card. Do not type a patient's name there (the dialog shows exactly what is sent).

## Not done / for later

- The ready-made cards for old links show the specialty only (they cannot know the case type or your name); a link gets its full card at its next update.
- The photo you pick is one choice for the case (shared link and patient page use the same one).
