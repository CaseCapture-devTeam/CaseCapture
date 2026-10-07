import { esc } from '@/lib/text';
import { ARABIC_STACK } from '@/features/export/html/buildCaseHtml';
import { PATIENT_CHART_CSS, patientTeethSvg } from '@/features/specialties/widgets/teeth/patientSvg';
import type { PageContent, PagePhoto, PageStage, PageStep, PageTeeth, PageTooth } from './content';
import { imageSize } from './imageSize';
import { pageWords, type PageWords } from './pageWords';

/**
 * The patient page as ONE standalone HTML document: inline styles, no script of any kind, nothing loaded from anywhere (the pictures are inside
 * it as data addresses). It is built on the dentist's device, encrypted there and shown to the patient in a frame that cannot run code, so it must
 * work as plain HTML and CSS. Every word that came from the dentist or the case goes through `esc`. Layout uses logical properties only (start / end),
 * so the same stylesheet serves left-to-right and right-to-left.
 *
 * "Your teeth": a chart of the teeth as one inline SVG whose tooth links go to `#t<fdi>`, and one panel per tooth that a style rule (`:target`) shows when
 * its link is tapped. Because the page lives in a `srcdoc` frame, whose base address is the app's own, a link that is only "#something" would load the
 * app inside the frame: the page therefore says `<base href="about:srcdoc">` (only when it has the teeth section).
 *
 * A picture that appears in more than one place (under its step AND in the panel of a tooth) is written ONCE, as a `<symbol>` in a hidden SVG, and every
 * place shows it with `<svg><use href="#ph1"/></svg>`: no script, and the bytes are never repeated. A picture that appears once stays a plain `<img>`.
 */

export interface RenderOptions {
  /** The app's own address, for the "Made with CaseCapture" link. Left out = the line is printed without a link. */
  origin?: string;
}

const SYSTEM_STACK = "system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";

/** Only a picture written into the page as a data address is ever used as a source. */
const isImage = (v: string | null | undefined): v is string => !!v && /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v);

