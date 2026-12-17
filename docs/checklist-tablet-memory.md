# Tablet memory fix (branch fix/tablet-memory) - test checklist

What was wrong: adding many photos at once made the tablet hold every photo in memory together, and the picture sorter loaded two heavy engines the moment the Photos step opened. The browser then closed the page without any warning (it looked like a crash and no report reached us). Pictures on Home could also show a white box or a thin strip.

## What to try on the tablet
1. Open a case, go to Photos, pick 15 to 20 photos from the gallery at once. The page must stay open, the counter must move one photo after another, and every photo must appear in the order you picked them.
2. Open the Photos step and just wait a minute. Nothing heavy should start by itself (the app should feel the same as before opening it).
3. After adding photos, the sorting still puts them in sensible groups (mouth, face, X-ray). On a small tablet the sorting uses the face finder and colours only, so a few more photos than before may wait in "Not sorted yet". That is expected.
4. Go to Home. The "Recent cases" pictures must show the whole photo, never a white box or a thin strip. After you edit a case they must not blink.
5. Close the app by swiping it away in the middle of adding photos, then open it again. About half a minute later the Console > Issues tab should show one new group "tab_reloaded" with the numbers (how long it ran, photos being added yes/no, memory). No names or photos are in it.
6. Open the app: the first screen should appear without a long wait on a slow network (the saved copy now opens after 1.2 seconds, not 3).

## For the team
- A picture repair that needs a reload now waits until you are on Home or the case list; it never reloads in the middle of a task.
- Drive restore refuses a thumbnail that arrived cut short and fetches it again later.
- Not done: a memory row in Settings > Sync details > "Test this device", and an automatic browser smoke test with capped memory (both need more than a small change).
