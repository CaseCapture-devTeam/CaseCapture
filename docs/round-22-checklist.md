# Round 22 checklist

## Patient page: each photo with its problem

On the **test site**. Nothing is on `main`. No database change. Use a made-up case.

What changed: on the patient's page, a photo you linked to a problem (a tooth finding, a typed problem, a key finding) now shows
**directly under that problem's words**, not in a big group at the top. Photos linked to nothing (smile, front view, X-rays) stay in the
group at the top, and photos of a treatment step stay under their step. Nothing is shown twice in "What we found".

Two pictures to choose from (in `docs/round-22-preview/`):

- **Picture A (this is what the page does now):** the top group holds only the photos linked to no problem and no step. A linked photo is
  with its problem. `patient-beside-A-phone.png`, `patient-beside-A-ar-phone.png` (Arabic), `patient-beside-A-pc.png` (computer).
- **Picture B (only a picture, not on the page):** the top group holds every photo you ticked, and the linked ones are also under their
  problem (so they appear twice). `patient-beside-B-phone.png`.
  Tell me "A" or "B". If B, it is one switch in the build, no redesign.

Checks:

1. Link two photos to a tooth finding, one photo to a problem you typed (no tooth), three photos to a key finding you typed, and tick them all.
   Open the patient page: each problem is followed by its own photos. One photo is wide, two sit side by side, three or more go two to a row.
2. A problem with no photo stays a plain bullet. The order of the problems is the order of your list (a problem is not moved up because it has photos).
3. A key finding you typed that is not in the problem list now has its own line (so its photo has somewhere to sit). You can reword it in
   "What the patient will read" like any other line.
4. A photo taken for one tooth of a problem on several teeth has that tooth's name under it. A photo of a problem on one tooth has no name.
5. Tap a photo whose tooth has a "Your mouth" story: it opens that story, where the photo is big. A photo with no story is just a picture.
6. Photos linked to nothing (and the before / after pair) are still at the top of "What we found". Photos on a step are under the step only.
7. In the dialog, the words under a photo now say the truth: "With: Caries · deep: 16" for a linked photo, "Step: Extractions (before)" for a step photo,
   nothing for a photo linked to nothing.
8. Switch the page to Arabic and look again (right to left). Switch the mouth map off: the photos are still under their problems.
9. Tick many photos: the page still sends. If it is too big, unlinked photos are left out first, then linked ones; a photo left out disappears from every place at once.