/** The page's own small palette, as variables, with the dark variant: strong contrast in both. */
const STYLE = (lang: 'ar' | 'en', extra: string): string => `
:root{color-scheme:light dark;--bg:#F4F8FA;--card:#FFFFFF;--ink:#14202A;--ink2:#46576A;--line:#D5E0E8;--accent:#066A8C;--accent-fill:#0780A6;--on-accent:#FFFFFF;--ok:#047857;--ok-soft:#E1F4EC;--now-soft:#E0F0F6;--track:#DCE6ED}
@media (prefers-color-scheme:dark){:root{--bg:#0D151C;--card:#16212B;--ink:#EAF1F6;--ink2:#AEBDC9;--line:#2B3A48;--accent:#6FD6F2;--accent-fill:#35C3EA;--on-accent:#06222B;--ok:#34D399;--ok-soft:#0F3A2D;--now-soft:#12333F;--track:#2B3A48}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font-family:${lang === 'ar' ? `${ARABIC_STACK},` : ''}${SYSTEM_STACK};font-size:18px;line-height:1.65}
.page{max-width:640px;margin-inline:auto;padding:20px 16px 56px;display:flex;flex-direction:column;gap:20px}
.clinic{display:flex;align-items:center;gap:12px;padding-block-end:4px}
.clinic img{height:48px;width:auto;max-width:120px;object-fit:contain;background:#fff;border-radius:10px;padding:4px;border:1px solid var(--line)}
.clinic strong{display:block;font-size:19px;line-height:1.3}
.clinic span{display:block;font-size:16px;color:var(--ink2)}
.kicker{margin:0;color:var(--accent);font-weight:700;font-size:19px}
h1{margin:0;font-size:30px;line-height:1.25}
.intro{margin:6px 0 0;color:var(--ink2)}
section{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:20px 18px}
h2{margin:0 0 12px;font-size:22px;line-height:1.3}
h3{margin:0;font-size:19px;line-height:1.35}
ul,ol{margin:0;padding:0;list-style:none}
.lines li{position:relative;padding-inline-start:22px;margin-block:10px}
.lines li::before{content:"";position:absolute;inset-inline-start:2px;inset-block-start:.75em;width:8px;height:8px;border-radius:50%;background:var(--accent-fill)}
.group+.group{margin-block-start:16px}
.group h3{color:var(--ink2);font-size:16px;font-weight:700;margin-block-end:2px}
figure{margin:0}
figure img{display:block;width:100%;height:auto;border-radius:12px;background:var(--track)}
figcaption{margin-block-start:6px;font-size:16px;color:var(--ink2);text-align:center}
.pair,.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.grid.one{grid-template-columns:1fr}
.pair+.grid,.grid+.pair{margin-block-start:12px}
.milestone{margin:0 0 14px;font-size:20px;font-weight:700;line-height:1.4}
progress{display:block;width:100%;height:14px;border:0;border-radius:999px;background:var(--track);overflow:hidden;-webkit-appearance:none;appearance:none}
progress::-webkit-progress-bar{background:var(--track)}
progress::-webkit-progress-value{background:var(--ok);border-radius:999px}
progress::-moz-progress-bar{background:var(--ok);border-radius:999px}
.count{margin:8px 0 0;font-weight:600;color:var(--ink2)}
.stages{margin-block-start:20px;position:relative}
.stage{position:relative;padding-inline-start:44px;padding-block-end:22px}
.stage:last-child{padding-block-end:0}
.stage::before{content:"";position:absolute;inset-inline-start:13px;inset-block-start:30px;inset-block-end:-2px;width:2px;background:var(--line)}
.stage:last-child::before{display:none}
.mark{position:absolute;inset-inline-start:0;inset-block-start:2px;width:28px;height:28px;border-radius:50%;border:3px solid var(--line);background:var(--card)}
.is-done>.mark{background:var(--ok);border-color:var(--ok)}
.is-done>.mark::after{content:"";position:absolute;inset:6px 5px;background:var(--card);clip-path:polygon(14% 52%,0 68%,38% 100%,100% 22%,86% 8%,38% 72%)}
.is-current>.mark{border-color:var(--accent-fill);background:var(--now-soft)}
.is-current>.mark::after{content:"";position:absolute;inset:5px;border-radius:50%;background:var(--accent-fill)}
.meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin-block-start:2px}
.tag{display:inline-block;padding:1px 10px;border-radius:999px;font-size:15px;font-weight:700;background:var(--track);color:var(--ink)}
.is-done>div>.meta .tag{background:var(--ok-soft);color:var(--ok)}
.is-current>div>.meta .tag{background:var(--now-soft);color:var(--accent)}
.owner{font-size:16px;color:var(--ink2)}
.steps{margin-block-start:8px}
.step{position:relative;display:flex;flex-wrap:wrap;align-items:flex-start;gap:10px;padding-block:5px}
.sp{flex:0 0 100%;padding-inline-start:30px;margin-block:6px 8px}
.sp figcaption{font-size:15px}
.sm{flex:none;position:relative;width:20px;height:20px;margin-block-start:5px;border-radius:50%;border:2px solid var(--line);background:var(--card)}
.step.is-done .sm{background:var(--ok);border-color:var(--ok)}
.step.is-done .sm::after{content:"";position:absolute;inset:4px 3px;background:var(--card);clip-path:polygon(14% 52%,0 68%,38% 100%,100% 22%,86% 8%,38% 72%)}
.step.is-now .sm{border-color:var(--accent-fill);background:var(--accent-fill)}
.step.is-now .sm::after{content:"";position:absolute;inset:4px;border-radius:50%;background:var(--card)}
.step .txt{flex:1 1 0;min-width:0}
.step.is-done .txt{color:var(--ink2)}
.step.is-now .txt{font-weight:700}
.now-tag{display:inline-block;margin-inline-start:8px;padding:0 9px;border-radius:999px;background:var(--accent-fill);color:var(--on-accent);font-size:14px;font-weight:700;vertical-align:middle}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.visit{font-size:22px;font-weight:700;margin:0}
.btn{display:flex;align-items:center;justify-content:center;min-height:56px;padding:12px 20px;border-radius:14px;background:var(--accent-fill);color:var(--on-accent);font-weight:700;font-size:19px;text-decoration:none}
.btn:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.hint{margin:10px 0 0;text-align:center;color:var(--ink2);font-size:16px}
.private{margin:0;text-align:center;color:var(--ink2);font-size:16px}
.made{margin:0;text-align:center;font-size:15px;color:var(--ink2)}
.made a{color:var(--accent)}
${extra}`;

