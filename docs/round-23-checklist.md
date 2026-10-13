# Round 23 checklist

(Each builder of this round adds its own heading below.)

## Share page: the How it works button moves

On the **test site** (casecapture.pro) once published; nothing is on `main`. No database change. Pictures to look at first: `docs/round-23-preview/share-how-motion-*.png`
and `share-end-card-how-phone.png` (made-up case only).

### Your test (about 3 minutes, on your phone and on a computer)

1. **Open any share link** (`/s/...`) as a visitor. In the top bar, the small picture in the "How it works" button now plays by itself: a little photo frame draws
   its outline, three short plan lines write themselves beside it, a tick lands, it rests for a moment and starts again (about 3.6 seconds a round, calm).
2. **Only the sign-up button glows.** "How it works" does not glow or pulse: it only moves inside. Check the two do not fight for attention.
3. **Nothing around it moves.** The button keeps the same width and height (44 px) the whole time; the sign-up button next to it does not shift.
4. **Hover or tap it**: the picture keeps playing (it does not stop). Press Tab on a computer: the usual focus ring shows around the button.
5. **Arabic.** Switch the page to Arabic: the frame is on the right and the lines write from the right; the tick keeps its normal shape and sits on the left.
6. **Closing card.** Scroll to the end of the case: the card there has the same moving picture in its "How it works" link, in English and in Arabic.
7. **Less motion.** In your phone or computer's accessibility settings turn on "Reduce motion" (or "Remove animations"), reload the link: the picture stands still and
   is complete (frame, three lines and the tick all drawn), never empty and never flickering.

### Things to know

- The words and the link ("How it works" / "كيف يعمل", opening in a new tab) are unchanged. The picture is hidden from screen readers; the button is read as before.
- The slide-up invitation at the bottom has no "How it works" link and is unchanged.
- The closing card is added when a link is opened, so links shared earlier get the picture too. A web page file saved earlier is a separate file and is not touched.
