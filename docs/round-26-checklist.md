# Round 26: owner's test checklist

## Shared page fits your phone

What changed, in plain words: when you opened a shared case on a phone, the whole page could be pushed a little to the left and right, so it did not sit in the middle. The cause was a soft glow of light behind the first screen that stuck out past the edge of the phone. Now nothing can be pushed sideways, in any of the four looks that move (list, slides, one at a time, kinetic), in English and in Arabic. The bar at the top also fits small phones: the small logo steps aside on narrow screens so "How it works" and "Try it free" keep their room, and a double tap no longer zooms the case (pinching to zoom still works).

Pictures: `docs/round-26-preview/` (`share-width-before-360.png` is the old, shifted page; the others are the new one at 360, 320 and 390 pixels, and in Arabic).

**Test 1: a new link (two minutes).**
1. Make a share link for any case and open it on your phone.
2. Try to push the page left and right with your finger. It should stay still and centred. Scroll down the whole case: same.
3. Do the same in Arabic.
4. Look at the bar at the top: the three buttons are all whole, on one line, and "Try it free" is never cut off.

**Test 2: an OLD link (one minute).** This one matters. A link you shared before this fix holds the old page inside it, and I cannot change it. Instead the share page now corrects it when it is opened.
1. Open a link you made BEFORE this version went onto the test site (a link stops 24 hours after its first open, so it must still be alive; if you have none, tell me and I will make an old-style one for you).
2. Push the page left and right with your finger. It should stay still, same as the new link.
3. If an old link still moves, send me a screenshot and which look the case uses (list, slides, one at a time, kinetic).

**Test 3: the look of a case you share in the slides look (one minute).** Slides still move sideways from one slide to the next, as before. Only the page inside a slide must not drift.

**Small things to look at while you are there**
- Tap twice quickly on the case: it should not jump or zoom.
- The slide-up "Try it free" bar now comes after you have really read half of the case (before, a long case could count as almost read the moment it opened).
- Nothing else in the page should look different. If the glow behind the first screen looks different to you, tell me.
