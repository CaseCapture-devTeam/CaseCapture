# Instant updates (branch feat/instant-updates)

What changed, in plain words: the app no longer waits for a "calm moment" to update itself.

- **When you open the app**, before anything is drawn, it asks our server which version is live (it waits 1.5 seconds at most). If a newer version is out, you see the round "Updating to the latest version..." screen for a moment and the app opens already on the new version. If you are offline or the answer is slow, the app opens as it always did.
- **While the app is open**, the moment we publish a new version, your phone or computer switches to it at once, even if you are typing or in the middle of work. Just before, the app saves what you were doing (the open case, anything waiting to be sent, a patient page waiting for its update). You see the same "Updating..." screen for a second or two and land on the same page, at the same place.
- **A video or a set of files that was being made** when the switch happened is stopped. After the app comes back it tells you, in English or Arabic: "The app was updated while your video / files were being made. Tap to make it again." The button takes you back to the page where you started it.
- **Link pages** (a shared case, a patient page, an invitation, a doctor page) are never reloaded while someone is reading them. They get the new version the next time the app is opened.

## How to test (owner)

1. Open the test site on your phone and leave it open on a case. We publish a new build. Within about a minute (or when you switch back to the app) the "Updating to the latest version..." screen should appear by itself and the app should come back on the same case.
2. Close the app completely, we publish a new build, open the app again: the update screen shows first, then the app (never the old version first).
3. Start a case video, we publish: when the app comes back a message says the video was cut off, with "Make it again".
4. Open a patient page link on another phone while we publish: it must not reload by itself.
5. Switch the phone to airplane mode and open the app: it opens as before, with no update screen.
6. Arabic: repeat 1 and 3 with the app in Arabic (the screen and the message read right to left).

For the team (technical): the build now writes `version.json` (the live build id) next to the app; `public/_headers` keeps it `no-store`. The deploy script is unchanged: the build id still goes to both the app and the Worker.
