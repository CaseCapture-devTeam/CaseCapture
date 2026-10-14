/**
 * ROUND 26 PROTOTYPE (never merged): "the server way" of the case video. A scripted page that can show ANY second of the film
 * (`frame(t)`), so a machine with plenty of power can screenshot it 30 times a second, then ffmpeg joins the frames and a synthesised music bed.
 * It has what a phone-sized canvas would not carry cheaply: real fonts and shadows, spring eases, word-by-word text, slow camera moves on the pictures.
 */
import { CLINIC, SCENES, SCENE_AT, TEXT, TOTAL, FADE, type PicKey, type SceneName } from './story';
import { drawPictures } from './pictures';

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const outCubic = (x: number) => 1 - Math.pow(1 - clamp(x), 3);
const outBack = (x: number) => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  const k = clamp(x);
  return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
};
const inOut = (x: number) => {
  const k = clamp(x);
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
};
const seg = (u: number, a: number, b: number) => outCubic((u - a) / (b - a));
const segBack = (u: number, a: number, b: number) => outBack((u - a) / (b - a));

function el(tag: string, css: string, parent?: HTMLElement, html?: string): HTMLElement {
  const e = document.createElement(tag);
  e.style.cssText = css;
  if (html !== undefined) e.innerHTML = html;
  parent?.appendChild(e);
  return e;
}
function put(e: HTMLElement, o: { o?: number; x?: number; y?: number; s?: number; r?: number }) {
  e.style.opacity = String(o.o ?? 1);
  e.style.transform = `translate(${o.x ?? 0}px, ${o.y ?? 0}px) scale(${o.s ?? 1}) rotate(${o.r ?? 0}deg)`;
}

const SERIF = `'Fraunces', Georgia, serif`;
const SANS = `Inter, 'Segoe UI', system-ui, sans-serif`;
const C = { ink: '#14181f', ink2: '#4a5361', accent: '#0780a6', navy: '#0b3c7d', soft: '#e4f3f8', bg: '#f3f5f8', ok: '#1a9a6c' };
const CARD = 'background:#fff;border-radius:40px;box-shadow:0 2px 4px rgba(16,24,40,.06),0 22px 60px rgba(16,24,40,.14);';

/** Words that appear one after the other. Returns the spans so the frame function can set each. */
function words(parent: HTMLElement, text: string, css: string): HTMLElement[] {
  const box = el('div', css, parent);
  return text.split(' ').map((w) => el('span', 'display:inline-block;margin-right:0.28em;will-change:transform,opacity;', box, w));
}
function revealWords(ws: HTMLElement[], u: number, start: number, per = 0.07) {
  ws.forEach((w, i) => {
    const k = seg(u, start + i * per, start + i * per + 0.5);
    put(w, { o: k, y: (1 - k) * 34 });
  });
}

const TOOTH_SVG = `<svg viewBox="0 0 100 100" width="100%" height="100%"><path fill="${C.accent}" d="M30 18 C42 10 50 18 50 18 C50 18 58 10 70 18 C84 28 78 52 72 66 C68 80 64 88 58 88 C52 88 52 66 50 66 C48 66 48 88 42 88 C36 88 32 80 28 66 C22 52 16 28 30 18 Z"/></svg>`;

function logo(parent: HTMLElement, size: number): HTMLElement {
  const e = el('div', `position:absolute;width:${size}px;height:${size}px;border-radius:${size * 0.27}px;background:#fff;box-shadow:0 30px 80px rgba(0,0,0,.3);padding:${size * 0.2}px;box-sizing:border-box;`, parent, TOOTH_SVG);
  return e;
}

