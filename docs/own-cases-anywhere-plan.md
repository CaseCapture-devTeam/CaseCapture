# Plan for your decision: your own cases on any device, with only your e-mail and password

Written 2026-10-08 while you were away. **Nothing is built.** When you are back I will ask the decisions at the end with pop-ups.

## What you asked for

"If we open the account from any device, the user can see all of his cases anywhere."

Today that is true only for cases **shared with you**: they follow your account through the password lock built in round 4. Your
**own** cases still travel through your Google Drive. A new phone with no Google Drive connected starts empty.

## The idea in one line

Every case gets a locked (encrypted) copy on our server. The lock opens only with your password, so a new device shows all your cases
right after you log in. We still cannot read them.

## How it works (plain words)

1. **The lock you already have.** The account lock from round 4 is a key made from your password. Only that key can open it.
2. **One small key per case.** The case and its photos are locked on your device with their own key. That case key is then put inside your
   account lock. Our server only ever receives locked boxes.
3. **A new phone.** You log in. Your password opens your account lock on the phone, which opens each case's key. The cases download and
   appear, with the newest first. Photos follow in the background.
4. **Every change syncs.** Edits go up within seconds when you are online, and other devices pick them up through the 20-second "anything
   changed?" check the app already runs.
5. **Google Drive stays optional**, for dentists who also want their own copy in their own Google account.

## What it costs (Cloudflare R2 storage, prices checked 2026-10-08)

| Item | Price |
|---|---|
| Storage | $0.015 per GB per month (the first 10 GB free each month) |
| Uploads (each photo or case file saved) | $4.50 per million (the first 1 million free each month) |
| Downloads | $0.36 per million (the first 10 million free each month) |
| Data going out to phones | free |

**How big is a case?** About 30 photos plus the case file.

| Photo size kept on our server | One case | 100 cases (one busy dentist) | 1,000 dentists × 100 cases | Storage cost for those 1,000 dentists |
|---|---|---|---|---|
| **1600 px**, as shared cases use (sharp on any screen and fine for slides) | ≈ 9 MB | ≈ 0.9 GB | ≈ 900 GB | **≈ $13.50 a month** (≈ 680 EGP) |
| **2560 px**, the full export quality | ≈ 30 MB | ≈ 3 GB | ≈ 3 TB | **≈ $45 a month** (≈ 2,250 EGP) |

- Uploads: 1,000 dentists making 20 new cases a month ≈ 620,000 uploads, which is inside the free million. Above that it is about $3 per
  extra 620,000.
- A new phone downloading 100 cases ≈ 3,100 downloads, which costs practically nothing.
- The free 10 GB covers about the first 1,100 cases at 1600 px, so the test period costs nothing.
- The Cloudflare Workers paid plan ($5 a month) was already expected before launch for shared cases. This uses the same plan.

The EGP figures use about 50 EGP per dollar; the rate changes. Either way the cost per dentist is far below one credit (one case export).

## What changes in our privacy promise

Today it reads: "Patient data never goes to our server in readable form; only to the dentist's device and their own Google Drive."
It would become: "Your cases are kept on our server **locked with your password**. We cannot open them. Only your devices can."

This is the same kind of promise as shared cases and the WhatsApp-style lock. The wording in the app, the Privacy page and the project
rules would change once you approve.

## The one hard trade-off: a forgotten password

Because only your password opens the lock, we cannot open it for you.

| If the dentist forgets the password… | What happens |
|---|---|
| …and still has a phone or PC that is logged in | Nothing is lost. After a password reset, that device locks everything again with the new password. |
| …and has no logged-in device left | The locked copies on our server cannot be opened. For that case there is a **recovery code**: 12 words shown once when the lock is made, for the dentist to save or print. |
| …and has neither | The cases are lost, unless Google Drive was also connected. |

The alternative is for **us** to keep a spare key. That makes "we cannot read your cases" untrue. I do not recommend it.

## Size of the work

About four building pieces:

1. A new database table (migration 0027).
2. The R2 storage bucket. Creating it on your Cloudflare account needs your OK.
3. The sync engine on the device.
4. The new-device and welcome-back screens, which already exist for Google Drive and would be reused.

That is about one to two rounds, tested on the test site first as always.

## Decisions I will ask you (pop-ups) when you are back

1. **Build it?** Locked copy on our server for everyone, or only on paid plans (the trial stays on the device), or not now.
2. **Photo size on our server**: 1600 px (recommended: cheaper and sharp) or full 2560 px.
3. **Forgotten password**: recovery code (recommended) or we keep a spare key (breaks "we cannot read it").
4. **Google Drive**: keep it as an optional extra copy (recommended), or remove it later to keep the app simpler.
5. **Creating the storage bucket on your Cloudflare account**: may I do it, or will you?

Source for prices: Cloudflare R2 pricing page (developers.cloudflare.com/r2/pricing).
