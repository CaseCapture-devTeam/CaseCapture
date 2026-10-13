# Round 25: owner's test checklist

Each builder adds a section below under its own heading. Pictures to look at first: `docs/round-25-preview/`.

## Forward a shared case

On the **test site** once published; nothing is on `main`. One database change: **migration 0038** (it only lets the "Forward" tap be counted; the old rows are kept as they are). It must be applied to the test database before the new build goes live.

- **Where it is.** Open any shared case link on your phone. In the top bar, between the logo and "How it works", there is a small quiet share icon. It does not glow. The sign-up button and "How it works" look and work as before. Check the bar on your smallest phone: it must stay on one line.
- **The sheet.** Tap the icon. A sheet slides up (a small window on a computer) with the message your colleague will read, a blue "Send on WhatsApp" button and a "Copy link" button. On phones that have a system share sheet there is a third line, "Send another way". The last line says: the link stops working 24 hours after it was first opened.
- **WhatsApp.** Tap "Send on WhatsApp". WhatsApp opens with the line and the whole link already typed. The link must end with the long key after the `#` sign. Send it to yourself and open it: the case must open.
- **Copy link.** Tap it. The button says "Link copied" for two seconds. Paste it somewhere: it must be the whole link, same as above.
- **Arabic.** Switch the page to Arabic: the icon is named in Arabic, the sheet reads right to left, the line is in Arabic, the link itself stays left to right.
- **Not over a photo.** Open a photo full screen inside the case: the bar steps away and the Forward icon cannot be used. Close the photo and it works again.
- **Counting.** In the Console, Insights, the shared-links part now says "N tapped Forward to pass the case on to a colleague" once someone really sent or copied. It is its own number: it is not added to the sign-up taps. Just opening the sheet counts nothing.
- **Keyboard.** Tab to the icon, press Enter: focus moves into the sheet. Escape closes it and focus returns to the icon.
- **Not tried by us on a real device:** the system share sheet and the WhatsApp hand-over on a real iPhone and a real Android phone. We checked the bar width (320, 360 and 390 px, English and Arabic), the sheet and the link in Chrome on a computer.

## QR codes

On the **test site** once published; nothing is on `main`. No database change.

- **Exported files (PowerPoint and PDF).** Export a case on the free trial (or on a paid plan with "Made with CaseCapture" switched on). The deck has **one extra last slide**: a large QR code (about 11 cm wide, black on white also in dark looks), the words "Scan to try it" and the sign-up address. Scan it from a phone held a few metres away: it must open the sign-up page. The other slides have no code. With "Made with CaseCapture" switched off on a paid plan, there is no extra slide and no code.
- **Slide preview.** The same last slide appears at the end of the slide preview on the export page. It is not in the slide list, so it cannot be moved or hidden by itself.
- **Web page file.** Open the exported web page and go to the closing page ("Thank you"): under the clinic name there is a white card with the code and "Scan to try it". It is not in the thin line at the bottom of the screen. In Arabic the card is mirrored and the words are in Arabic. Pages shared by link do not carry this code (the person is already looking at it on their phone).
- **Show QR.** In "Share a link", next to Copy and WhatsApp, the new "Show QR" button fills the screen with a large code on a white card, the line "Scan to open the case" and the line about how long the link works. The case title and the patient's name are not shown. Scan it with another phone: the shared case must open. Check it in the dark look too: the card stays white. Close with the X or Escape.
- **Offline.** If the code cannot be drawn (no connection the first time), the sheet says so and offers "Try again". An export is never held back for a QR code.
- **Not tried by us on a real device:** scanning from a real projector and from the back of a room. We scanned the pictures on a computer with a QR reader: the "Show QR" sheet decoded to the full link with its key, in light and dark.
