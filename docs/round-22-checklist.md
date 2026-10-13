
# Orthodontics: ceph first, filled by itself, records in steps

On the **test site**, nothing on `main`. No database change. Open an Orthodontics case, go to **Diagnose**.

## Your test (about 10 minutes)

1. **The order.** In Records the tools now run: Tooth chart, **Cephalometric analysis**, **Orthodontic analysis**, Case complexity. The same order is used for the problems list order and the export slides.
   - If you had *never* reordered the orthodontic tools (in the console content or in your own template) they switch by themselves, once. If you had reordered them, nothing moves.
2. **Type a few numbers** in the Cephalometric analysis (for example SNA 86, SNB 78, FMA 33, U1-SN 112, IMPA 96, lower lip to E-line 1.5, angle of convexity 11).
3. **Open the Orthodontic analysis.** The first group, **From the cephalogram**, has six rows filled by themselves (skeletal class, vertical pattern, upper and lower incisors, lips, profile). Each shows a dashed, light choice, a small **From ceph** label and the reason ("ANB 8°: Skeletal Class II"). Nothing is saved yet.
4. **Make one your own.** Tap any choice (even the light one): it turns solid and is saved as yours. Change a ceph number so the cephalogram now says something else: your choice stays, and a quiet line says "ceph: ..." with a button **Use ceph value** that takes it back.
5. **Fill the rest yourself** (molar relationship, overjet and so on) as before.
6. **Export.** The six rows print their value with no "from ceph" words. If only the cephalogram has numbers and you wrote nothing in the Orthodontic analysis, that analysis gets no slide of its own.
7. **Clear Aligners.** The same six rows are there but stay empty (that specialty has no cephalogram).

## The Records as steps: three looks to choose from (pictures in `docs/round-22-preview/`)

- **A (built, this is what you see in the app):** numbered list; the circle shows the step number, a **tick** once the tool has something you recorded, a dashed circle with "6 from ceph" when it only has values taken from the cephalogram. A **Next: ...** button at the foot of each open tool closes it, opens the next and takes you to it; after the last one it says **Next: Diagnosis** and leads to the problems. On opening, the first tool you have not filled is open. Pictures: `records-A-phone.png`, `records-A-pc.png`.
- **B (picture only):** the same rows joined by a vertical line with the current step highlighted. `records-B-phone.png`.
- **C (picture only):** one tool at a time under a strip of steps, with Back / Next. `records-C-phone.png`.
- Also pictures of the new group: `ortho-from-ceph-phone.png` and `ortho-from-ceph-ar-phone.png` (Arabic).
- Tell me A, B or C. Only A is built.

## Please check (clinical directions)

The mapping and its order are listed as review questions in `docs/clinical-norms.md` (Orthodontic analysis). Limits are the cephalometric tool's own norms (and your template's edited norms, if you changed them).

- Skeletal class: the class you confirmed in ceph, else ANB (above = Class II, below = Class III). Wits is not used here.
- Vertical pattern: FMA, else SN-MP (above = high angle, below = low angle).
- Upper incisors: U1-SN, else U1-NA (above = proclined). Lower incisors: IMPA, else L1-NB (above = proclined).
- Lips: lower lip to the E-line, else upper lip (in front = protrusive). Ricketts' values are adult values, so a child may read as "protrusive" more easily.
- Profile: angle of convexity N-A-Pog (above = convex, below = concave).

## Small things to know

- The last button says "Next: Diagnosis" as you asked; the card it leads to is called "Problems".
- An app that is not updated yet (an old installed copy) will ignore a newly published content version until it updates; the new app reads such versions.
