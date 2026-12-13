# Round 37: the app reports its own troubles, and the console groups them (branch `feat/issues-core`)

Why: until now a problem on a dentist's phone reached us only when he pasted the Sync details. Beta dentists never will. Now the app tells us by itself (slow or failed syncs, a broken
screen, a failed update, a video that could not be made, pictures that cannot be read, and the dentist's own "Report a problem"), the console groups and counts them, and a new
overview says WHERE it is worst (which internet provider, region, data center, device, system, browser, kind of request).

Pictures: `docs/round-37-preview/` (console on a PC 1280 wide in English; Sync details and Settings on a phone 390 wide, Arabic and English).

**Nothing was applied or published.** The database change is migration `0046_issues_reports`; it must be applied to the TEST database before the new server is published (the old
server keeps working on the new database; the new one needs the migration first).

## What the dentist sees

- **Settings > Data > Privacy**: a switch "Send problem reports", **on by default**, with plain words about what goes (numbers, kinds of problem, the app's own error words, device type,
  app version) and what never does (a patient's name, a photo, a case, your Google e-mail, a password). Off means nothing is collected, not even on the device. It follows the account.
- **Settings > Report a problem** (a card under the support card): a few words; before it is sent the dentist sees exactly what goes (the note, the device words, the app version, the
  readings of the last sync, with a "show the exact readings" fold). It works even when the switch is off. With no internet it is kept on the device and sent later.
- **Sync details** now has, under each sync pass, a **table of its requests**: the kind, the status number, the answer in short words ("Rate limited", "Sign-in expired", "Timed out",
  "No connection", "Google problem", "Our server problem"...), the time, the size, our own error code, and "tried again after ..." with the reason. Failed ones come first, then the
  slowest. "Copy details" holds the same as text. Also two new rows: "Last report sent" and whether problem reports are on. And the "other" tables of the storage time are named.
- The **first look at Google after an update waits a random 0 to 20 seconds** on each device, so three of your devices never ask Google in the same second. A hiccup in the folder
  check no longer stops the first pass from sending the waiting text.

## What you see in the console (Owner and Manager): the new tab **Issues** (Admin group)

1. **Overview analysis** (top): failure rate and slow-request rate with the change against the period before (7 or 30 days), requests counted, devices reporting; the sentence
   **"Where is it worst?"** (for example: "Failures are 5.1x higher on Vodafone Egypt (AS36935) than everywhere else (10% against 2.1%), mostly Timed out on upload requests, since
   build 3b1d8cd8"); response time by kind of request (typical and slow end); and tables by **internet provider, region, data center, device type, system, browser, status or
   reason**. Every row opens the matching reports and dentists.
2. **Four tiles** (new groups, dentists affected, most reports from which device type, reports today), **filters** (kind, status, device type, period, search) and the **grouped
   table**: one line per kind of problem with dentists, devices, reports, first and last seen, last build and status.
3. A **drawer per group**: the plain-words table (what happened, the likely cause, what to do), an example report drawn like Sync details (steps and the request table), the newest
   reports with the dentist, device and network, and your **status** (New, Watching, Fixed), **the build it was fixed in** and a **note**. A group marked Fixed that comes back on a
   **newer build opens again by itself** ("Came back on a newer build").
4. **Download CSV** of the reports (no readings, no address).
5. The **Sunday e-mail** to the owner has a new "Issues" line: how many new problem groups this week and the three that reached the most dentists.

## Test on your devices

1. Open Settings > Data on your phone: you should see the **Privacy** card with the switch ON. Turn it off, then on: the line under it changes ("nothing is collected" / "you can turn it off any time"). Open it on a second device: it follows.
2. Settings > **Report a problem**: type a few words, read "What will be sent", press **Send report**. You should see "Thank you. Your report was sent." Try it with Wi-Fi off: "Saved on this device..."; turn Wi-Fi on and it goes by itself within a minute or so.
3. Settings > Data > **Sync details**: press **Sync now**, then look at the newest pass: a table "Requests of this pass". Press **Copy details** and paste it somewhere: the same requests as text. The line "Last report sent" shows after a report went.
4. Arabic: the same screens read right to left; status numbers stay left to right.
5. In the console, open **Admin > Issues**. At first (before any device has sent anything) the overview says "No request totals yet". After a day of normal use on a few devices it fills.
6. Press Open on a group, change the status to **Watching**, then **Fixed**, write a note, **Save**; the table shows the new status.
7. Console on a phone: the groups are cards; the analysis tables scroll sideways inside their frame, not the page.
8. Light and dark: both read well.

## For me, when it goes to the test site (not done)

- Apply migration 0046 to the TEST database, then publish. Check one throwaway account: a slow pass or a failed video shows as a group within a minute; with the switch off nothing arrives; "Report a problem" shows the note in the drawer.
- Paste the paragraph `docs/privacy-issue-reports-paragraph.md` (English and Arabic) into Settings > Legal.

## Known limits (honest)

- **Time to first byte** is not shown separately: for our server and for Google the browser hands over the answer once the first part arrives, so the time in the table IS the time to that moment; for a big download the body can take longer after it.
- A message the app wrote itself could in theory hold a patient's name if some code put it there. The scrub masks e-mails, addresses, long numbers, ids, keys, quoted text that is not a plain word of code, and Arabic text; the codes in a report (error kinds, our error code) must look like a code or they become "other". Reports carry no case, photo, name or note except the dentist's own typed note, which they see before sending.
- The server removes what the app should have removed (it masks again), instead of refusing the whole report, so a bug in the app never costs the report.
- The **rate** and the **response times** come from the day's request totals each device sends (counts per kind, a time histogram, failures by status), so they count the good requests too. A device sends its totals when it has something to say, or at most every 30 minutes; its network facts are those of the request that carried the totals, so a phone that moved between Wi-Fi and mobile data in one day is counted under the last one.
- Percentiles (typical, slow end) come from time buckets, so they are near, not exact.
- The queue of waiting reports lives in the device's small settings table (kv), not in a new table, so no on-device database change was needed. At most 30 waiting, none older than 7 days.
- Fixed in build: build ids are ordered by the time inside them ("sha-time"); a build without a time (development) never re-opens a group.
