# Round 27: owner's test checklist

## Inviting a new dentist by link

What changed, in plain words: you sent a link by WhatsApp to a dentist who is new to CaseCapture, and on his iPhone the page said "This invitation is no longer available". What had happened is that he had already joined on an earlier tap, and the second tap met a link that was already used up. Now the page knows the difference:

- If he opens the link again and he is the one who joined, the case simply opens.
- If another account opens a used link, it says "This link was already used by another account. Ask Dr X for a new link."
- If nobody is signed in, it says "This link was already used. If it was you, sign in to open the case." with a Sign in button. After he signs in, the case opens.
- The link keeps its secret part safe on the phone for as long as the page is open in that tab, even if the page reloads by itself. An update never reloads an invitation page behind his back.
- In your "Invite" window you now see who used each link ("Used by Dr X, joined 5 minutes ago") for a week, and a "Make a new link" button next to it (one tap, same permissions as before). The link text now says the true rule: "Whoever signs in with it first uses it up."
- When you invite by e-mail, a new button "Also send the link on WhatsApp" appears under the confirmation. It makes a one-use link on your own device. The e-mail itself still has no link to the case and no secret in it.
- When a new dentist signs up from a link, you see him join in your list at once, and he lands on the case.

Pictures: `docs/round-27-preview/` (`invite-used-member-phone.png`, `invite-used-signedout-phone.png`, `invite-used-by-pc.png`).

**Test 1: the colleague who joined opens the link again (three minutes, two phones or a phone and the computer).**
1. On your device, open a shared case, tap Invite, and under "Not on CaseCapture yet? Send a link" make a link. Send it to your second account by WhatsApp or copy it.
2. On the second device, open the link. Create a free account from it (or sign in with a spare account). You should land on the case.
3. Close the page and open the SAME link again on that device. Expected: the case opens. You must not see "no longer available".
4. Open the same link while signed out (a private window is fine). Expected: "This link was already used" with a Sign in button. Tap it, sign in, and the case opens.

**Test 2: a third person (two minutes).**
1. Open the same used link with a third account that is not on the case.
2. Expected: "This link was already used by another account. Ask Dr (your name) for a new link." and nothing else. The case does not open and no photo shows.

**Test 3: what you see as the lead (two minutes).**
1. Open Invite on the case on your own device. While it stays open, let the second account join with a fresh link.
2. Expected: the new colleague shows in the list of colleagues at once, and the link shows as "Used by Dr X", with when he joined.
3. Tap "Make a new link". Expected: a fresh link appears with Copy and WhatsApp, with the same permissions as the link before.
4. Read the sentence under a link. Expected: "Whoever signs in with it first uses it up."

**Test 4: invite by e-mail, then also by WhatsApp (three minutes).**
1. Open Invite, then "Invite by e-mail", write the new dentist's address and press Send invitation.
2. Under the confirmation, tap "Also send the link on WhatsApp". Expected: a link card for that address with WhatsApp and Copy. The WhatsApp message opens with the link ready.
3. Open the e-mail he received (or the test site's mail log). Expected: no link to the case and no secret part (nothing after a # sign).

**Test 5: the same in Arabic (two minutes).** Switch the app to Arabic and repeat the used-link screens (member, other account, signed out). Everything should read in Arabic, right to left.

**Small things to look at while you are there**
- After the link is used, the old link row no longer has Copy or Revoke. It only says who used it.
- A used link disappears from the list a week after it was used.
- If you open your own link while signed in as yourself, it says it was used by another account. That is expected: you are the lead, not a colleague.

Nothing here is on `main`. Branch `fix/invite-link-used`.
