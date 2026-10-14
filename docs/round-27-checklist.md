# Round 27: owner's test checklist

## Case video: smoother and the whole story

What changed, in plain words: the case video is now made by a new engine. Before, the phone or computer drew the film while it recorded it, so if it was busy a frame could be late and the motion looked a little jumpy. Now every picture of the film is drawn at its exact moment, 30 for every second, and handed to the video maker one by one, so the motion is even. On Chrome, Edge and Safari it is also made faster than it plays (a 30 second film takes about 10 to 15 seconds).

Pictures are never cut any more. A photo is always shown whole, with a soft blurred copy of itself behind it, so an X-ray, a tall face photo and a wide smile photo each show everything. The slow zoom moves only a little (at most 6 per cent) and never reaches the edge of the picture.

The film can now tell the whole case: every step you ticked with its day and month, the first pictures (smile, profile, bite, gums, X-rays, depending on the specialty), the photos you linked to findings and to steps, all your before and after photos, then the before and after slide and your clinic card. It has two lengths: short (about 30 seconds of the best moments) and full (up to 90 seconds). Your own typed words are used too (a line that contains the patient's name, phone number, file number or date of birth is left out, as everywhere else).

Each specialty tells its story its own way (an orthodontic film opens with the smile, profile and bite; a root canal film opens with the X-ray; a gum film looks at the gums first; a cosmetic film opens with the smile), with chapter titles in warm plain words in English and Arabic.

There are four looks (Clean clinical, Bold social, Elegant dark, Warm for patients) and five kinds of music (calm, uplifting, cinematic, energetic, or none). All of it is made on your device: no photo, no text and no video goes to our server.

This is the engine only. The screen where you pick the look, the length and the music, and read and edit "What the video will say", is the next piece. Until it lands, the video card on the Export page keeps working as before and simply makes a short, clean, calm story with the new engine.

Pictures and sample videos: `docs/round-27-preview/` (one full video for each look, one in Arabic, one square, and a 5 second preview of each music). The numbers are in `docs/round-27-preview/video-measurements.md`. The clinic names in the samples are made up.

**Test 1: the same video card, now with the new engine (three minutes).**
1. Open any case that has a before and an after photo, go to Export, and press "Make the video" (Story shape, music on).
2. Watch it in the player: the motion should be smooth, every photo should be whole (nothing cut off), and the music should be soft.
3. Make it again with "Soft music" off: the video should be silent.
4. Press Save or Share and play the file in your phone's gallery or WhatsApp.

**Test 2: your own words and every step (three minutes).**
1. Take a case with several ticked steps, one of them typed by you (not from the suggestions).
2. Make the video. The film is short, so it shows three key steps. (The full length with every step comes with the next screen; you can look at the full sample videos now.)
3. A typed step should appear as you typed it. If you type a patient's name into a step, that step should not appear in the film.

**Test 3: the sample videos (ten minutes, on your phone or computer).**
1. Open the six videos in `docs/round-27-preview/`. For each, tell me: is the motion smooth, are all photos whole, is the text easy to read, do the words sound right.
2. Listen to the five music files. Which moods do you want to keep?
3. Look at the Arabic one: it should read from right to left, with the Arabic words in the right order.

**What to tell me:** which look and music you like for which kind of dentist, anything that looks cut, jumpy or hard to read, and any wording you would change.

Nothing here is on `main`. Branch `feat/video-engine`.
