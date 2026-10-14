// node dev.cjs <msedge|chromium> <throttle:1|4> <out-name> [frames]  : makes the case video IN THE BROWSER (canvas + MediaRecorder) and measures it
const fs = require('fs');
const { chromium, BASE } = require('./pw.cjs');
const [chan, thr, name, frames] = process.argv.slice(2);
(async () => {
  fs.mkdirSync('vid', { recursive: true });
  const b = await chromium.launch({ ...(chan === 'msedge' ? { channel: 'msedge' } : {}), args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 400, height: 700 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
  p.on('console', (m) => m.type() === 'error' && errs.push(m.text().slice(0, 200)));
  await p.goto(BASE + '/prototype-video-device.html', { waitUntil: 'networkidle' });
  console.log('browser', b.version(), 'mimes', JSON.stringify(await p.evaluate(() => window.__device.mimes())));
  if (frames) {
    for (const t of frames.split(',')) {
      const url = await p.evaluate((t) => window.__device.frame(+t), t);
      fs.writeFileSync(`vid/dev-frame-${t}.png`, Buffer.from(url.split(',')[1], 'base64'));
    }
    console.log('frames ok', errs);
    await b.close();
    return;
  }
  if (+thr > 1) {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: +thr });
  }
  const t0 = Date.now();
  const res = await p.evaluate(() => window.__device.run({ width: 720 }));
  const wall = Date.now() - t0;
  console.log('RESULT', name, JSON.stringify({ ...res, wallMs: wall, errs }));
  const b64 = await p.evaluate(() => window.__device.base64());
  const ext = /mp4/.test(res.mime) ? 'mp4' : 'webm';
  fs.writeFileSync(`vid/${name}.${ext}`, Buffer.from(b64, 'base64'));
  await b.close();
})();
