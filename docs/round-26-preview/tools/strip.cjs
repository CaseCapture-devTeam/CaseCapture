// node strip.cjs <1|2|3> <phone|pc> : frame strip PNG from out/landing-optN-dev.mp4
const fs = require('fs'); const path = require('path'); const cp = require('child_process');
const { chromium } = require('./pw.cjs');
const [opt, dev] = process.argv.slice(2);
const T = JSON.parse(fs.readFileSync(`rec/landing-opt${opt}-${dev}.times.json`, 'utf8'));
const f0 = T.hero + 0.1; // the film starts a moment after the page is ready
let times;
if (opt === '1') times = [2.4, 6.2, 10.3, 14.0, 17.6, 21.6, 24.9].map((x) => +(f0 + x).toFixed(1)).concat([T.how + 0.2]);
if (opt === '2') times = [T.hero - 0.2, T.how + 0.7, T.outputs - 0.35, T.outputs + 0.7, T.specialties - 0.2, T.privacy - 0.3, T.privacy + 1.3, T.team + 0.8];
if (opt === '3') times = [f0 + 2.4, f0 + 6.2, T.how - 0.3, T.how + 0.8, T.outputs - 0.3, T.specialties - 0.2, T.privacy + 1.3, T.team + 0.8].map((x) => +x.toFixed(1));
times = times.map((x) => Math.min(+x.toFixed(1), T.end - 0.5));
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
fs.mkdirSync('fr', { recursive: true });
const files = times.map((t, i) => { const o = `fr/o${opt}-${dev}-${i}.png`; cp.execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(t), '-i', `out/landing-opt${opt}-${dev}.mp4`, '-frames:v', '1', o]); return o; });
const phone = dev === 'phone';
const w = phone ? 250 : 680; const cols = phone ? 8 : 4;
const url = (f) => 'file:///' + path.resolve(f).split(path.sep).join('/');
const cells = files.map((f, i) => `<div class="c"><div class="l"><b>${i + 1}</b> at ${fmt(times[i])}</div><img src="${url(f)}"></div>`).join('');
const names = { 1: 'Option 1 - Short film on top', 2: 'Option 2 - Motion while scrolling', 3: 'Option 3 - Both' };
const html = `<!doctype html><meta charset=utf-8><style>body{margin:0;padding:24px;background:#eef1f5;font-family:Inter,'Segoe UI',system-ui,sans-serif;width:${cols * (w + 16) + 16}px}h1{margin:0 0 14px;font-size:26px;color:#16191f}.g{display:grid;grid-template-columns:repeat(${cols},${w}px);gap:16px}.c img{display:block;width:${w}px;border-radius:12px;border:1px solid #cfd6df;box-shadow:0 3px 10px rgba(16,24,40,.14);background:#fff}.l{font-size:${phone ? 15 : 20}px;color:#4a5361;margin-bottom:6px}.l b{display:inline-grid;place-items:center;min-width:24px;height:24px;border-radius:8px;background:#0780a6;color:#fff;margin-right:6px;font-size:${phone ? 14 : 18}px}</style><h1>${names[opt]} - ${phone ? 'phone' : 'PC'} (screen recording, seconds shown)</h1><div class=g>${cells}</div>`;
fs.writeFileSync('_strip.html', html);
(async () => { const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: cols * (w + 16) + 64, height: 600 } }); await p.goto(url('_strip.html')); await p.waitForTimeout(600); await p.screenshot({ path: `out/landing-opt${opt}-frames-${dev}.png`, fullPage: true }); await b.close(); console.log('ok', opt, dev, times.join(',')); })();
