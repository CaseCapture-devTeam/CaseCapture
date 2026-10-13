# Round 25 checklist

(Each builder of this round adds its own heading below.)

## Share counter and medal

On the **test site** (casecapture.pro) once published; nothing is on `main`. **One database change (migration 0039)**: it adds one small field to the accounts table (which dentist's shared case
brought a new dentist in) and lets the bell carry the new notice. It only adds, nothing existing changes. Pictures to look at first: `docs/round-25-preview/medal-*.png`
(made-up names only).

What it is: a dentist who shares a case and brings a colleague in gets **recognition, nothing else**. No free cases, no code, no money. The Home rewards card says
"N colleagues joined from your shares" with a medal: **Bronze sharer (1), Silver sharer (5), Gold sharer (15), Platinum sharer (40)**. The numbers 1, 5, 15, 40 live in one
place in the code, so you can change them later without touching any screen.

### Your test (about 10 minutes, two phones or one phone and a private window)

You need two accounts: **Dentist A** (signed in, on phone A) and a **new colleague** (phone B, or a private window, signed out, with an e-mail you can open).

1. **Before anyone joins.** On Dentist A's Home, open the rewards card. You see "Share a case, bring a colleague" and a **Share a case** button, not a dead zero.
   Tap the button: you land in the case list with one calm line "Open a case and tap Share...". The small cross closes that line.
2. **Share a case.** On phone A open any case, tap Share, copy the link and open it on phone B (or the private window).
3. **Join from it.** On phone B tap any of the three sign-up invitations on the shared page (the top bar, the card at the end of the case, or the bar that slides up),
   create the account and **confirm the e-mail** from the mail.
4. **Look at phone A without reloading.** Within about 20 seconds you should see, by themselves:
   - the small amber panel at the top of the rewards area: **"You earned the Bronze sharer medal"** with "1 colleague joined from your shares", **Share again** and **Got it**;
   - after **Got it**, the card row: "1 colleague joined from your shares", the **Bronze sharer** medal and "4 more to Silver sharer";
   - the bell: **"A colleague joined from a case you shared"**; and, if phone alerts are on, one phone notice with the same words and nothing else.
5. **Tap the row.** A small sheet opens: the count, the four medals (the reached ones filled, the others dashed with how many more), the line "Counts a dentist who signed up
   from a link you shared." and a **Share a case** button.
6. **The panel comes once.** Tap Got it, reload, open the app on your other device: the panel does not come again for Bronze. It comes again only for the next medal (Silver at 5).
   It never appears while a pop-up is open, while you are typing in a field, or in the middle of a tap.
7. **Not counted (all of these should leave the count where it was):**
   - a colleague who signs up from the link but **does not confirm the e-mail**;
   - you signing up a second account of your own from your own link;
   - a second sign-up from the **same phone** (one phone brings in one colleague);
   - someone who found the app by themselves (no shared link).
8. **A link that is already dead still counts.** A shared link stops working a day after it is first opened. A colleague who opened it, and signs up a few days later
   (up to 30 days) from the same phone, is still counted.
9. **Arabic and dark.** Switch to Arabic: the row, the sheet and the panel are right to left with the Arabic medal names ("مشارك برونزي"...). Switch to dark: the row and the panel stay readable.
10. **Less motion.** With "Reduce motion" on in the phone settings, the small light behind the medal in the panel keeps pulsing very gently (slower); nothing else moves, there is no confetti and no sound.

### Things to know

- You see **how many**, never **who**. The new colleague's name, e-mail and case are not in the count, the bell, the phone notice or the sheet. The shared link's secret key is never sent to us; the page only
  passes the link's public id (not secret) when the sign-up button is tapped.
- At most **one bell notice and one phone notice per hour** per dentist, however many colleagues join (the count itself is always exact).
- A safety limit: one dentist is credited with at most 30 new accounts in 24 hours. Real sharing never gets near it.
- A dentist the owner stopped from inviting (the existing switch on the dentist's page) or a suspended dentist earns no count.
- The Insights "Brought in by sharing" numbers are unchanged.
- **Order matters:** apply migration 0039 to the test database **first**, then publish the new version. The new version reads the new field on every sign-in refresh, so it must not run on a database that does not have it yet (the old version keeps working on the new database).
