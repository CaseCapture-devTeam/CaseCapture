# The two link pages: English first, a language switch, and a link that does not break (branch `fix/link-pages-language-fit`)

This is about the two pages other people open: **the shared case link** (`/s/...`, also its readable Pro address `/dr/...` and the password links) and **the link for another app** (`/e/...`, the box inside your clinic system).

## What changed, in plain words

1. **Both pages open in English.** Whatever language your phone, your browser or your CaseCapture app is in. This covers everything: the bar at the top, the buttons, the section titles, the words the app writes by itself (steps, plan lines, findings).
   What **you typed** (names, notes, your own step names) stays exactly as you typed it, in both languages.
2. **A language switch in the top bar: `EN | العربية`.** One tap turns the **whole page**: the bar, the case inside it, and the direction (Arabic reads right to left).
   - The buttons are 44 px, work with the keyboard (Tab, then Enter) and show which language is on.
   - On a very narrow phone (under 360 px) the two buttons become **one** button that says the other language ("العربية" on the English page, "EN" on the Arabic one). On a Pro clinic bar that happens on every phone, so the clinic's name keeps its room.
   - On phones and small tablets (under 768 px) the shared page's **How it works** button shows only its little picture (a round 44 px button) and **Log in** steps aside, so the top bar always fits on one line; the long "Make a case like this, free" appears from 1024 px up ("Try it free" before that).
   - The choice is **remembered in that browser**, so the same person opening another link of yours finds it in the language they chose. It never changes the language of your own CaseCapture app.
   - You can still force a language in the address: add `?lang=ar` or `?lang=en` (for the app link: `/e/...?lang=ar#...`). The address wins over the remembered choice.
3. **Links you already shared keep working.** They were built in one language only: they open in that language, the whole page (bar included) in that language, and the switch is hidden. Press **"Update the shared copy"** on such a link once and it gets both languages.
   A new share link is a little bigger (the words of the second language; the pictures are **not** repeated), typically a few percent.
4. **The link for another app no longer says "this link is incomplete" by mistake.** Other systems sometimes change the address when they store or show it: they add `&...` after the key, add a slash or a space, write the `#` as `%23`, or even drop the whole part after the `#`. Now:
   - the key is read **forgivingly** (the first 43 characters after the `#`; whatever follows is ignored);
   - if the key is missing or damaged, **your own signed-in device finds it by itself**: the key is also kept locked for your account, and a device signed in to your account opens it. You see the case, nothing else to do;
   - only a device that cannot do that (it is not your account, or it has no access to your account's lock) sees a plain message: **"Open this on a device signed in to your CaseCapture account"**, with a button **Open in my CaseCapture app**;
   - a different CaseCapture account still sees the one "This link does not open on this account" page, and gets nothing (no key, no case).
5. **A reload can no longer lose the key.** The safety net that reloads a blank page used to rebuild the address without the part after the `#`. It now keeps it.
6. **Fit on every screen.** Checked by automatic tests at 320, 360, 390, 768, 820, 1024, 1280 and 1440 px, English and Arabic, light and dark: nothing can be dragged sideways, the top bar stays on one line (logo, language switch, buttons apart), the small edit buttons of the app link do not sit on the words, and the app link fills its frame without a second scroll bar.
   Pictures of every size are in `docs/round-39-preview/` (`links-share-<width>-<en|ar>.png`, `links-applink-<width>-<en|ar>.png`, and `-dark` for the dark ones).

## Privacy

Nothing new reaches our server. The second language is **inside the same encrypted file** (we still cannot read it); the language choice stays in the visitor's own browser; the account copy of the key is the one the link already had.
No change to the Privacy page.

## Test it (phone and computer)

1. Make a new share link of a case (Share -> Create link) and open it on **your phone**, even if the phone is in Arabic. Expected: English, with `EN | العربية` in the top bar and **EN** lit.
2. Tap **العربية**. Expected: the bar, the case and the direction all turn to Arabic, right to left. Scroll: nothing moves sideways.
3. Close the page and open **another** link of yours in the same browser. Expected: it opens in Arabic (remembered). Tap **EN** to go back.
4. Open a link you shared **before** this change (an old one). Expected: it shows as it always did, in its own language, and **no switch**. Use "Update the shared copy": the switch appears.
5. Add `?lang=ar` to a share address (before the `#`): Arabic. Add `?lang=en`: English, even if you chose Arabic before.
6. Pro link (`/dr/yourname/...`) and a password link: same switch; the password page can be switched too.
7. **Link for another app**, inside your clinic system: it opens in English with the switch next to the refresh button. Tap **العربية**: the case page is made again in Arabic (this takes a second) and the edit buttons get Arabic names. The page keeps filling the box.
8. Give the app link to the clinic system and check what it shows. If it still says "incomplete", tell me **exactly what address the system shows** (hide the key, `#abc...`, but keep everything else).
   On a device where you are signed in, the case should open even when the address lost its key; on a device that is not, you should see the plain "Open this on a device signed in..." page.
9. Tablet and PC: open both pages, make the window narrow and wide again. Nothing sticks out, no sideways scrolling, the top bar never breaks into two lines.

## Known limits (honest)

- Switching language on a **shared case** reloads the case frame (it opens at the top again). On the **app link** it rebuilds the page and keeps your place.
- A share link made before this change keeps its single language until you update it. We cannot add the second language to it (we cannot read it).
- The key recovery works where your browser lets the page use your CaseCapture sign-in **and** your account's lock. Inside another company's frame some browsers keep that storage apart; then the page shows the plain message and the button that opens the case in CaseCapture itself.