/** Only a page that shows a picture in several places needs these two rules. */
const PICTURE_CSS = '.defs{position:absolute;width:0;height:0;overflow:hidden}svg.ph{display:block;width:100%;height:auto;border-radius:12px;background:var(--track)}';

/** The styles of the "Your teeth" section (its chart has its own, from `patientSvg.ts`). Only a page with teeth carries them. */
const TEETH_CSS = `
.swipe{display:none;margin:0;text-align:center;color:var(--ink2);font-size:15px}
@media (max-width:699px){.swipe{display:block}}
.legend{display:flex;flex-wrap:wrap;gap:6px 18px;margin-block:10px 0;font-size:16px;color:var(--ink2)}
.legend li{display:flex;align-items:center;gap:8px}
.lgm{position:relative;display:inline-block;flex:none;width:20px;height:20px;border-radius:50%;border:2px solid var(--accent);background:var(--card)}
.lgm.plan{border-style:dashed}
.lgm.done{background:var(--ok);border-color:var(--ok)}
.lgm.done::after{content:"";position:absolute;inset:4px 3px;background:var(--card);clip-path:polygon(14% 52%,0 68%,38% 100%,100% 22%,86% 8%,38% 72%)}
.lgm.now{background:var(--accent-fill);border-color:var(--accent-fill)}
.lgm.now::after{content:"";position:absolute;inset:4px;border-radius:50%;background:var(--card)}
.chipsT{margin:12px 0 0;font-size:16px;font-weight:700;color:var(--ink2)}
.tchips{display:flex;flex-wrap:wrap;gap:8px;margin-block:6px 0}
.tchip{display:inline-flex;align-items:center;gap:8px;min-width:44px;min-height:44px;padding:6px 14px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-weight:700;text-decoration:none}
.tchip:hover{background:var(--now-soft)}
.sides{margin:8px 0 0;font-size:15px;color:var(--ink2)}
.tpanels{margin-block-start:14px}
.thint{margin:0;text-align:center;color:var(--ink2);font-size:16px}
.tpanels:has(.tp:target) .thint{display:none}
.tp{display:none;scroll-margin-top:16px;background:var(--bg);border:1px solid var(--line);border-radius:14px;padding:16px}
.tp:target{display:block}
.tp:focus{outline:none}
.tp:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.tp h4{margin:14px 0 2px;font-size:16px;color:var(--ink2)}
.tp .meta{margin-block-start:4px}
.tp .tag.st-done{background:var(--ok-soft);color:var(--ok)}
.tp .tag.st-now,.tp .tag.st-planned{background:var(--now-soft);color:var(--accent)}
.tp .pics{margin-block-start:12px}
.back{display:inline-flex;align-items:center;min-height:44px;margin-block-start:10px;font-weight:700;color:var(--accent)}
${PATIENT_CHART_CSS}`;

const mark = (cls: string): string => `<span class="${cls}" aria-hidden="true"></span>`;

/** A picture shown in several places: written once as a symbol (`id`), shown through `<use>`; `w` and `h` give the proportions of its window. */
interface SharedPicture {
  id: string;
  w: number;
  h: number;
}
type Shared = ReadonlyMap<string, SharedPicture>;

/** The pictures that are shown in more than one place of the page (the first block, a step, a tooth's panel), in the order they first appear. */
function sharedPictures(content: PageContent, images: Readonly<Record<string, string>>): Map<string, SharedPicture> {
  const count = new Map<string, number>();
  const tally = (list: readonly PagePhoto[]) => {
    for (const p of list) if (isImage(images[p.id])) count.set(p.id, (count.get(p.id) ?? 0) + 1);
  };
  tally(content.photos);
  for (const s of content.stages) for (const x of s.steps) tally(x.photos ?? []);
  for (const t of content.teeth?.items ?? []) tally(t.photos);
  const out = new Map<string, SharedPicture>();
  for (const [id, n] of count) {
    if (n < 2) continue;
    const size = imageSize(images[id]!) ?? { w: 4, h: 3 };
    out.set(id, { id: `ph${out.size + 1}`, w: size.w, h: size.h });
  }
  return out;
}

