// node srv.cjs frames t1,t2,...   -> vid/srv-frame-<t>.png (checks)
// node srv.cjs render             -> renders every frame of the film with Playwright, pipes to ffmpeg with the music -> vid/case-video-server.mp4 (+ timings)
const fs = require('fs');
const cp = require('child_process');
const { chromium, BASE } = require('./pw.cjs');
const mode = process.argv[2];
const FPS = 30;
const TOTAL = 22.4;
(async () => {
  fs.mkdirSync('vid', { recursive: true });
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
  await p.goto(BASE + '/prototype-video-server.html', { waitUntil: 'networkidle' });
  await p.evaluate(() => window.__film.ready);
  if (mode === 'frames') {
    for (const t of process.argv[3].split(',')) {
      await p.evaluate((t) => window.__film.frame(+t), t);
      await p.screenshot({ path: `vid/srv-frame-${t}.png` });
    }
    console.log('frames ok', errs);
    await b.close();
    return;
  }
  // render
  const t0 = Date.now();
  const n = Math.round(TOTAL * FPS);
  const ff = cp.spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-i', 'vid/music.wav',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-r', String(FPS), '-c:a', 'aac', '-b:a', '160k', '-t', String(TOTAL), '-movflags', '+faststart', 'vid/case-video-server.mp4'], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((r) => ff.on('close', r));
  let shots = 0;
  const tShot0 = Date.now();
  for (let i = 0; i < n; i++) {
    await p.evaluate((t) => window.__film.frame(t), i / FPS);
    const buf = await p.screenshot({ type: 'jpeg', quality: 94 });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    shots++;
  }
  const tShot1 = Date.now();
  ff.stdin.end();
  await done;
  const t1 = Date.now();
  console.log('RENDER', JSON.stringify({ frames: shots, screenshotsMs: tShot1 - tShot0, totalMs: t1 - t0, encodeTailMs: t1 - tShot1, errs }));
  await b.close();
})();
