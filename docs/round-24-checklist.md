# Round 24: owner's test checklist

Each builder adds a section below under its own heading.

## Share page: the golden ring, and motion on every phone

On the **test site** once published; nothing is on `main`. No database change. Pictures to look at first: `docs/round-24-preview/share-gold-ring-*.png`.

- **The golden ring.** On the shared page's top bar, the "How it works" button now has one thin line of golden light that travels smoothly round its edge, all the time, one lap in about three and a half seconds. It is thinner and quieter than the blue sign-up button's glow beside it, and it does not glow or grow outside the button. In Arabic the light goes round the other way. The same ring is on the "How it works" button of the closing card at the end of the shared case. To check: open a shared link on your phone and look at the button for ten seconds (the light should travel evenly, not rush along the long sides and slow at the ends). Tap and hold it: it keeps going, and the keyboard focus line still shows.
- **It moves on your phones now.** Many phones switch on "less motion" by themselves (battery saver does it), and the app used to freeze these small cues there. Three small cues now keep moving gently on such phones, only 1.6 times slower: the little picture inside "How it works" (frame, lines, tick), the golden ring, and the blue sign-up button's breathing glow. Everything bigger (the story scenes, the slide-up bar, the gold fills, the Guide ring) stays calm and still for people who asked for less motion, exactly as before. To check: switch on "Reduce motion" / "Remove animations" in your phone's accessibility settings, reopen a shared link, and confirm the three cues move slowly. Then switch it off and confirm they move at the normal pace.
- **Very old browsers.** A browser that cannot draw the ring (very old Safari or Chrome) shows a steady thin gold edge instead of a moving one. Nothing breaks.
- **Not tried by us:** a real iPhone and a real Samsung phone. We tested in Chrome and in Safari's engine (WebKit) on a computer, with "less motion" on and off, in English and Arabic. Please look on your own phones and tell us if the light looks uneven there.

# Round 24 checklist

(Owner items are added when the folds round is finished.)
