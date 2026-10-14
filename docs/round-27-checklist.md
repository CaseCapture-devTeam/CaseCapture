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

## Case video studio

There is now a **Video** tile on the Export page, next to PowerPoint, PDF and Web page. It is always there: you do not have to make the files first. It opens the studio (a full-screen sheet on a phone, a large window on a computer). The case menu still has "Make a case video" and opens the same studio.

In the studio, the preview at the top plays the real film as you change things. Under it:
- **Look:** the shape (Story, Square, Wide), four styles (each card has a small moving picture of how that style moves), five kinds of music (each has a 5 second taste) or no music, and the length (Short or Full story, with how many seconds your case makes).
- **Words:** what the video will say, chapter by chapter. Tap a line to change it, or switch it off. A line that would show the patient (name, age, date of birth, file number, phone) is refused with a plain message. Any part can be hidden and shown again. The closing card is always there.
- **Photos:** switch a photo off, drag photos into a new order (or use the three-dots menu: Move earlier, Move later), choose the cover and the before and after pair for the reveal.
- **Made with CaseCapture:** on by default. Switch it off and the studio says "+1 credit for this video". It is charged once when you make the video, and only once for that case: making a clean version of the same case again is free. The free first video does not cover it. On the sample case it is free.

Everything you choose is remembered for that case, also on your other devices, so reopening the studio shows the same thing. Nothing about the video goes to our server except the charge.

Then press **Make the video**: you see how many seconds are left and can cancel. When it is ready you can watch it, Save it or Share it, or press "Make another version" to come back with all your choices kept.

Pictures: `docs/round-27-preview/studio-*.png`.

**Test 4: find it and make a video (five minutes, on your phone).**
1. Open a case, go to Export. Without making any file, find the Video tile and tap it.
2. Play the preview, move the bar, try Square and Wide, then each of the four styles. The preview should change at once.
3. Tap the small play button next to two kinds of music to hear them. Choose one.
4. Make the video and save or share it. Check it matches what the preview showed.

**Test 5: your own words and photos (five minutes).**
1. Open the Words tab, open "Findings", change one line to your own words, switch another off.
2. Try to type the patient's name in a line. It should be refused and nothing should change.
3. Open the Photos tab, turn one photo off, move one photo later, choose another before or after for the reveal.
4. Close the studio and open it again from the Export page and from the case menu. Everything should still be as you left it.

**Test 6: removing the CaseCapture line (three minutes).**
1. In the Look tab, switch "Made with CaseCapture" off. It should say "+1 credit for this video", and the bar at the bottom should say what pays it.
2. Make the video. The closing card should have no CaseCapture line. Check your credits and the history: one extra "Case video without the CaseCapture line".
3. Open the studio again on the same case and make it again: it should say it is already paid for and cost nothing more.
4. With no credits left, the switch should say so, and the video should wait until you switch the line back on.

**Also check in Arabic:** the studio should read from right to left and every word should be Arabic.

**What to tell me:** is it easy to find, does the preview feel smooth on your phone, are the four look cards clear, are the words under each choice right, and is "+1 credit for this video" clear.

Technical notes for me: migration 0043 (kind `video_clean` in the charges table) must be applied to the test database before this works for a dentist who removes the line. Branch `feat/video-studio`, built on `feat/video-engine`.
