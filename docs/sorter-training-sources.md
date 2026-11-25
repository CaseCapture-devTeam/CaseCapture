# Photo sorter: training sources and how the student is made

The photo sorter's small "student" brain (`apps/web/src/features/photos/sorter/brain.json`) is trained by the GitHub job
`.github/workflows/sorter-train.yml`, never on a dentist's device. Pictures are used only to make numbers (the same
fingerprint and measurements the app makes on the device); no picture is ever shipped in the app.

| Set | What | Licence | Used as |
| --- | --- | --- | --- |
| MIO, My Intraoral Images — Zenodo [10.5281/zenodo.22047269](https://zenodo.org/records/22047269) | intraoral clinical photographs | CC BY 4.0 | `intra` |
| Aariz — Figshare [10.6084/m9.figshare.27986417](https://figshare.com/articles/dataset/27986417) | lateral cephalograms | CC BY 4.0 | `ceph` |
| FairFace — [github.com/joojs/fairface](https://github.com/joojs/fairface) (Kärkkäinen and Joo, WACV 2021) | face photographs, all ages and skin tones | CC BY 4.0 | `face` |

Not used (licence does not allow commercial use, or is unclear): DENTEX (CC BY-NC-SA), Teeth3DS (licence "Other"),
several CC BY-NC / NC-ND intraoral sets. Panoramic X-rays and intraoral scans keep the app's own rules until a licensed set exists.

## Trust gate
`scripts/train-sorter.mjs` holds back whole groups the student never trains on, picks the confidence line at which it is
"confidently wrong" on at most 1% of them, and writes a brain only when, above that line, it is right on at least 97% and
answers at least 70% by itself. Below the line the app asks the dentist with one tap.
