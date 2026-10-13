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
