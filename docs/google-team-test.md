# The Google sharing test (10 minutes)

**What this decides.** Team cases need a place to keep the shared case. You prefer the lead dentist's own Google Drive (a folder shared by link), because then patient data never reaches our server. Whether Google lets that work with the narrow permission our app uses (`drive.file`) can only be found out with two real Google accounts. This test finds out.

**You need:** two Google accounts (call them **A** and **B**), two CaseCapture accounts, and two browsers (or a browser and a phone). The team switch must be on for your account (Owner Console > Settings > Features > Team cases), and Google Drive connected on **both** (Settings > Data).

**Where:** Settings > Data > "Team sharing test" (the link only appears with the switch on and Drive connected). Nothing runs by itself. Each step has a **Run** button and says **Passed**, **Failed** or **Skipped**, with the raw HTTP number and Google's reason word. Only a small test folder is made (no patient data) and the last step removes it.

## The six steps

| # | Where | What to click | What it checks |
|---|---|---|---|
| 1 | Browser 1, account **A** | **Run**. Copy the folder id it shows. | The app can make a folder, a `journal/` subfolder and a tiny `case.json` in A's Drive. Pass = three green lines. |
| 2 | Browser 1, account **A** | **Run**. | "Anyone with the link" can now read that folder. Pass = it says the link gives *reader*. |
| 3 | Browser 2, account **B** | Sign in to CaseCapture with the second account, connect the second Google account, open this same page, paste the folder id, **Run**. | **The key question.** Can B open the folder, list it and download `case.json` with only the link? Pass = three green lines. |
| 4 | Browser 2 | **Run**. | Reading with no account at all. Needs an API key, which the app does not have, so it is always **Skipped**. This is fine and does not change the decision. |
| 5 | A, then B | On A: **Make it editable**. On B: **Upload as the other account**. | Can a colleague **write** their own journal file into the folder? Pass = both say Passed. |
| 6 | Browser 1, account **A** | **Run**. | Cleans up: switches the link off and moves the test folder to the Drive bin. |

## What the result decides

| Result | What it means for the business | Decision |
|---|---|---|
| **Step 3 and step 5 pass** | A colleague with the link can read and write inside the lead's Drive folder. No patient data touches our server, and nothing extra to host or pay for. | Build Drive-based team sharing. Only the storage part is missing in the app. |
| **Step 3 fails** (usually 404 `notFound`) | Google hides a folder from our app unless that account created it. B cannot even open A's folder. | Use the fallback: an **encrypted copy on our server** that we cannot read (the key stays in the link), like "Share a link" today. Small hosting cost, still private. |
| **Step 3 passes, step 5 fails** (usually 403) | Colleagues can read but not write. Fine for watching, not for ticking steps and commenting. | Fallback for writing only (encrypted on our server), or readers-only on Drive. Ask your developer. |
| **Step 1 or 2 fails** | A problem on account A's side (Drive full, a company policy that forbids link sharing). | Try another account A. If it is the same everywhere, treat it like a failed step 3. |

**If a step says "no answer (offline)" or "Google Drive is not connected":** check the internet or reconnect Drive in Settings > Data, then run that step again. Steps can be repeated.

Please send your developer the six result lines (or a screenshot of the page) from both browsers.
