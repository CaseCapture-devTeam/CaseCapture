# Round 22 checklist

(Each builder of this round adds its own heading below.)

## Faster sync through Google Drive

**What changed, in plain words.** Before, a change you made on one device took about half a minute to several minutes to show on your
other devices. It now takes seconds. Nothing about your privacy changes: your cases still travel only through your own Google Drive.
Our server is only told "case number X changed at time T" (a random code, never a name, a photo or a note).

- **Your change is sent sooner.** The app waits 1.5 seconds after your last change (4 seconds at most if you keep on editing) instead of
  5 seconds, and a change made while a send is running goes out right after it.
- **A small text change is one request to Google Drive.** Before it was three or more. The app trusts "the folder is still there" for
  3 minutes. A folder you delete by hand is noticed on the next check (within 3 minutes, at once on "Sync now" or when the app is opened).
- **The text arrives before the big pictures.** For a case with a new photo: the small preview picture goes first, then the case text,
  then the other devices are told, and only then the full-size picture. On your other device you will see the new text and the small
  preview within seconds; the full-size photo follows a little later (the app asks for it again by itself after 15 seconds, 45 seconds,
  2 minutes). A photo is never lost or taken for deleted because its big file is not there yet.
- **Your other device fetches only that case.** It does not list every case and does not read the library again. If anything is unclear
  (a brand-new case, a lot of cases at once, a file it cannot find) it simply does the full look, as before. The full look every few
  minutes is still there as the safety net.
- **An open case keeps its newer copy.** When you are typing in a case and a newer copy from the other device has to wait for a calm
  moment, the app keeps the copy it already downloaded (for 10 minutes) and puts it in when you pause, without downloading again. A case
  changed on both devices still waits for "Update now", and a deleted case still disappears at once.
- **Smaller fixes.** If another browser tab of yours is busy sending, the app tries again after 2 seconds (up to 3 times). Two devices
  that save at the same moment no longer miss each other. The line under "Keep my devices in step" now tells the truth: Standard checks
  when the app opens, about every 5 minutes while it is open, and at once when your other device saves.

**Test with two devices (for example your tablet and your phone), both with the app open and Google Drive connected:**

1. On the tablet open a case and change a word in a note (for example the doctor name). Wait about 5 seconds.
   On the phone the change should be there without touching anything. Try this three times.
2. On the tablet add a photo to a case. On the phone you should see the case and a small version of the photo within seconds. The
   full-size photo can take a little longer. Open the case on the phone after a minute: the photo is sharp.
3. Change two different cases at the same moment, one on each device. After a few seconds both changes are on both devices.
4. Open a case on the phone and type in it while you change the same case on the tablet. The phone keeps what you type; stop typing for
   two seconds and the tablet's change comes in. (If you changed the same case on both, the app still shows the "Update now" bar.)
5. Switch the phone's Wi-Fi off for a minute, change something on the tablet, switch Wi-Fi on. Within a few minutes the phone has it.

**Where to read the measured seconds:** Settings, Data, Sync details. On the device that RECEIVED the change, the line
**"Last change from another device"** says, for example, "on screen about 4.3 s after it was saved (through Google Drive)". Under it,
**"Requests in the last send"** says how many requests the last upload to Google Drive made (a small text change should say 1).
The "Copy details" button puts the same two lines in the text you can send me. The two clocks may differ a little, so the number is
"about", and it is never negative.

**Things I could not check without your real Google Drive:** the real speed of Google Drive (I measured the number of requests, not
the seconds), and the real phone with a real tab in the background. Please tell me the seconds you see on Sync details after a few
tries on your own devices.