/** The hidden SVG that holds each shared picture once. */
function pictureDefs(shared: Shared, images: Readonly<Record<string, string>>): string {
  if (!shared.size) return '';
  const symbols = [...shared].map(
    ([id, s]) => `<symbol id="${s.id}" viewBox="0 0 ${s.w} ${s.h}"><image href="${esc(images[id]!)}" width="${s.w}" height="${s.h}" preserveAspectRatio="xMidYMid slice"/></symbol>`,
  );
  return `<svg class="defs" width="0" height="0" aria-hidden="true">${symbols.join('')}</svg>`;
}

/** A picture and its word. A photo of the first block says nothing when it is neither the before nor the after; a photo under a step says "during treatment". */
function figure(p: PagePhoto, src: string, w: PageWords, onStep: boolean, shared: Shared): string {
  const cap = p.role === 'before' ? w.before : p.role === 'after' ? w.after : onStep ? w.during : '';
  const sym = shared.get(p.id);
  const pic = sym
    ? `<svg class="ph" viewBox="0 0 ${sym.w} ${sym.h}" style="aspect-ratio:${sym.w}/${sym.h}" aria-hidden="true"><use href="#${sym.id}"/></svg>`
    : `<img src="${esc(src)}" alt="" loading="lazy">`;
  return `<figure>${pic}${cap ? `<figcaption>${esc(cap)}</figcaption>` : ''}</figure>`;
}

/** Pictures in the page's own way: the before and the after side by side, then the others in a grid. `onStep`: they hang under a step of the journey. */
function photosHtml(photos: readonly PagePhoto[], images: Readonly<Record<string, string>>, w: PageWords, onStep: boolean, shared: Shared): string {
  const shown = photos.map((p) => ({ p, src: images[p.id] })).filter((x): x is { p: PagePhoto; src: string } => isImage(x.src));
  if (!shown.length) return '';
  const before = shown.find((x) => x.p.role === 'before');
  const after = shown.find((x) => x.p.role === 'after');
  const rest = shown.filter((x) => !(before && after && (x === before || x === after)));
  const pair = before && after ? `<div class="pair">${figure(before.p, before.src, w, onStep, shared)}${figure(after.p, after.src, w, onStep, shared)}</div>` : '';
  const grid = rest.length ? `<div class="grid${rest.length === 1 ? ' one' : ''}">${rest.map((x) => figure(x.p, x.src, w, onStep, shared)).join('')}</div>` : '';
  return pair + grid;
}

function stepHtml(s: PageStep, images: Readonly<Record<string, string>>, w: PageWords, shared: Shared): string {
  const word = s.status === 'done' ? w.step.done : w.step.next;
  const tail = s.status === 'now' ? `<span class="now-tag">${esc(w.step.now)}</span>` : `<span class="sr"> (${esc(word)})</span>`;
  const pics = photosHtml(s.photos ?? [], images, w, true, shared);
  return `<li class="step is-${s.status}">${mark('sm')}<span class="txt">${esc(s.text)}${tail}</span>${pics ? `<div class="sp">${pics}</div>` : ''}</li>`;
}

function stageHtml(s: PageStage, images: Readonly<Record<string, string>>, w: PageWords, shared: Shared): string {
  const word = s.state === 'done' ? w.stage.done : s.state === 'current' ? w.stage.current : w.stage.todo;
  return (
    `<li class="stage is-${s.state}">${mark('mark')}<div>` +
    `<h3>${esc(s.title.text)}</h3>` +
    `<p class="meta"><span class="tag">${esc(word)}</span>${s.owner ? `<span class="owner"><bdi>${esc(w.with(s.owner))}</bdi></span>` : ''}</p>` +
    `<ul class="steps">${s.steps.map((x) => stepHtml(x, images, w, shared)).join('')}</ul></div></li>`
  );
}

const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
const nameOf = (t: PageTooth, w: PageWords): string => (w.teeth.lowerName ? lowerFirst(t.name) : t.name);

