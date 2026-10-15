/* global process, console, Buffer, document, MediaRecorder, MediaStream, AudioContext, performance, requestAnimationFrame, Blob, btoa */
// DEVELOPER TOOL: makes a placeholder "hello" clip for the video studio: a DRAWN friendly face (never a real face) that speaks, with a soft made-up voice sound. It is only for
// samples and tests of "Your own hello". It is recorded by the browser's MediaRecorder from a canvas, so it has the same rough shape as a real clip recorded on a phone.
//
//   node scripts/video/makePlaceholderHello.mjs --out=hello-placeholder.webm [--seconds=6]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../..');
const req = createRequire(resolve(web, 'package.json'));
const { chromium } = req('@playwright/test');
const arg = (name, d) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? d : hit.slice(name.length + 3);
};
const out = resolve(process.cwd(), arg('out', 'hello-placeholder.webm'));
const seconds = Number(arg('seconds', '6'));
mkdirSync(dirname(out), { recursive: true });

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await (await browser.newContext()).newPage();
await page.goto('about:blank');
const b64 = await page.evaluate(async (secs) => {
  const W = 720;
  const H = 1280;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  const draw = (t) => {
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#cfe8f3');
    bg.addColorStop(1, '#f4efe4');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    // a soft window and a shelf, so it looks like a room
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.fillRect(70, 150, 230, 300);
    g.fillStyle = 'rgba(16,24,40,0.08)';
    g.fillRect(0, 1000, W, 280);
    g.save();
    g.translate(W / 2, 760 + Math.sin(t * 2.2) * 6);
    g.lineCap = 'round';
    // the coat
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.roundRect(-250, 150, 500, 560, 120);
    g.fill();
    g.fillStyle = '#0d8a78';
    g.beginPath();
    g.moveTo(-90, 150);
    g.lineTo(90, 150);
    g.lineTo(0, 330);
    g.closePath();
    g.fill();
    // neck and head
    g.fillStyle = '#e9b995';
    g.fillRect(-45, 90, 90, 90);
    g.beginPath();
    g.arc(0, -90, 230, 0, Math.PI * 2);
    g.fill();
    // the cap
    g.fillStyle = '#0d8a78';
    g.beginPath();
    g.arc(0, -105, 240, Math.PI * 1.03, Math.PI * 1.97);
    g.closePath();
    g.fill();
    // the eyes, blinking
    const blink = t % 3.1 > 3.0 ? 0.1 : 1;
    g.fillStyle = '#2a2f3a';
    for (const x of [-80, 80]) {
      g.beginPath();
      g.ellipse(x, -70, 20, 28 * blink, 0, 0, Math.PI * 2);
      g.fill();
    }
    // the mouth moves as if speaking
    const open = 0.5 + 0.5 * Math.sin(t * 11) * Math.sin(t * 2.3) ** 2;
    g.fillStyle = '#7a2a3a';
    g.beginPath();
    g.ellipse(0, 60, 62, 16 + 38 * open, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffffff';
    g.fillRect(-48, 44, 96, 14);
    g.restore();
    // a waving hand
    g.save();
    g.translate(W - 120, 820);
    g.rotate(Math.sin(t * 6) * 0.35 - 0.3);
    g.fillStyle = '#ffffff';
    g.fillRect(-45, 0, 90, 250);
    g.fillStyle = '#e9b995';
    g.beginPath();
    g.arc(0, -10, 62, 0, Math.PI * 2);
    g.fill();
    g.restore();
  };
  draw(0);
  const vs = cv.captureStream(30);
  // a made-up voice: a soft tone that rises and falls like speech
  const ac = new AudioContext();
  await ac.resume();
  const dest = ac.createMediaStreamDestination();
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'triangle';
  osc.frequency.value = 190;
  gain.gain.value = 0;
  osc.connect(gain).connect(dest);
  osc.start();
  const stream = new MediaStream([...vs.getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const rec = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8,opus', videoBitsPerSecond: 1_500_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));
  rec.start(500);
  const t0 = performance.now();
  await new Promise((resolve) => {
    const tick = () => {
      const t = (performance.now() - t0) / 1000;
      draw(t);
      gain.gain.value = 0.18 * (0.5 + 0.5 * Math.sin(t * 11)) * Math.sin(t * 2.3) ** 2;
      osc.frequency.value = 170 + 40 * Math.sin(t * 3.1);
      if (t >= secs) return resolve();
      requestAnimationFrame(tick);
    };
    tick();
  });
  rec.stop();
  await stopped;
  osc.stop();
  void ac.close();
  const blob = new Blob(chunks, { type: 'video/webm' });
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}, seconds);
writeFileSync(out, Buffer.from(b64, 'base64'));
console.log(JSON.stringify({ out, bytes: Buffer.from(b64, 'base64').length }));
await browser.close();
