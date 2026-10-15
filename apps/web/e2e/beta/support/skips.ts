/** Playwright's WebKit for Windows cannot keep any file (Blob) in IndexedDB at all (a one-line probe fails the same way), so no photo can be stored there. Real Safari can. */
export const NO_BLOBS = "Playwright's WebKit on Windows cannot store files in IndexedDB (not an app problem): the photo journeys run on Chromium and Pixel 7 only.";
