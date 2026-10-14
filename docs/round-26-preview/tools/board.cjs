// node board.cjs : finance storyboard + phone picture + the two video frame strips -> out/
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { chromium, sharp } = require('./pw.cjs');
const url = (f) => 'file:///' + path.resolve(f).split(path.sep).join('/');
const FONT = "Inter,'Segoe UI',system-ui,sans-serif";

async function shot(html, out, width) {
  fs.writeFileSync('_board.html', html);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: 1 });
  await p.goto(url('_board.html'));
  await p.waitForTimeout(800);
  await p.screenshot({ path: out, fullPage: true });
  await b.close();
}

(async () => {
  fs.mkdirSync('out', { recursive: true });
  fs.mkdirSync('crop', { recursive: true });
  // 1. storyboard: the five PC pictures, without the console's own menu column, in order, each with a five-word caption
  const items = [
    ['decisions', 'Three readings, three suggested numbers'],
    ['approvals', 'You approve; dentists get notice'],
    ['economics', 'What one dentist is worth'],
    ['forecast', 'Next twelve months, two scenarios'],
    ['alerts', 'Goals, and what needs attention'],
  ];
  for (const [n] of items) {
    fs.copyFileSync(`fin/el-${n}-pc.png`, `crop/${n}.png`);
  }
  const cell = (i, n, cap) => `<div class="c"><div class="cap"><span class="n">${i + 1}</span>${cap}</div><img src="${url(`crop/${n}.png`)}"></div>`;
  const html = `<!doctype html><meta charset=utf-8><style>body{margin:0;padding:28px;width:1344px;background:#eef1f5;font-family:${FONT}}
h1{margin:0 0 4px;font-size:34px;color:#16191f}p.s{margin:0 0 22px;font-size:19px;color:#4a5361}
.g{display:grid;grid-template-columns:1344px;gap:30px}.c img{display:block;width:1344px;border-radius:14px;border:1px solid #cfd6df;box-shadow:0 4px 14px rgba(16,24,40,.14)}
.cap{display:flex;align-items:center;gap:12px;margin-bottom:10px;font-size:28px;font-weight:800;color:#16191f}.n{display:grid;place-items:center;width:44px;height:44px;border-radius:13px;background:#0780a6;color:#fff;font-size:24px;flex:none}
.k{background:#fff;border:1px dashed #9aa5b4;border-radius:14px;padding:26px;font-size:21px;line-height:1.5;color:#4a5361;align-self:start}.k b{color:#16191f}</style>
<h1>Smarter Finance tab: the five additions</h1><p class="s">The real Owner Console page, new parts added, made-up October 2026 numbers (EGP).</p>
<div class="g">${items.map(([n, cap], i) => cell(i, n, cap)).join('')}
<div class="k" style="width:1290px"><b>How to read it</b><br>1 is where the numbers turn into a suggestion. 2 is where only you decide, with a notice dentists read. 3 explains each number with an i. 4 looks ahead. 5 is the short list for the morning.<br><br>Nothing changes by itself: every change waits for the owner.</div></div>`;
  await shot(html, 'out/finance-storyboard.png', 1400);

  // 2. phone picture: three phone-sized pieces side by side
  const ph = [
    ['decisions', 'Decisions', 0, 1650],
    ['approvals', 'Approvals', 640, 1650],
    ['forecast', 'Forecast', 0, 1600],
  ];
  const parts = [];
  for (const [n, , top, h] of ph) {
    const m = await sharp(`fin/${n}-phone.png`).metadata();
    const hh = Math.min(h, m.height - top);
    await sharp(`fin/${n}-phone.png`).extract({ left: 0, top, width: m.width, height: hh }).toFile(`crop/ph-${n}.png`);
    parts.push([n, hh]);
  }
  const html2 = `<!doctype html><meta charset=utf-8><style>body{margin:0;padding:28px;background:#eef1f5;font-family:${FONT};width:1160px}
h1{margin:0 0 18px;font-size:28px;color:#16191f}.g{display:flex;gap:26px;align-items:flex-start}.c{width:358px}.c img{display:block;width:358px;border-radius:26px;border:8px solid #16191f;box-shadow:0 8px 24px rgba(16,24,40,.25);box-sizing:border-box;width:366px;margin-left:-4px}
.cap{font-size:22px;font-weight:800;margin-bottom:10px;color:#16191f}</style><h1>Finance tab on a phone (390 px wide)</h1><div class="g">${ph.map(([n, t]) => `<div class="c"><div class="cap">${t}</div><img src="${url(`crop/ph-${n}.png`)}"></div>`).join('')}</div>`;
  await shot(html2, 'out/finance-phone.png', 1216);

  // 3. video frame strips
  for (const [name, file, times] of [
    ['device', 'vid/case-video-device.mp4', [1.6, 4.6, 12.8, 18.4]],
    ['server', 'vid/case-video-server.mp4', [1.6, 4.6, 12.8, 18.4]],
  ]) {
    const fr = times.map((t, i) => {
      const o = `crop/v-${name}-${i}.png`;
      cp.execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=480:-1', o]);
      return o;
    });
    const titles = { device: 'Made on the phone (canvas + MediaRecorder)', server: 'Made on a computer (scripted page + ffmpeg)' };
    const html3 = `<!doctype html><meta charset=utf-8><style>body{margin:0;padding:24px;background:#eef1f5;font-family:${FONT};width:2000px}
h1{margin:0 0 14px;font-size:30px;color:#16191f}.g{display:flex;gap:24px}.c img{display:block;width:480px;border-radius:16px;border:1px solid #cfd6df;box-shadow:0 4px 14px rgba(16,24,40,.16)}.l{font-size:20px;color:#4a5361;margin-bottom:6px}</style>
<h1>${titles[name]}: 4 frames of 9:16</h1><div class="g">${fr.map((f, i) => `<div class="c"><div class="l">at ${times[i]} s</div><img src="${url(f)}"></div>`).join('')}</div>`;
    await shot(html3, `out/case-video-${name}-frames.png`, 2048);
  }
  console.log('board ok');
})();
