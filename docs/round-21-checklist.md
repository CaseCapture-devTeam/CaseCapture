# Round 21: change my e-mail

On the **test site** (casecapture.pro). Nothing is on `main`. One database change (migration 0031: a new table that holds the
"please move my account to this address" requests; nothing existing is touched). Use made-up accounts. The test site has no mail key
yet, so the e-mails are written to the server log instead of being sent (the checks below say where to look).

## Your test (about 10 minutes)

1. **Change your own e-mail.** Settings, Account, next to your e-mail press **Change**. Type a second address you own and your password, then **Send confirmation**.
   You see "Check your new inbox". Your e-mail on screen has NOT changed yet, and you can still log in with the old one.
2. **Open the link.** Open the link that went to the new address (on the test site: from the server log). The page says "Your email is now ...". Log in with the new address; the old one no longer works.
3. **Mistakes are kind.** A wrong password says so at the password box. Try an address that another account already uses: it looks exactly like a success (on purpose, so nobody can find out who has an account), but no link is sent. A link opened a second time says it was already used.
4. **Typos at sign-up.** On the sign-up page type an address like `name@gmial.com`. Under the box you see "Did you mean name@gmail.com?" and one tap fixes it. If you ignore it, sign-up still works.
5. **Console: Correct e-mail.** Open a dentist in the console, menu, **Correct e-mail**. Type the right address and save. The dentist's page shows the new address as not verified (they can press "Resend email" in the app), and the timeline shows "Corrected a dentist's e-mail" with your name. No mail is sent by this.

## What to look at

- Arabic: all of the above reads right-to-left, addresses stay left-to-right.
- Phone: the **Change** button, the dialog and the "Did you mean" line are easy to tap.
- The old address receives a short notice ("someone asked to move your account ... if it was not you, change your password").
