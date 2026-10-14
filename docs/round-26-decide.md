# Round 26: decision material

Everything here is made up: drawn pictures (the app's own "sample case" drawings), a made-up clinic and doctor, made-up numbers. No patient photo, no patient name, no real data.
All files are in `docs/round-26-preview/`. The prototype code (never to be merged) is on branch `docs/round-26-prototypes` under `apps/web/src/prototypes/` plus two small switches in `HomePage.tsx` and `Finance.tsx`.

---

## 1. Landing page motion ("show me first")

Open the real home page in three versions. In the pictures and videos the page is the real `/` (English). The address picks the option: `/?lp=1`, `/?lp=2`, `/?lp=3` (with the dev server running).

| Option | What it is | Frame strip, phone | Frame strip, PC | Recording, phone | Recording, PC |
|---|---|---|---|---|---|
| 1 Short film on top | The hero picture becomes a 25.5 s looping film of our own scenes (photos sort, diagnosis, plan, steps, exports, present, "Made in minutes"). Caption under it changes each beat; play / pause; 7 progress dots (tap one to jump). | `landing-opt1-frames-phone.png` | `landing-opt1-frames-pc.png` | `landing-opt1-phone.mp4` (30.7 s, 2.3 MB) | `landing-opt1-pc.mp4` (30.7 s, 1.3 MB) |
| 2 Motion while scrolling | Each section animates in when it enters the screen: steps draw in one by one, the four outputs fan out of a stack, specialty chips flow in, the privacy padlock closes. No film. | `landing-opt2-frames-phone.png` | `landing-opt2-frames-pc.png` | `landing-opt2-phone.mp4` (26.0 s, 4.0 MB) | `landing-opt2-pc.mp4` (26.2 s, 2.5 MB) |
| 3 Both | The film on top and the scroll motion below. | `landing-opt3-frames-phone.png` | `landing-opt3-frames-pc.png` | `landing-opt3-phone.mp4` (29.4 s, 4.2 MB) | `landing-opt3-pc.mp4` (29.7 s, 2.7 MB) |

Facts:
- The film re-uses six existing "How it works" scenes unchanged (1, 3, 4, 7, 8, 9) and one new closing card. Captions are the story's own scene titles; only the closing words "Made in minutes" and the film's button labels are new English text (not translated, Arabic not tried).
- On a phone the film sits right under the headline (the text and the "Start free" button move below it); on PC the layout is the page's own two columns.
- Reduced motion: the film starts paused and its scenes only fade; the scroll motion becomes a plain fade.
- The film stops by itself while it is off screen or the tab is hidden.
- Not measured: the extra download of the film (it re-uses the scenes file the sign-in screen already loads lazily), battery use, Arabic.
- Recording notes: the phone recordings are a 390 px wide screen scaled up 2x (text is softer than on a real phone).

Recommendation (coordinator): ____

---

## 2. Smarter Finance tab (pictures)

The real Owner Console Finance page with five new parts added, in the console's own look. The numbers agree with each other (October 2026, EGP): income 18,400 (plan 13,800 + pack 1,000 + top-ups 3,600), expenses 12,700 (server 1,900, marketing 5,400, payment fees 700, tools 4,700), profit 5,700, you keep 31 of every 100, 184 paying and 239 active dentists, 32 new payers.

| Picture | File |
|---|---|
| Decisions: 3 cards (price per case, monthly plan, free cases), each a reading + suggested number + reason + Propose | `finance-decisions-pc.png` |
| Approvals (owner only): a proposal opened (before / after, effect per month, start date "in 7 days", notice with switch and editable words, Approve and schedule / Reject), a scheduled change with Cancel, an applied one with Undo | `finance-approval-pc.png` |
| Unit economics: 8 tiles, each with an "i" (two shown open) | `finance-economics-pc.png` |
| Forecast and scenarios: 12 months with a range band, tabs "Today's prices" / "Price EGP 6", the month profit turns positive marked | `finance-forecast-pc.png` |
| Alerts and goals: 2 goals with progress, 2 warnings | `finance-alerts-pc.png` |
| One phone (390 px): Decisions, Approvals, Forecast side by side | `finance-phone.png` |
| Storyboard of the five, in order, five-word captions | `finance-storyboard.png` |

How the numbers fit (so the owner can check them):
- Income per paying dentist 100 EGP (18,400 / 184); cost per active dentist 7.95 EGP (1,900 / 239); gross margin 86 per 100 (after server and fees); 14.3 months a dentist stays (7 in 100 leave a month); lifetime value 1,227 EGP; cost to win one dentist 169 EGP (5,400 / 32); value against cost 7.3 : 1; 2.0 months to earn it back.
- Price card: at EGP 5 you keep 31 of 100; at EGP 6 (assuming 4 in 100 dentists leave) income 21,120 (+2,720), profit 8,400 (+2,700), keep 40; if 8 in 100 leave, profit +1,964 and keep 38.
- Forecast: starts from October, 30 new payers a month, 7 in 100 leave, plus planned costs of EGP 11,000 a month from November (a made-up support assistant and bigger server). Today's prices turn positive in March 2027; at EGP 6 in December 2026.

What is real and what is added:
- Real: the console frame, the tiles, month chart, lists, expenses, price helper, statement (the real page, fed with the made-up numbers through a faked API in the browser; no server or database was used).
- Added for the pictures: the five panels, as typed components (`apps/web/src/prototypes/finance/FinanceProto.tsx`, shown with `?fp=1`). They are static: the buttons do nothing.

Things the app does not know today (the pictures assume them, the owner would have to decide where they come from): the share of dentists who leave each month, trial-to-paying conversion (34 / 41 per 100 are invented), cases per dentist, planned costs, and how "income per case" maps to wallet price (5 EGP) and plans (a plan of 150 EGP is shown as 3.9 EGP a case).

Recommendation (coordinator): ____

---

## 3. Case video, two ways

Same made-up case (the drawn cosmetic sample), same story, same 22.4 s, 9:16: clinic intro, the problem with the BEFORE pictures, three findings, the plan, the steps with dates and during pictures, the AFTER pictures, a before / after wipe, the clinic card and "Made with CaseCapture". A soft music bed in both, synthesised (no downloaded music). No patient name anywhere.

| | Files |
|---|---|
| (a) Made on the device | `case-video-device.mp4`, `case-video-device-frames.png` |
| (b) Made the server way | `case-video-server.mp4`, `case-video-server-frames.png` |

Measured (this PC; "desktop Chrome" was Microsoft Edge 155, same engine, because Chrome itself is not installed):

| | (a) On the device | (b) Server way |
|---|---|---|
| How | Canvas drawing + Web Audio + the browser's `MediaRecorder` | A scripted page, one screenshot per frame, ffmpeg joins them with a synthesised music bed |
| Container / codec that came out | MP4, H.264 Baseline + AAC, natively (`video/mp4;codecs=avc1.42001f,mp4a.40.2`); nothing converted. Variable frame rate (about 27 per second) | MP4, H.264 High + AAC, constant 30 per second |
| Size of picture | 720 x 1280 | 1080 x 1920 |
| File size | 7.4 MB | 5.3 MB |
| Time to make it | 22.6 s in desktop Edge (0.2 s drawing the pictures + 22.3 s recording: it records in real time, it cannot go faster than the film) | 73.5 s on this PC (672 frames; 71.7 s of screenshots, the encoder keeps pace); the music took 1.4 s |
| With the CPU slowed 4x (stand-in for a mid phone) | 22.9 s; pictures took 1.0 s; slowest frame 260 ms; 25 frames per second came out (540 frames in 21.5 s); file 6.5 MB | not applicable |
| Looks | Clean and calm: cards, soft shadows, fades, the app's own font; text drawn on a canvas | Smoother and richer: serif headlines, word-by-word text, springy motion, slow camera moves on the pictures, a glint across the new smile, glass card on the clinic card |
| Works on any phone | Needs `MediaRecorder` with MP4 output: true for Chromium (Chrome, Edge, Android Chrome). Not tested on iPhone / Safari or on a real phone | Yes: the phone only asks for it and downloads the file |
| Works offline | Yes, once the app is open (all drawing and encoding happen on the device) | No: needs our machine |
| Privacy | The photos never leave the device | The patient's photos would have to reach our server readable: a new privacy exception (a fifth one in the Privacy page), plus storage, deletion and cost to run |
| Cost to us | None per video | Compute per video (73 s of this PC's time each) and a queue; not priced |

Not measured: a real phone, iPhone, battery, memory, a 4x-slower server run, Arabic text.

Recommendation (coordinator): ____
