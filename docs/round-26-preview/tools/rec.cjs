// node rec.cjs <1|2|3> <phone|pc>  -> rec/landing-optN-dev.webm + rec/landing-optN-dev.times.json (stage times in video seconds)
const fs = require('fs');
const { chromium, BASE } = require('./pw.cjs');
const [opt, dev] = process.argv.slice(2);
const phone = dev === 'phone';
const vp = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
const size = vp;
(async () => {
  const b = await chromium.launch();
  const c = await b.newContext({ viewport: vp, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone, recordVideo: { dir: 'rec/tmp', size } });
  const p = await c.newPage();
  const t0 = Date.now();
  const T = {};
  const mark = (k) => (T[k] = +((Date.now() - t0) / 1000).toFixed(1));
  const wait = (ms) => p.waitForTimeout(ms);
  const goTo = async (sel, ms = 1100, off = phone ? 10 : 40) => {
    await p.evaluate(([s, ms, off]) => new Promise((res) => {
      const el = document.querySelector(s); const y0 = scrollY; const y1 = Math.max(0, el.getBoundingClientRect().top + y0 - off); const t = performance.now();
      const ease = (x) => 1 - Math.pow(1 - x, 3);
      const f = (n) => { const k = Math.min(1, (n - t) / ms); scrollTo(0, y0 + (y1 - y0) * ease(k)); k < 1 ? requestAnimationFrame(f) : res(); };
      requestAnimationFrame(f);
    }), [sel, ms, off]);
  };
  await p.goto(`${BASE}/?lp=${opt}`, { waitUntil: 'networkidle' });
  await wait(300);
  mark('hero');
  const scrollTour = async (waits) => {
    const stops = [['#home-how-title', 'how'], ['#home-outputs-title', 'outputs'], ['#home-specialties-title', 'specialties'], ['#home-privacy-title', 'privacy'], ['#home-team-title', 'team']];
    for (let i = 0; i < stops.length; i++) { await goTo(stops[i][0]); mark(stops[i][1]); await wait(waits[i]); }
  };
  if (opt === '1') { await wait(26000); mark('film-end'); await goTo('#home-how-title', 1500); mark('how'); await wait(1500); }
  if (opt === '2') { await wait(2500); await scrollTour([3200, 3800, 3200, 3600, 2800]); }
  if (opt === '3') { await wait(9500); await scrollTour([2400, 3000, 2600, 3000, 1800]); }
  mark('end');
  await c.close(); // finalises the video
  const v = await p.video().path();
  fs.copyFileSync(v, `rec/landing-opt${opt}-${dev}.webm`);
  fs.writeFileSync(`rec/landing-opt${opt}-${dev}.times.json`, JSON.stringify(T));
  console.log(opt, dev, JSON.stringify(T));
  await b.close();
})();
