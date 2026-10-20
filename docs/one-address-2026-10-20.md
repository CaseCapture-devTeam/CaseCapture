# One address only: casecapture.pro (2026-10-20)

## Why the notification opened the old address

Your browser keeps everything **per address**: the cases on the device, the Google Drive sign-in, and the permission and registration for
phone notifications. CaseCapture answers at two addresses: `casecapture.pro` (the real one) and the free working address of the hosting
service (the one ending in `.pages.dev`, plus one extra address for every publish). On the devices where you had opened the app on the
free address, the notifications were registered **there**. A notification opens "a place inside the app", and the phone resolved that place
against the address that registered it. So a tap opened the old address.

## What is fixed now

| Where | What changed |
|---|---|
| Notifications | A tap always opens `https://casecapture.pro/...`, even if the notification was registered on another address (patient notifications too, with their key). |
| Devices on the old address | The app does not start there any more. It shows "Moving to casecapture.pro…" and moves the device by itself (see below). |
| Links, e-mails, QR codes, files | They already used casecapture.pro; the server setting for the web address is now casecapture.pro too (production and test copy). |
| A guard in the tests | A test fails if any code that makes links or words for people contains an old-address name. Only the three small files that *recognise* an old address may name one. |

## What happens on each of your devices, the first time

Open the app on the device as usual (any bookmark or home-screen icon that still points to the old address will do). The device then:

1. **Looks at what is only on this device** (cases or pictures not yet in your Google Drive, team notes waiting to be sent, usage numbers, problem
   reports). It only reads; it deletes nothing.
2. **If something is waiting and the phone is online**, it sends it first (your team notes, then one Google Drive pass), for at most 60 seconds,
   and shows what it is doing.
3. **If something could not be sent** (no internet, Drive not connected, an error) it stops and asks you: **Save a backup file first**,
   **Try sending again** (online only), or **Move anyway**. It never moves on its own while work is only on the device.
4. It switches off notifications on the old address (the phone and your account both forget that registration) and removes the old address's
   background workers.
5. It opens the **same page** on `casecapture.pro` (the key of a shared link, patient page or invitation is kept).

A device with nothing saved on it, or a shared/patient/invitation link, moves at once.

### On casecapture.pro afterwards

- Sign in again, and press **Connect Google Drive** once: this is a new address for the browser, so the sign-in and the Drive connection are not
  carried over. Your cases come back from Drive.
- **The first notification after the move may need the app opened once on casecapture.pro.** The app turns notifications on by itself when this
  address already has the browser's permission. If the browser asks again (permission is also kept per address), allow it once.
- If you chose **Move anyway** with work still only on the device: that work stays on the device under the old address and will not show on
  casecapture.pro. Prefer **Save a backup file first**, then open it on casecapture.pro in Settings (restore from a backup file).

## Later: send every old-address visit to casecapture.pro

When **all** your devices (and any dentist who was testing) have moved, you can ask Cloudflare to send every visit to the free address straight to
casecapture.pro (a redirect rule on the Pages project). Do it only after everyone has moved: a device that never got to run the move screen would
otherwise jump over the check for unsent work.

## For the record (technical)

- `apps/web/src/app/oneAddress.ts` (still the first import of `main.tsx`) starts the move on any `*.pages.dev` / `*.workers.dev` host; `main.tsx` then starts nothing else.
- Logic and tests: `apps/web/src/app/moveToMain.ts`; screen (EN/AR, light/dark, no outside files): `moveView.ts`; sending and backup file: `moveSend.ts`.
- `push-sw.js` builds the full address from `MAIN_ORIGIN`.
- The move needs no cross-origin allowance: the old address calls its own `/v1/...` through the hosting service, so the server's CORS list names only casecapture.pro.
- Proof in a real browser: `npx playwright test -c apps/web/e2e/one-address.config.ts` (from `apps/web`: `-c e2e/one-address.config.ts`). 127.0.0.1 stands in for the old address and localhost for the main one (a test-only build setting in `testHosts.ts`; a real build never has it). It proves: nothing unsent moves at once keeping path, query and `#key` (link pages too); an unsent case is sent to a made-up Google Drive and then the device moves; when it cannot be sent the screen offers a real backup download and waits; the old address's background worker is removed; a notification tap from a worker on the old address opens the main address.
