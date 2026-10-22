# Patient page: tips that tell the truth, one language at a time (branch fix/patient-page-truth)

What was wrong (from the owner's screenshots): a non-extraction orthodontic case showed "Care after tooth removal · Day 1"; the step "لا حاجة لخلع أي سن" showed a "for <whole sentence>" line; English ceph problem names appeared inside the Arabic page's "لعلاج …" line.

## What changed
- The app now understands "no": "Non-extraction", "No extraction needed", "Without extraction", "لا حاجة لخلع أي سن", "بدون قلع" are not an extraction.
- A step that only plans, decides, asks or looks again (Implant planning, Extraction space closure, Root canal consultation, استشارة علاج العصب, تخطيط زراعة, Post-op review) gets no care after it and is not described as the surgery.
- "Removal of attachments", "Impacted canine exposure" and root planing (تنظيف الجذور) are no longer read as extraction / root canal.
- Track, step "…" menu, new line "Care after this step…": Automatic / Tooth removal / Implant / Root canal / No care. It wins over the app's reading of the name, follows the step when it is renamed or moved, and syncs between devices (a new optional field in the case's journey; older app versions simply ignore it).
- The plan line "Extraction" no longer links itself to a step called "Non-extraction".
- The line "for <problem>" under a step is now SHORT ("Flat jaw angle", not the whole sentence) and always in the page language. A problem with nothing in the page's language is left out of the line instead of being printed in English on the Arabic page.
- Plain words (EN + AR) and short names for every problem the cephalometric and orthodontic analyses can suggest (Proclined upper incisors, Acute nasolabial angle, Protrusive lips, Class II molar relationship ...).

## Test on your phone
1. Open an orthodontic case with a "Non-extraction" plan, tick a step called "Non-extraction": the patient page must show NO "care after tooth removal".
2. Add a step "Extractions", tick it: the care card appears. Open its "…" menu, choose "Care after this step…" and pick "No care": the card goes. Pick "Automatic": it comes back.
3. Open the same step on a second device: the choice is there too.
4. Switch on "Show what each step is for" on a case with a ceph reading (for example a low FMA), open the Arabic page: the line under the step is short and Arabic ("لعلاج انحدار قليل للفك السفلي"), no English words.
5. Check a step called "Implant planning" or "استشارة علاج العصب": no aftercare card after ticking it.
