# Round 22 checklist

(Each builder of this round adds its own heading below.)

## Photo viewer

On the **test site** (casecapture.pro) and in the app's own preview of the web page. Nothing is on `main`. No database change. Use a case with a dozen
made-up photos, ideally with a hero photo, a few cover photos, photos under findings and photos on treatment steps. Pictures to look at first:
`docs/round-22-preview/viewer-*.png` (made-up tooth pictures only).

### Your test (about 10 minutes, on your phone)

1. **Photos go category by category.** Open the web page of a case, tap any photo, then swipe through them (or press the arrows on a computer). You first see all the
   face photos, then all the inside-the-mouth photos, then X-rays, and so on, each category together, until the last treatment photos. The hero photo and the cover photos
   are no longer at the front: each stands among the photos of its own category.
2. **The gallery has small headings.** Back on the page, the photo section now has a small grey heading per category ("Intraoral", "Panoramic (OPG)" ...) instead of one big
   mixed block of pictures.
3. **A row of small pictures under the tools.** While a photo is open, a row of small squares sits under the tool bar, one per photo, with a small label before the first
   photo of each category. The photo you are looking at has a coloured frame. Slide the row sideways with a finger; tap any small picture to jump to it.
4. **The row gets out of the way.** Zoom in on the photo: the row disappears. Pick the pen and start drawing: it disappears while you draw. Zoom back out (or the "fit" button): it returns.
   On a phone held sideways (very short screen) there is no row at all, on purpose, so the photo keeps its room.
5. **Zoomed in: pull past the edge.** Zoom in with two fingers and move the photo around: it moves freely and nothing else happens. When the photo is already at its bottom
   edge and you keep pushing your finger **up**, the photo follows you a little (like a rubber band); let go after a good long pull (about a finger's width) and the viewer **closes**.
   A short pull just springs back. At the left or right edge, a good long sideways pull moves to the **next / previous photo** (finger to the left = next, like when not zoomed).
6. **Two fingers never zoom the page.** With a photo open, pinch as hard as you like: only the photo zooms, never the whole page or the app around it. Close the photo: the page
   can be pinched as before. Try this on the shared link (`/s/...`) and on the preview inside the app.
7. **Arabic.** Open an Arabic case page: the row runs right to left, the labels are in Arabic, the tool bar stays as it is.

### Things to know

- Pictures in the row are the same pictures (nothing extra is stored or sent), so the page is no bigger than before.
- A web page file you saved earlier is a separate file and keeps working exactly as it did; only pages made from now on have the new viewer.
- The tool bar wraps to two lines on a narrow phone: the row follows it and the photo always stays clear of both.

## Recharge: settings to fill and what dry run shows

- Type your InstaPay phone number in the Owner Console under Settings, Payments, InstaPay ("InstaPay phone number"), then press Save: dentists see it with a Copy button, and the app uses it to recognise your name on their payment screenshot.
- Every payment request now shows in the "Automatic check" column what the automatic check would do, even while the switches for InstaPay and Vodafone Cash are still off ("Would approve" or "Would hold"); nothing is approved by itself until you turn dry run off and switch the method on.
- A dentist now sees only "Received, being checked" or "Approved"; the list of checks (and notes such as "this picture was sent before") is for you in the console only.