/** One step of a tooth's panel: its state in words (a screen reader hears it; "now" is also written). */
function toothStepHtml(x: PageTooth['steps'][number], w: PageWords): string {
  const word = x.status === 'done' ? w.step.done : w.step.next;
  const tail = x.status === 'now' ? `<span class="now-tag">${esc(w.step.now)}</span>` : `<span class="sr"> (${esc(word)})</span>`;
  return `<li class="step is-${x.status}">${mark('sm')}<span class="txt">${esc(x.text)}${tail}</span></li>`;
}

/** The panel of one tooth: hidden until its link is tapped (`.tp:target`). */
function toothPanelHtml(t: PageTooth, images: Readonly<Record<string, string>>, w: PageWords, shared: Shared): string {
  const pics = photosHtml(t.photos, images, w, true, shared);
  const lines = (list: PageTooth['found']) => `<ul class="lines">${list.map((l) => `<li>${esc(l.text)}</li>`).join('')}</ul>`;
  return (
    `<div id="t${t.fdi}" class="tp" tabindex="-1" role="region" aria-labelledby="th${t.fdi}">` +
    `<h3 id="th${t.fdi}"><bdi>${esc(w.teeth.heading(t.label, nameOf(t, w)))}</bdi></h3>` +
    `<p class="meta"><span class="tag st-${t.state}">${esc(w.teeth.state[t.state])}</span></p>` +
    (t.found.length ? `<h4>${esc(w.teeth.found)}</h4>${lines(t.found)}` : '') +
    (t.plan.length ? `<h4>${esc(w.teeth.plan)}</h4>${lines(t.plan)}` : '') +
    (t.steps.length ? `<h4>${esc(w.teeth.steps)}</h4><ul class="steps">${t.steps.map((x) => toothStepHtml(x, w)).join('')}</ul>` : '') +
    (pics ? `<div class="pics">${pics}</div>` : '') +
    `<a class="back" href="#teeth">${esc(w.teeth.back)}</a></div>`
  );
}

/** The "Your teeth" section: the chart (every listed tooth is a link), its legend, and the panels. */
function teethHtml(teeth: PageTeeth, images: Readonly<Record<string, string>>, w: PageWords, shared: Shared): string {
  const listed = new Map(teeth.items.map((t) => [t.fdi, { state: t.state, aria: w.teeth.aria(t.label, nameOf(t, w), w.teeth.state[t.state]) }] as const));
  const chart = patientTeethSvg({ system: teeth.system, dentition: teeth.dentition, listed, chartLabel: w.teeth.title, r: 'R', l: 'L' });
  const legend = (['done', 'now', 'planned'] as const).map((k) => `<li><span class="lgm ${k === 'planned' ? 'plan' : k}" aria-hidden="true"></span>${esc(w.teeth.state[k])}</li>`).join('');
  return (
    `<section id="teeth" aria-labelledby="h-teeth"><h2 id="h-teeth">${esc(w.teeth.title)}</h2>` +
    `<div class="tchart" role="region" aria-label="${esc(w.teeth.chart)}" tabindex="0">${chart.svg}</div>` +
    `<p class="swipe">${esc(w.teeth.swipe)}</p>` +
    `<p class="chipsT">${esc(w.teeth.chips)}</p>` +
    `<ul class="tchips">${teeth.items.map((t) => `<li><a class="tchip st-${t.state}" href="#t${t.fdi}" aria-label="${esc(w.teeth.aria(t.label, nameOf(t, w), w.teeth.state[t.state]))}"><span class="lgm ${t.state === 'planned' ? 'plan' : t.state}" aria-hidden="true"></span><bdi dir="ltr">${esc(t.label)}</bdi></a></li>`).join('')}</ul>` +
    `<ul class="legend" aria-label="${esc(w.teeth.legend)}">${legend}</ul>` +
    `<p class="sides" dir="auto">${esc(w.teeth.sides)}</p>` +
    `<div class="tpanels"><p class="thint">${esc(w.teeth.hint)}</p>${teeth.items.map((t) => toothPanelHtml(t, images, w, shared)).join('')}</div></section>`
  );
}

