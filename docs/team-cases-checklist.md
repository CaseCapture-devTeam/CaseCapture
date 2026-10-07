# Team cases: what was built, and how to test it

Status on 2026-10-07: built, checked by Claude on this PC with throwaway accounts, and **live on the test site**
(casecapture.pages.dev). The feature is **switched off** there until you turn it on (step 1 below). Nothing is on `main`.

Pictures of every screen: `docs/team-cases-preview/` (22 pictures, PC and phone, English and Arabic).

## What it is, in one paragraph

A dentist (the **lead**) shares one case with colleagues by a link. The colleague opens the link, signs in (or creates a free
account), and sees the case: photos, findings, plan, tooth charts and the treatment journey. They can comment on a stage, tick the
steps of the stage they own, add photos to it, and suggest a change with a reason; the lead accepts or declines. The shared copy
is **locked on the lead's device before it leaves**: our server stores it but cannot read it, and the key travels only inside the
link.

## Your decisions, as built

| Topic | What the app does |
|---|---|
| Where the shared copy lives | A locked copy on our server. No Google Drive needed, no Google test |
| Patient name, age, file number | Hidden from colleagues unless the lead switches "Show the patient's name and details" on |
| Face photos | Included; the lead must tick "My patient agreed" first (only asked when the case has face or profile photos) |
| Price | First **2 shared cases free** per dentist, then **1 case from their balance, once per shared case**. Inviting, comments and updates stay free. The number 2 is yours to change: Console → Settings → Rules → "Free shared cases per dentist" |
| Invite link | One link per colleague, works once, dies after 14 days if unused. From the Specialist field the link is tied to that one dentist's account, and they get a bell notice |
| Joining | Opening the link and signing in joins at once; the lead gets a bell notice and can remove anyone |
| Colleague's export | Allowed when the lead leaves that switch on (it is on by default). It costs the colleague one of **their own** cases, like any export; exporting the same case again is free for 30 days |
| Lifetime | The shared copy is removed after 180 days with no activity. The lead's own case is never touched |
| Limits (safety only) | 20 colleagues and 60 photos per shared case, photos shrunk to 1600 px |

## How to test (two phones, or a phone and this PC; about 15 minutes)

Use two accounts: yours (the lead) and a second one (the colleague). Use a made-up case, not a real patient.

1. **Turn it on.** Console → Settings → Features → **Team cases** → on → Save. Reload the app on both devices.
2. **Lead: share.** Open a case that has a few photos and some treatment steps → the "..." menu at the top → **Share with
   colleagues**. Check the line about the price says "Your first 2 shared cases are free". Tap **Share this case with colleagues**.
3. **Lead: invite.** Choose "Can edit", tick one stage for the colleague to own, tap **Create invite link**, then **WhatsApp** (or
   Copy) and send it to the second phone. The message must not contain the patient's name.
4. **Colleague: open the link.** You should see "Dr … invited you to follow a case" with blurred photos. Create a free account
   (or log in). You should land inside the case with the photos sharp, and **no patient name**.
5. **Colleague: work.** On the stage you own: tick a step, tap **Comments** and write one, tap **Add photo** and send one, tap
   **Suggest a change**, add a step and write a reason.
6. **Lead: see it.** Open the case → the "Shared" chip (or the menu → Team) → **Update now**. The colleague should be listed. Tap
   **Open the team page**: the comment and the suggestion are there. Tap **Accept**. Go back to your own case: the ticked step, the
   new photo and the accepted step are now in it.
7. **Colleague: export.** At the bottom of the shared case choose PowerPoint and tap **Export**. It should use one of the
   colleague's cases and say "Free re-export until …" afterwards.
8. **Lead: remove.** In the team dialog tap the bin beside the colleague → Remove. Within half a minute the colleague's screen says
   "This case is no longer shared" and the card disappears from **Cases → Shared with me**.
9. **Arabic.** Switch the app to Arabic on one phone and look at steps 2 to 5 again.
10. **Bell.** Both accounts should have plain notices ("Dr … joined your shared case", "Dr … invited you to a shared case" …).

Also worth one look: Home → **See what's new** now ends with a "Work on a case together" scene (only while the switch is on).

## What Claude checked on this PC (real server code, throwaway accounts, two and three browsers)

- The whole flow above, on a PC-sized and a phone-sized screen, in English and Arabic: share → price line → link → a **brand-new
  person signs up from the link** and lands in the case → tick, comment, photo, suggestion → the lead accepts → both see it →
  export → removal → the removed person's copy is wiped from their device.
- A third account that opens a used link, or a link made for another dentist, is refused in plain words.
- What our server stores is unreadable (the stored bytes are checked for the patient's name and for the key: neither is there).
- A dentist with no cases left: sharing and exporting are blocked with the usual "Recharge" card.
- "Stop sharing" and "Stop and share again with a new lock" (everybody is out until they get a new link; it costs nothing).
- Automatic tests: 630 (shared) + 1,383 (server) + 8,400 (app) pass.

### Five problems found by looking at the real screens, all fixed before publishing

| Problem | Fix |
|---|---|
| The invite page could say "This link is incomplete" for a complete link | The key is now kept safely while the page loads |
| **A colleague with no cases left could export a shared case for free** | The export now stops with "You have no cases left" before anything is made |
| The tooth-chart table inside a shared case stayed in English for an Arabic reader | It follows the reader's language |
| "Update now" did not show a colleague who had just joined | It re-reads the list of colleagues |
| A lead who opens the app on a second device that does not hold the case saw a confusing "open your invite link" card | They now see "A case you shared from another device" with a **Stop sharing** button |

## What Claude could not check (yours to try)

- Real phones and real WhatsApp (some apps cut the part of a link after `#`; WhatsApp keeps it. If a colleague sees "This link is
  incomplete", they must copy the whole link).
- Real e-mail confirmation during a colleague's sign-up from the link (the invitation is kept on that phone for 24 hours so it
  survives the confirmation).
- The Arabic wording, by a native reader: all the new sentences are in the app; say which ones sound wrong.

## Good to know

- **A second device.** The key lives only on devices. A colleague opens their invite link once on each device they use. A lead
  sees the shared case on a second device after their cases arrive there (Google Drive or a backup file); until then that device
  shows the "shared from another device" card.
- **Removing a colleague** stops new access. It cannot take back what they already saw or exported; the app says so. "Stop and
  share again with a new lock" is the strong version.
- **Stage and photo-group names** inside a shared case appear as the lead wrote them (the same as in the lead's own editor).

## Before launch (not needed for testing)

| Decision | What it means | Recommendation |
|---|---|---|
| Cloudflare plan | The free plan holds roughly 150 live shared cases and about 40 new ones a day; the paid plan (about 5 $ a month) removes that worry | Decide together when you set the launch date |
| Free shared cases (2) | A console number, changeable any day | Keep 2 until real numbers come in |
| Merge to `main` | Nothing is merged | After your test, say "merge" |

## Branches

`feat/team-contract`, `feat/team-api`, `feat/team-charge`, `feat/team-web-core`, `feat/team-web-ui`, `fix/team-screens-check`,
`fix/team-lead-locked`: all merged into `preview/next`, which is what the test site runs (build `968f6b7`). Database updates
0023 and 0024 are already applied to the test database.