/** A framed picture with a slow camera move (Ken Burns). `ken(u)` moves it. */
function framed(parent: HTMLElement, url: string, x: number, y: number, w: number, h: number, r = 40) {
  const card = el('div', `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;${CARD}border-radius:${r}px;overflow:hidden;will-change:transform,opacity;`, parent);
  const img = el('img', 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;will-change:transform;', card) as HTMLImageElement;
  img.src = url;
  img.decoding = 'sync';
  const gloss = el('div', 'position:absolute;inset:-20% -60%;background:linear-gradient(105deg,transparent 42%,rgba(255,255,255,.55) 50%,transparent 58%);opacity:0;', card);
  return {
    card,
    img,
    gloss,
    ken(u: number, d: number, zoom = 0.09, px = 0, py = 0) {
      const k = clamp(u / d);
      img.style.transform = `scale(${1 + zoom * k}) translate(${px * k}px, ${py * k}px)`;
    },
  };
}

function badge(parent: HTMLElement, label: string, bg: string, x: number, y: number) {
  return el('div', `position:absolute;left:${x}px;top:${y}px;background:${bg};color:#fff;font:800 36px ${SANS};padding:12px 30px;border-radius:99px;box-shadow:0 10px 30px rgba(0,0,0,.2);`, parent, label);
}

interface Scene {
  root: HTMLElement;
  update: (u: number, d: number) => void;
}

function heading(root: HTMLElement, text: string) {
  const ws = words(root, text, `position:absolute;left:90px;top:150px;font:700 104px/1.05 ${SERIF};color:${C.ink};letter-spacing:-1px;`);
  const bar = el('div', `position:absolute;left:90px;top:300px;height:12px;width:170px;border-radius:6px;background:${C.accent};transform-origin:left;`, root);
  return (u: number) => {
    revealWords(ws, u, 0.05, 0.1);
    bar.style.transform = `scaleX(${seg(u, 0.35, 0.9)})`;
  };
}

function lightRoot(parent: HTMLElement): HTMLElement {
  const r = el('div', `position:absolute;inset:0;background:radial-gradient(1200px 900px at 90% 0%,#dff1f7 0%,transparent 60%),radial-gradient(900px 700px at 0% 100%,#e6ecf6 0%,transparent 60%),${C.bg};`, parent);
  return r;
}
function darkRoot(parent: HTMLElement): { root: HTMLElement; orbs: HTMLElement[] } {
  const r = el('div', 'position:absolute;inset:0;background:linear-gradient(150deg,#0a2e5e 0%,#0b4c8a 45%,#0780a6 100%);overflow:hidden;', parent);
  const orbs = [
    el('div', 'position:absolute;left:560px;top:-160px;width:760px;height:760px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.16),transparent 68%);', r),
    el('div', 'position:absolute;left:-300px;top:1150px;width:900px;height:900px;border-radius:50%;background:radial-gradient(circle,rgba(125,211,252,.22),transparent 68%);', r),
  ];
  return { root: r, orbs };
}

export function buildServerFilm(stage: HTMLElement) {
  const pics = drawPictures();
  const url = (k: PicKey) => pics[k].url;
  const scenes: Record<SceneName, Scene> = {} as Record<SceneName, Scene>;

  /* intro */
  {
    const { root, orbs } = darkRoot(stage);
    const lg = logo(root, 300);
    lg.style.left = '390px';
    lg.style.top = '560px';
    const ring = el('div', 'position:absolute;left:340px;top:510px;width:400px;height:400px;border-radius:50%;border:3px solid rgba(255,255,255,.5);', root);
    const name = words(root, CLINIC.name, `position:absolute;left:60px;width:960px;top:960px;text-align:center;font:700 96px/1.05 ${SERIF};color:#fff;`);
    const doc = el('div', `position:absolute;left:0;width:1080px;top:1100px;text-align:center;font:600 50px ${SANS};color:rgba(255,255,255,.9);`, root, CLINIC.doctor);
    const tag = el('div', `position:absolute;left:0;width:1080px;top:1210px;text-align:center;`, root);
    const pill = el('span', `display:inline-block;background:rgba(255,255,255,.16);border:2px solid rgba(255,255,255,.35);color:#fff;font:700 40px ${SANS};padding:14px 38px;border-radius:99px;`, tag, `${TEXT.caseType} &nbsp;·&nbsp; ${TEXT.tagline}`);
    scenes.intro = {
      root,
      update(u) {
        put(orbs[0]!, { x: -u * 24, y: u * 16 });
        put(orbs[1]!, { x: u * 30, y: -u * 20 });
        const k = segBack(u, 0.1, 0.85);
        put(lg, { o: seg(u, 0.1, 0.5), s: 0.4 + 0.6 * k, r: (1 - k) * -18 });
        put(ring, { o: (1 - seg(u, 0.5, 1.5)) * seg(u, 0.4, 0.6), s: 0.8 + 0.7 * seg(u, 0.45, 1.5) });
        revealWords(name, u, 0.55, 0.12);
        const kd = seg(u, 0.95, 1.5);
        put(doc, { o: kd, y: (1 - kd) * 26 });
        const kp = segBack(u, 1.15, 1.8);
        put(pill, { o: seg(u, 1.15, 1.6), s: 0.85 + 0.15 * kp });
      },
    };
  }

  /* problem */
  {
    const root = lightRoot(stage);
    const head = heading(root, TEXT.problemTitle);
    const body = words(root, TEXT.problemBody, `position:absolute;left:90px;width:900px;top:350px;font:500 54px/1.32 ${SANS};color:${C.ink2};`);
    const p1 = framed(root, url('smileBefore'), 90, 650, 900, 640);
    const p2 = framed(root, url('retractedBefore'), 90, 1340, 900, 400);
    const b1 = badge(root, TEXT.before, C.navy, 130, 690);
    scenes.problem = {
      root,
      update(u, d) {
        head(u);
        revealWords(body, u, 0.5, 0.06);
        const k1 = segBack(u, 0.8, 1.5);
        put(p1.card, { o: seg(u, 0.8, 1.2), y: (1 - k1) * 90, s: 0.9 + 0.1 * k1 });
        p1.ken(u, d, 0.1, -10, -6);
        const k2 = segBack(u, 1.1, 1.8);
        put(p2.card, { o: seg(u, 1.1, 1.5), y: (1 - k2) * 90, s: 0.9 + 0.1 * k2 });
        p2.ken(u, d, 0.08, 8, 0);
        put(b1, { o: seg(u, 1.5, 1.9), x: (1 - seg(u, 1.5, 1.9)) * -30 });
      },
    };
  }

  /* findings */
  {
    const root = lightRoot(stage);
    const head = heading(root, TEXT.findingsTitle);
    const rows = TEXT.findings.map((f, i) => {
      const y = 480 + i * 400;
      const card = el('div', `position:absolute;left:90px;top:${y}px;width:900px;height:340px;${CARD}`, root);
      const num = el('div', `position:absolute;left:44px;top:100px;width:140px;height:140px;border-radius:50%;background:${C.soft};color:${C.accent};font:700 80px/140px ${SERIF};text-align:center;`, card, String(i + 1));
      el('div', `position:absolute;left:230px;top:0;width:620px;height:340px;display:flex;align-items:center;font:700 58px/1.18 ${SANS};color:${C.ink};`, card, f);
      const mark = el('div', `position:absolute;left:0;top:0;bottom:0;width:14px;border-radius:40px 0 0 40px;background:${C.accent};transform-origin:top;`, card);
      return { card, num, mark };
    });
    scenes.findings = {
      root,
      update(u) {
        head(u);
        rows.forEach((r, i) => {
          const a = 0.45 + i * 0.5;
          const k = segBack(u, a, a + 0.7);
          put(r.card, { o: seg(u, a, a + 0.35), x: (1 - k) * 130 });
          put(r.num, { s: 0.6 + 0.4 * segBack(u, a + 0.2, a + 0.8) });
          r.mark.style.transform = `scaleY(${seg(u, a + 0.2, a + 0.8)})`;
        });
      },
    };
  }

  /* plan */
  {
    const root = lightRoot(stage);
    const head = heading(root, TEXT.planTitle);
    const line = el('div', `position:absolute;left:215px;top:560px;width:8px;height:760px;border-radius:4px;background:linear-gradient(${C.accent},#7dd3fc);transform-origin:top;`, root);
    const rows = TEXT.plan.map(([n, name, sub], i) => {
      const y = 480 + i * 410;
      const card = el('div', `position:absolute;left:90px;top:${y}px;width:900px;height:340px;${CARD}`, root);
      const dot = el('div', `position:absolute;left:44px;top:92px;width:150px;height:150px;border-radius:44px;background:${C.accent};color:#fff;font:700 86px/150px ${SERIF};text-align:center;box-shadow:0 14px 34px rgba(7,128,166,.4);`, card, n);
      el('div', `position:absolute;left:240px;top:0;width:630px;height:340px;display:flex;flex-direction:column;justify-content:center;gap:12px;`, card, `<div style="font:800 56px/1.1 ${SANS};color:${C.ink}">${name}</div><div style="font:500 44px/1.25 ${SANS};color:${C.ink2}">${sub}</div>`);
      return { card, dot };
    });
    scenes.plan = {
      root,
      update(u) {
        head(u);
        line.style.transform = `scaleY(${seg(u, 0.5, 1.9)})`;
        rows.forEach((r, i) => {
          const a = 0.45 + i * 0.4;
          const k = segBack(u, a, a + 0.7);
          put(r.card, { o: seg(u, a, a + 0.35), y: (1 - k) * 70 });
          put(r.dot, { s: 0.5 + 0.5 * segBack(u, a + 0.1, a + 0.7), r: (1 - segBack(u, a + 0.1, a + 0.7)) * -20 });
        });
      },
    };
  }

  /* steps */
  {
    const root = lightRoot(stage);
    const head = heading(root, TEXT.stepsTitle);
    const keys: PicKey[] = ['profile', 'shade', 'mockup'];
    const line = el('div', `position:absolute;left:112px;top:520px;width:8px;height:1180px;border-radius:4px;background:linear-gradient(${C.accent},#7dd3fc);transform-origin:top;`, root);
    const rows = TEXT.steps.map(([date, name], i) => {
      const y = 430 + i * 450;
      const dot = el('div', `position:absolute;left:92px;top:${y + 160}px;width:48px;height:48px;border-radius:50%;background:#fff;border:10px solid ${C.accent};box-shadow:0 6px 20px rgba(7,128,166,.4);`, root);
      const card = el('div', `position:absolute;left:180px;top:${y}px;width:810px;height:400px;${CARD}`, root);
      el('div', `position:absolute;left:36px;top:36px;background:${C.soft};color:${C.accent};font:800 38px ${SANS};padding:10px 26px;border-radius:99px;`, card, date);
      el('div', `position:absolute;left:36px;top:130px;width:350px;font:800 44px/1.12 ${SANS};color:${C.ink};`, card, name);
      const ok = el('div', `position:absolute;left:36px;top:310px;display:flex;align-items:center;gap:14px;font:700 38px ${SANS};color:${C.ok};`, card, `<span style="display:grid;place-items:center;width:56px;height:56px;border-radius:50%;background:${C.ok};color:#fff;font-size:34px;">&#10003;</span>Done`);
      const pic = framed(card, url(keys[i]!), 390, 30, 390, 340, 30);
      return { card, ok, pic, dot };
    });
    scenes.steps = {
      root,
      update(u, d) {
        head(u);
        line.style.transform = `scaleY(${seg(u, 0.4, 2.3)})`;
        rows.forEach((r, i) => {
          const a = 0.4 + i * 0.5;
          const k = segBack(u, a, a + 0.7);
          put(r.card, { o: seg(u, a, a + 0.35), x: (1 - k) * 100 });
          put(r.dot, { s: segBack(u, a, a + 0.5) });
          put(r.ok, { o: seg(u, a + 0.4, a + 0.7), s: 0.8 + 0.2 * segBack(u, a + 0.4, a + 0.9) });
          r.pic.ken(u - a, d, 0.12, -8, 0);
        });
      },
    };
  }

  /* after */
  {
    const root = lightRoot(stage);
    const head = heading(root, TEXT.afterTitle);
    const p1 = framed(root, url('smileAfter'), 90, 440, 900, 760);
    const p2 = framed(root, url('retractedAfter'), 90, 1260, 900, 460);
    const b = badge(root, TEXT.after, C.ok, 130, 480);
    scenes.after = {
      root,
      update(u, d) {
        head(u);
        const k1 = segBack(u, 0.3, 1.0);
        put(p1.card, { o: seg(u, 0.3, 0.7), y: (1 - k1) * 90, s: 0.9 + 0.1 * k1 });
        p1.ken(u, d, 0.1, -10, -6);
        const k2 = segBack(u, 0.55, 1.25);
        put(p2.card, { o: seg(u, 0.55, 0.95), y: (1 - k2) * 90, s: 0.9 + 0.1 * k2 });
        p2.ken(u, d, 0.08, 8, 0);
        // one soft glint across the new smile
        const g = clamp((u - 0.9) / 0.9);
        p1.gloss.style.opacity = String(g > 0 && g < 1 ? 1 : 0);
        p1.gloss.style.transform = `translateX(${-60 + g * 120}%)`;
        put(b, { o: seg(u, 0.9, 1.3), s: 0.8 + 0.2 * segBack(u, 0.9, 1.4) });
      },
    };
  }

  /* wipe */
  {
    const root = lightRoot(stage);
    const head = heading(root, TEXT.wipeTitle);
    const box = el('div', `position:absolute;left:90px;top:480px;width:900px;height:860px;${CARD}overflow:hidden;`, root);
    const before = el('img', 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;', box) as HTMLImageElement;
    before.src = url('smileBefore');
    const afterWrap = el('div', 'position:absolute;inset:0;overflow:hidden;', box);
    const after = el('img', 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;', afterWrap) as HTMLImageElement;
    after.src = url('smileAfter');
    const bar = el('div', 'position:absolute;top:0;bottom:0;width:8px;margin-left:-4px;background:#fff;box-shadow:0 0 40px 10px rgba(255,255,255,.7);', box);
    const knob = el('div', `position:absolute;top:410px;width:84px;height:84px;margin-left:-42px;border-radius:50%;background:#fff;box-shadow:0 12px 30px rgba(0,0,0,.35);color:${C.accent};font:800 36px/84px ${SANS};text-align:center;`, box, '&#8596;');
    const bA = badge(box, TEXT.after, C.ok, 30, 30);
    const bB = badge(box, TEXT.before, C.navy, 700, 30);
    const cap = words(root, TEXT.wipeCaption, `position:absolute;left:0;width:1080px;top:1420px;text-align:center;font:700 80px/1.1 ${SERIF};color:${C.ink};`);
    const sub = el('div', `position:absolute;left:0;width:1080px;top:1540px;text-align:center;font:500 44px ${SANS};color:${C.ink2};`, root, `${TEXT.caseType} &nbsp;·&nbsp; 29 Aug to 8 Oct`);
    scenes.wipe = {
      root,
      update(u, d) {
        head(u);
        const k0 = segBack(u, 0.2, 0.9);
        put(box, { o: seg(u, 0.2, 0.6), s: 0.92 + 0.08 * k0 });
        const k = inOut((u - 0.6) / (d - 1.3));
        const cut = 900 * k;
        afterWrap.style.clipPath = `inset(0 ${900 - cut}px 0 0)`;
        bar.style.left = `${cut}px`;
        knob.style.left = `${cut}px`;
        const sc = 1.0 + 0.06 * clamp(u / d);
        before.style.transform = `scale(${sc})`;
        after.style.transform = `scale(${sc})`;
        put(bA, { o: clamp((k - 0.1) * 6) });
        put(bB, { o: clamp((0.9 - k) * 6) });
        revealWords(cap, u, 1.2, 0.1);
        const ks = seg(u, 1.7, 2.3);
        put(sub, { o: ks, y: (1 - ks) * 20 });
      },
    };
  }

  /* card */
  {
    const { root, orbs } = darkRoot(stage);
    const lg = logo(root, 240);
    lg.style.left = '420px';
    lg.style.top = '380px';
    const name = words(root, CLINIC.name, `position:absolute;left:60px;width:960px;top:700px;text-align:center;font:700 88px/1.05 ${SERIF};color:#fff;`);
    const doc = el('div', `position:absolute;left:0;width:1080px;top:830px;text-align:center;font:600 50px ${SANS};color:#fff;`, root, CLINIC.doctor);
    const spec = el('div', `position:absolute;left:0;width:1080px;top:905px;text-align:center;font:500 38px ${SANS};color:rgba(255,255,255,.8);`, root, CLINIC.speciality);
    const glass = el('div', 'position:absolute;left:140px;top:1020px;width:800px;height:380px;border-radius:44px;background:rgba(255,255,255,.14);border:2px solid rgba(255,255,255,.28);backdrop-filter:blur(8px);', root);
    el('div', `position:absolute;left:0;width:800px;top:62px;text-align:center;font:800 62px ${SANS};color:#fff;letter-spacing:1px;`, glass, CLINIC.phone);
    el('div', `position:absolute;left:0;width:800px;top:162px;text-align:center;font:500 44px ${SANS};color:rgba(255,255,255,.9);`, glass, CLINIC.place);
    el('div', `position:absolute;left:0;width:800px;top:236px;text-align:center;font:500 44px ${SANS};color:rgba(255,255,255,.9);`, glass, CLINIC.web);
    const cta = el('div', `position:absolute;left:0;width:1080px;top:1490px;text-align:center;`, root);
    const ctaPill = el('span', `display:inline-block;background:#fff;color:${C.navy};font:800 48px ${SANS};padding:20px 60px;border-radius:99px;box-shadow:0 18px 50px rgba(0,0,0,.28);`, cta, TEXT.cardCta);
    const made = el('div', `position:absolute;left:0;width:1080px;top:1730px;display:flex;justify-content:center;align-items:center;gap:18px;font:600 38px ${SANS};color:rgba(255,255,255,.85);`, root, `<img src="/favicon.svg" width="54" height="54" style="border-radius:13px"/>${TEXT.madeWith}`);
    scenes.card = {
      root,
      update(u) {
        put(orbs[0]!, { x: -u * 24, y: u * 16 });
        put(orbs[1]!, { x: u * 30, y: -u * 20 });
        const k = segBack(u, 0, 0.8);
        put(lg, { o: seg(u, 0, 0.4), s: 0.5 + 0.5 * k });
        revealWords(name, u, 0.35, 0.12);
        const kd = seg(u, 0.7, 1.2);
        put(doc, { o: kd, y: (1 - kd) * 24 });
        put(spec, { o: seg(u, 0.85, 1.3) });
        const kg = segBack(u, 0.9, 1.6);
        put(glass, { o: seg(u, 0.9, 1.3), y: (1 - kg) * 60 });
        const kc = segBack(u, 1.3, 1.9);
        put(ctaPill, { o: seg(u, 1.3, 1.7), s: (0.8 + 0.2 * kc) * (1 + 0.03 * Math.sin(Math.max(0, u - 1.9) * 6)) });
        put(made, { o: seg(u, 1.7, 2.3) });
      },
    };
  }

  // the thin progress line at the bottom of every frame
  const progress = el('div', 'position:absolute;left:0;bottom:0;height:10px;width:0;background:#7dd3fc;opacity:.9;z-index:9;', stage);
  for (const name of SCENES) {
    scenes[name].root.style.opacity = '0';
  }
  return {
    frame(t: number) {
      for (const name of SCENES) {
        const [a, b] = SCENE_AT[name];
        const sc = scenes[name];
        if (t < a || t > b + FADE) {
          sc.root.style.display = 'none';
          continue;
        }
        sc.root.style.display = 'block';
        const u = t - a;
        const fi = a === 0 ? 1 : clamp(u / FADE);
        const fo = name === 'card' ? 1 : clamp((b + FADE - t) / FADE);
        sc.root.style.opacity = String(Math.min(fi, fo));
        sc.update(u, b - a);
      }
      progress.style.width = `${(Math.min(t, TOTAL) / TOTAL) * 1080}px`;
    },
  };
}