/** The link of the "I have a question" button: the clinic's number and a short fixed message. Nothing about the patient is in it. */
export function whatsappHref(number: string, text: string): string {
  return `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}

export function renderPatientPage(content: PageContent, images: Readonly<Record<string, string>> = {}, opts: RenderOptions = {}): string {
  const w = pageWords(content.lang);
  const rtl = content.lang === 'ar';
  const { clinic, progress } = content;
  const logo = isImage(clinic.logo) ? `<img src="${esc(clinic.logo)}" alt="">` : '';
  const head =
    clinic.name || clinic.doctor || logo
      ? `<header class="clinic">${logo}<div>${clinic.name ? `<strong><bdi>${esc(clinic.name)}</bdi></strong>` : ''}${clinic.doctor ? `<span><bdi>${esc(clinic.doctor)}</bdi></span>` : ''}</div></header>`
      : '';

  const shared = sharedPictures(content, images);
  const photos = photosHtml(content.photos, images, w, false, shared);
  const situation = photos ? `<section aria-labelledby="h-situation"><h2 id="h-situation">${esc(w.situation)}</h2>${photos}</section>` : '';
  const found = content.found.length
    ? `<section aria-labelledby="h-found"><h2 id="h-found">${esc(w.found)}</h2><ul class="lines">${content.found.map((l) => `<li>${esc(l.text)}</li>`).join('')}</ul></section>`
    : '';
  const plan = content.plan.length
    ? `<section aria-labelledby="h-plan"><h2 id="h-plan">${esc(w.plan)}</h2>${content.plan
        .map((g) => `<div class="group">${g.title.text ? `<h3>${esc(g.title.text)}</h3>` : ''}<ul class="lines">${g.lines.map((l) => `<li>${esc(l.text)}</li>`).join('')}</ul></div>`)
        .join('')}</section>`
    : '';
  const teeth = content.teeth?.items.length ? teethHtml(content.teeth, images, w, shared) : '';

  const countText = w.stepsDone(progress.done, progress.total);
  const journey =
    progress.total > 0
      ? `<section aria-labelledby="h-progress"><h2 id="h-progress">${esc(w.progress)}</h2>` +
        (content.milestone ? `<p class="milestone">${esc(w.milestone[content.milestone])}</p>` : '') +
        `<progress value="${progress.percent}" max="100" aria-label="${esc(countText)}">${progress.percent}%</progress>` +
        `<p class="count">${esc(countText)}</p>` +
        `<ol class="stages">${content.stages.map((s) => stageHtml(s, images, w, shared)).join('')}</ol></section>`
      : '';

  const visit = content.nextVisit ? `<section aria-labelledby="h-visit"><h2 id="h-visit">${esc(w.nextVisit)}</h2><p class="visit">${esc(content.nextVisit)}</p></section>` : '';
  const ask = content.whatsapp
    ? `<section aria-label="${esc(w.ask)}"><a class="btn" href="${esc(whatsappHref(content.whatsapp, w.askText))}" target="_blank" rel="noopener">${esc(w.ask)}</a><p class="hint">${esc(w.askHint)}</p></section>`
    : '';
  const origin = (opts.origin ?? '').replace(/\/+$/, '');
  const made = content.madeWith
    ? `<p class="made">${origin ? `<a href="${esc(origin)}/" target="_blank" rel="noopener">${esc(w.madeWith)}</a>` : esc(w.madeWith)}</p>`
    : '';

  return (
    `<!doctype html><html lang="${content.lang}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="light dark">` +
    // Only a page with tooth links needs it: see the note at the top of this file.
    `${teeth ? '<base href="about:srcdoc">' : ''}` +
    `<title>${esc(w.docTitle)}</title><style>${STYLE(content.lang, `${shared.size ? PICTURE_CSS : ''}${teeth ? TEETH_CSS : ''}`)}</style></head><body>${pictureDefs(shared, images)}<main class="page">` +
    head +
    `<div>${content.firstName ? `<p class="kicker"><bdi>${esc(w.hello(content.firstName))}</bdi></p>` : ''}<h1>${esc(w.title)}</h1><p class="intro">${esc(w.intro)}</p></div>` +
    situation +
    found +
    plan +
    teeth +
    journey +
    visit +
    ask +
    `<p class="private">${esc(w.private)}</p>` +
    made +
    `</main></body></html>`
  );
}
