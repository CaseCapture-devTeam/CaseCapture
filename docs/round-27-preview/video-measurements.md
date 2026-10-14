# Case video engine: measurements

Made on the dev machine with the engine from branch `feat/video-engine`, in Microsoft Edge 155 (headless), through the real app code (`makeVideoOfCase`) on the app's drawn sample cases (no real patient). Every film is 30 frames a second, H.264 + AAC in an MP4. Frame counts and the gaps between frames were read back from the finished files with `ffprobe`.

## The six sample videos (WebCodecs path)

| File | Specialty, look, music | Shape and length | Frames expected / drawn / encoded / in file | Gap between frames | Time to make (prepare + encode = total) | Size | Slowest frame to draw |
|---|---|---|---|---|---|---|---|
| `video-style-clean-ortho.mp4` | Orthodontics, Clean clinical, calm | 9:16, 57.7 s | 1731 / 1731 / 1731 / 1731 | 33.33 ms, always | 5.0 s + 21.7 s = 26.8 s | 9.7 MB | 25 ms |
| `video-style-bold-cosmetic.mp4` | Cosmetic, Bold social, energetic | 9:16, 46.0 s | 1381 / 1381 / 1381 / 1381 | 33.33 ms, always | 4.6 s + 17.0 s = 21.7 s | 8.3 MB | 34 ms |
| `video-style-elegant-implant.mp4` | Implant, Elegant dark, cinematic | 9:16, 68.5 s | 2056 / 2056 / 2056 / 2056 | 33.33 ms, always | 4.3 s + 25.2 s = 29.5 s | 9.5 MB | 20 ms |
| `video-style-warm-pedo.mp4` | Pedodontics, Warm for patients, uplifting | 9:16, 52.8 s | 1585 / 1585 / 1585 / 1585 | 33.33 ms, always | 5.0 s + 20.9 s = 25.9 s | 9.6 MB | 34 ms |
| `video-style-clean-endo-ar.mp4` | Endodontics in Arabic (right to left), Clean clinical, calm | 9:16, 66.9 s | 2007 / 2007 / 2007 / 2007 | 33.33 ms, always | 5.9 s + 26.4 s = 32.4 s | 9.6 MB | 38 ms |
| `video-square-perio.mp4` | Periodontics, Clean clinical, uplifting | 1:1, 59.1 s | 1774 / 1774 / 1774 / 1774 | 33.33 ms, always | 3.4 s + 13.5 s = 17.0 s | 9.6 MB | 15 ms |

Every one: 100 per cent of the frames, perfectly even (the gap between two frames is 33.33 ms, 33.34 ms now and then, nothing else), made 2 to 3 times faster than it plays, and under 10 MB. The video is H.264 High at level 4.0, the sound AAC stereo 44.1 kHz (96 kbit/s). The video bit rate is chosen from the length so that a film stays near 12 MB at most (about 0.9 Mbit/s for these long ones; a 30 second film gets about 2.4 Mbit/s).

Two extra films made while testing, not kept in the folder: a 16:9 elegant short film (35.9 s, 1076 of 1076 frames, 9.1 MB, 13.2 s to make) and the same 30 second orthodontic film made both ways, below.

## The two recording paths, same film (short, 29.7 s, 9:16)

| Path | Where it is used | Time to make | Frames made vs frames in the file | Gaps between frames | Size |
|---|---|---|---|---|---|
| WebCodecs (H.264 + AAC, faster than real time) | Chrome and Edge (desktop and Android); Safari and Firefox too wherever the browser has both an H.264 video encoder and an AAC audio encoder (it asks the browser at run time, nothing is guessed from the name) | 18.3 s (14.6 s encoding) | 890 expected, 890 drawn, 890 encoded, 890 in the file (100 per cent) | exactly 33.33 ms | 8.1 MB |
| MediaRecorder with `captureStream(0)` and `requestFrame()` after every drawn frame (real time) | Any browser that has no WebCodecs encoder for H.264 or no AAC | 30.7 s (the film's own length) | 890 drawn and handed over, 839 in the file (94 per cent) | 6 ms to 1.7 s (the browser recorder keeps only frames that changed, and times them by when they arrive) | 7.9 MB |

The recorder path is the fallback: it gives a correct and complete film (the length is exact and every drawn frame was handed over) but the browser decides which frames to keep, so only the WebCodecs path can promise every frame.

## What was made once and what every frame

- The slowest single frame took 15 to 38 ms to draw (a frame has 33 ms at 30 a second when recording live; with WebCodecs nothing waits for it).
- Backgrounds, soft shadows (nine-piece cards), glints and glows are painted once into small pictures; a hand-over between two scenes blends the kept last picture of the old scene with the new scene instead of drawing both scenes in full.
- Each photo is decoded once, at the size it is drawn, with a small blurred copy for the fill behind it.

## Dependency

`mp4-muxer` 5.2.2 (MIT): 31 KB minified, 9.1 KB gzip (8.1 KB brotli). Lazy: loaded with `import()` only when a video is made, so the app's first load does not carry it.
