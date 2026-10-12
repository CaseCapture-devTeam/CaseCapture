# Round 21 checklist: the live line (server side)

- **What it is:** a private, always-open line between your devices and our server, so a change on one device (a setting, a payment approved, a colleague's note, a Google Drive backup) reaches your other devices in under a second instead of 20 to 40 seconds. It carries only the name of what changed (for example "your preferences") and the time. Never a case, a name, a photo or a note.
- **Not visible yet:** this is the server half only. Nothing changes on your screens until the app half lands; the 20-second check keeps working as before until then.
- **Cost rule:** one open line per device (at most 12 per account), and an idle line costs nothing because the server part sleeps between messages. Once the app half is in, the 20-second asking becomes a rare safety check (every 5 minutes) while the line is open.
