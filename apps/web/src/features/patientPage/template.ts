import { esc } from '@/lib/text';
import { ARABIC_STACK } from '@/features/export/html/buildCaseHtml';
import { MOUTH_MAP_CSS, mouthMapSvg, mouthViewCss, type MouthMapTooth } from '@/features/specialties/widgets/teeth/mouthMap';
import { teethSummary, type PageContent, type PagePhoto, type PageStage, type PageStep, type PageTeeth, type PageTooth } from './content';
import { imageSize } from './imageSize';
import { pageWords, type PageWords } from './pageWords';

/**
 * The patient page as ONE standalone HTML document: inline styles, no script of any kind, nothing loaded from anywhere (the pictures are inside
 * it as data addresses). It is built on the dentist's device, encrypted there and shown to the patient in a frame that cannot run code, so it must
 * work as plain HTML and CSS. Every word that came from the dentist or the case goes through `esc`. Layout uses logical properties only (start / end),
 * so the same stylesheet serves left-to-right and right-to-left.
 *
 * The order of the page: the clinic, the greeting, the progress card (a ring and one warm sentence), "Your mouth", "Your situation" (photos), "What we
 * found", "Step by step" (the timeline), the next visit, the WhatsApp button. A page without teeth skips "Your mouth".
 *
 * "Your mouth": the mouth map of `mouthMap.ts` (one inline SVG whose tooth links go to `#t<fdi>`), three buttons that change what the picture shows
 * (radio buttons hidden by a clip, never `display:none`, and `~` sibling rules: no script, no `:has()`), a row of tooth chips, the counts, and one SHEET
 * per tooth. A sheet is a bottom sheet (a centred card on wide screens) that a style rule (`:target`) shows when a link to it is tapped; Close and the
 * dimmed backdrop are links to `#close`, which no element has, so nothing is scrolled to and the sheet simply stops being the target. The frame fills
 * the screen and the page scrolls inside it, so `position: fixed` pins the sheet to what the patient sees. No ancestor of a sheet may get `transform`,
 * `filter`, `contain` or `will-change`: that would make `fixed` mean "inside that ancestor". Because the page lives in a `srcdoc` frame, whose base
 * address is the app's own, a link that is only "#something" would load the app inside the frame: the page therefore says `<base href="about:srcdoc">`
 * (only when it has the teeth section).
 *
 * A picture that appears in more than one place (under its step AND in the sheet of a tooth) is written ONCE, as a `<symbol>` in a hidden SVG, and every
 * place shows it with `<svg><use href="#ph1"/></svg>`: no script, and the bytes are never repeated. A picture that appears once stays a plain `<img>`.
 */

export interface RenderOptions {
  /** The app's own address, for the "Made with CaseCapture" link. Left out = the line is printed without a link. */
  origin?: string;
}

const SYSTEM_STACK = "system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";

/** Only a picture written into the page as a data address is ever used as a source. */
const isImage = (v: string | null | undefined): v is string => !!v && /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v);

/** The ring of the progress card: a circle of radius 52 whose length is `RING_C`. The value is drawn as a dash of that length, from 12 o'clock, clockwise. */
const RING_R = 52;
const RING_C = 2 * Math.PI * RING_R;
const round2 = (v: number): number => Math.round(v * 100) / 100;

/** The dash of the ring for a percentage: how much of the circle is drawn, and how much is left empty. */
export function ringDash(percent: number): { on: number; off: number } {
  const p = Math.min(100, Math.max(0, percent));
  const on = round2((RING_C * p) / 100);
  return { on, off: Math.max(0, round2(RING_C - on)) };
}

/** The page's own small palette, as variables, with the dark variant: strong contrast in both. */
const STYLE = (lang: 'ar' | 'en', extra: string): string => `
:root{color-scheme:light dark;--tick:polygon(14% 52%,0 68%,38% 100%,100% 22%,86% 8%,38% 72%);--bg:#F4F8FA;--card:#FFFFFF;--ink:#14202A;--ink2:#46576A;--line:#D5E0E8;--accent:#066A8C;--accent-fill:#0780A6;--on-accent:#FFFFFF;--ok:#047857;--ok-soft:#E1F4EC;--now-soft:#E0F0F6;--track:#DCE6ED;--warn:#B45309;--warn-soft:#FDF1D7;--scrim:rgb(8 12 18/.5)}
@media (prefers-color-scheme:dark){:root{--bg:#0D151C;--card:#16212B;--ink:#EAF1F6;--ink2:#AEBDC9;--line:#2B3A48;--accent:#6FD6F2;--accent-fill:#35C3EA;--on-accent:#06222B;--ok:#34D399;--ok-soft:#0F3A2D;--now-soft:#12333F;--track:#2B3A48;--warn:#FBBF24;--warn-soft:#3A2A08;--scrim:rgb(0 0 0/.6)}}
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
figure{margin:0}
figure img{display:block;width:100%;height:auto;border-radius:12px;background:var(--track)}
figcaption{margin-block-start:6px;font-size:16px;color:var(--ink2);text-align:center}
.pair,.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.grid.one{grid-template-columns:1fr}
.pair+.grid,.grid+.pair{margin-block-start:12px}
.prow{display:flex;flex-wrap:wrap;align-items:center;gap:14px 20px}
.ring{position:relative;flex:none;width:124px;height:124px}
.ring svg{display:block;width:100%;height:100%}
.rt,.rv{fill:none;stroke-width:10}
.rt{stroke:var(--track)}
.rv{stroke:var(--ok);stroke-linecap:round;animation:ringfill .9s ease-out}
@keyframes ringfill{from{stroke-dasharray:0 ${Math.ceil(RING_C)}}}
.rc{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;line-height:1.2}
.rc b{font-size:22px}
.rc span{max-width:84px;font-size:14px;color:var(--ink2)}
.pside{flex:1 1 150px;min-width:0}
@media (max-width:420px){.ring{width:112px;height:112px}.rc b{font-size:19px}.rc span{font-size:13px}.milestone{font-size:18px}}
.milestone{margin:0;font-size:19px;font-weight:700;line-height:1.5}
.pill{display:inline-block;margin:12px 0 0;padding:6px 14px;border-radius:16px;background:var(--now-soft);color:var(--accent);font-size:16px;font-weight:700;line-height:1.4}
.stages{margin-block-start:4px}
.stage{position:relative;padding-inline-start:44px;padding-block-end:8px}
.stage:last-child{padding-block-end:0}
.stage::before{content:"";position:absolute;inset-inline-start:13px;inset-block-start:38px;inset-block-end:-4px;width:2px;background:var(--line)}
.stage:last-child::before{display:none}
.mark{position:absolute;inset-inline-start:0;inset-block-start:10px;width:28px;height:28px;border-radius:50%;border:3px solid var(--line);background:var(--card)}
.is-done>.mark{background:var(--ok);border-color:var(--ok)}
.is-done>.mark::after{content:"";position:absolute;inset:6px 5px;background:var(--card);clip-path:var(--tick)}
.is-current>.mark{border-color:var(--accent-fill);background:var(--now-soft)}
.is-current>.mark::after{content:"";position:absolute;inset:5px;border-radius:50%;background:var(--accent-fill)}
.stage>details>summary{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:0 10px;min-height:44px;padding-block:6px;padding-inline-end:36px;cursor:pointer;list-style:none;border-radius:10px}
.stage>details>summary h3{flex:1 1 100%}
summary::-webkit-details-marker{display:none}
.stage>details>summary::after,.tmore>summary::after{content:"";position:absolute;inset-inline-end:8px;inset-block-start:50%;width:16px;height:16px;margin-block-start:-8px;background:currentColor;opacity:.7;clip-path:polygon(8% 30%,50% 72%,92% 30%,100% 38%,50% 88%,0 38%)}
details[open]>summary::after{transform:rotate(180deg)}
details[open]>:not(summary){animation:fadein .15s ease-out}
@keyframes fadein{from{opacity:0}}
summary:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.cnt{font-size:16px;color:var(--ink2)}
.meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin:0}
.tag{display:inline-block;padding:1px 10px;border-radius:999px;font-size:15px;font-weight:700;background:var(--track);color:var(--ink)}
.is-done>details>summary .tag{background:var(--ok-soft);color:var(--ok)}
.is-current>details>summary .tag{background:var(--now-soft);color:var(--accent)}
.owner{font-size:16px;color:var(--ink2)}
.team{list-style:none;margin:0;padding:0}.team li{display:flex;flex-direction:column;gap:2px;margin-block:12px}.team strong{font-size:19px}
.steps{margin-block-start:8px}
.step{position:relative;display:flex;flex-wrap:wrap;align-items:flex-start;gap:10px;padding-block:5px}
.sp{flex:0 0 100%;padding-inline-start:30px;margin-block:6px 8px}
.sp figcaption{font-size:15px}
.sm{flex:none;position:relative;width:20px;height:20px;margin-block-start:5px;border-radius:50%;border:2px solid var(--line);background:var(--card)}
.step.is-done .sm{background:var(--ok);border-color:var(--ok)}
.step.is-done .sm::after{content:"";position:absolute;inset:4px 3px;background:var(--card);clip-path:var(--tick)}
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
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
${extra}`.replaceAll('\n', '');

/** Only a page that shows a picture in several places needs these two rules. */
const PICTURE_CSS = '.defs{position:absolute;width:0;height:0;overflow:hidden}svg.ph{display:block;width:100%;height:auto;border-radius:12px;background:var(--track)}';

/**
 * The styles of the "Your mouth" section: the map's own (`mouthMap.ts`; its base rules draw TODAY, so that is what shows whenever nothing else is
 * chosen), the two other views switched on by the radio buttons, the tabs, the chips, the counts and the sheets. Only a page with teeth carries them.
 */
const TEETH_CSS = `${MOUTH_MAP_CSS}${mouthViewCss({ start: '#mv-start:checked~.mwrap', plan: '#mv-plan:checked~.mwrap' })}
.thint{margin:0 0 14px;color:var(--ink2);font-size:16px}
.mwrap{max-width:420px;margin-inline:auto}
.mtabs{display:flex;gap:4px;margin-block-end:12px;padding:4px;border-radius:999px;background:var(--track)}
.mtabs label{flex:1 1 0;display:flex;align-items:center;justify-content:center;min-height:44px;padding:4px 8px;border:1px solid transparent;border-radius:999px;color:var(--ink2);font-size:16px;font-weight:600;line-height:1.25;text-align:center;cursor:pointer}
#mv-start:checked~.mtabs [for=mv-start],#mv-today:checked~.mtabs [for=mv-today],#mv-plan:checked~.mtabs [for=mv-plan]{background:var(--card);border-color:var(--accent);color:var(--ink);font-weight:700;box-shadow:0 1px 3px rgb(0 0 0/.18)}
#mv-start:focus-visible~.mtabs [for=mv-start],#mv-today:focus-visible~.mtabs [for=mv-today],#mv-plan:focus-visible~.mtabs [for=mv-plan]{outline:3px solid var(--accent);outline-offset:2px}
.mcap,.mleg{display:none}
#mv-start:checked~p.v-start,#mv-today:checked~p.v-today,#mv-plan:checked~p.v-plan{display:block}
#mv-start:checked~ul.v-start,#mv-today:checked~ul.v-today,#mv-plan:checked~ul.v-plan{display:flex}
.mcap{margin:6px 0 0;text-align:center;color:var(--ink2);font-size:16px}
.mleg{flex-wrap:wrap;justify-content:center;gap:6px 18px;margin:8px 0 0;font-size:16px;color:var(--ink2)}
.mleg li{display:flex;align-items:center;gap:8px}
.lgm{position:relative;display:inline-block;flex:none;width:20px;height:20px;border-radius:50%;border:2px solid var(--accent);background:var(--card)}
.lgm.plan{border-style:dashed}
.lgm.done{background:var(--ok);border-color:var(--ok)}
.lgm.done::after{content:"";position:absolute;inset:4px 3px;background:var(--card);clip-path:var(--tick)}
.lgm.now{background:var(--accent-fill);border-color:var(--accent-fill)}
.lgm.now::after{content:"";position:absolute;inset:4px;border-radius:50%;background:var(--card)}
.lgm.start{background:var(--warn-soft);border-color:var(--warn)}
.lgm.start::after{content:"";position:absolute;inset:3px;background:var(--warn);clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%)}
.lgm.end{background:var(--ok-soft);border-color:var(--ok)}
.lgm.end::after{content:"";position:absolute;inset:4px 3px;background:var(--ok);clip-path:var(--tick)}
.tb,.tchip,.close,.tmore>summary{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;border:1px solid var(--line);border-radius:999px;font-size:16px;font-weight:700;text-decoration:none}
.tb{padding:0 10px;background:var(--card);color:var(--accent)}
.tchip{gap:8px;padding:6px 14px;background:var(--card);color:var(--ink)}
.close{flex:none;padding:0 16px;background:var(--bg);color:var(--accent)}
.tmore>summary{position:relative;padding-inline:14px 38px;background:var(--card);color:var(--accent);cursor:pointer;list-style:none}
.tbw{flex:0 0 100%;padding-inline-start:30px}
.tbs{display:flex;flex-wrap:wrap;gap:6px}
.tmore>.tbs{margin-block-start:6px}
.chipsT{margin:18px 0 0;font-size:16px;font-weight:700;color:var(--ink2)}
.tchips{display:flex;flex-wrap:wrap;gap:8px;margin-block:6px 0}
.sum{display:grid;grid-template-columns:repeat(auto-fit,minmax(132px,1fr));gap:10px;margin-block-start:18px}
.sbox{padding:12px 14px;border:1px solid var(--line);border-radius:14px;background:var(--bg)}
.sbox h3{margin:0 0 4px;font-size:16px;color:var(--ink2)}
.sbox.is-done h3{color:var(--ok)}
.sbox dl{margin:0}
.srow{display:flex;align-items:baseline;gap:8px;margin-block:2px}
.srow dd{order:-1;min-width:1.5ch;margin:0;font-size:24px;font-weight:700;line-height:1.3}
.srow dt{font-size:16px;line-height:1.35;color:var(--ink2)}
.cheer{margin:14px 0 0;text-align:center;font-weight:600}
.nextb{margin-block-start:12px}
.nextl{margin:0 0 6px;font-weight:700}
@media (max-width:640px){#teeth{padding-inline:6px}#teeth .pad{margin-inline:12px}}
html:has(.tp:target){overflow:hidden}
.tp{display:none;position:fixed;inset:0;z-index:20;flex-direction:column;justify-content:flex-end}
.tp:target{display:flex}
.tp:focus{outline:none}
.scrim{position:absolute;inset:0;background:var(--scrim)}
.sheet{position:relative;max-height:86%;overflow-y:auto;overscroll-behavior:contain;background:var(--card);border:1px solid var(--line);border-radius:22px 22px 0 0}
.tp:target .sheet{animation:sheetin .22s ease-out}
.tp:target .scrim{animation:fadein .22s ease-out}
@keyframes sheetin{from{opacity:0;transform:translateY(28px)}}
.shead{position:sticky;inset-block-start:0;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px 10px 18px;background:var(--card);border-block-end:1px solid var(--line)}
.shead h3{flex:1;min-width:0}
.story{padding:12px 18px calc(24px + env(safe-area-inset-bottom,0px))}
.tp h4{margin:16px 0 2px;font-size:16px;color:var(--ink2)}
.tp .tag.st-done{background:var(--ok-soft);color:var(--ok)}
.tp .tag.st-now,.tp .tag.st-planned{background:var(--now-soft);color:var(--accent)}
.tp .pics{margin-block-start:14px}
@media (min-width:700px){.tp{justify-content:center;align-items:center}.sheet{width:min(520px,calc(100% - 32px));max-height:80%;border-radius:22px}}`;

const mark = (cls: string): string => `<span class="${cls}" aria-hidden="true"></span>`;

/** A picture shown in several places: written once as a symbol (`id`), shown through `<use>`; `w` and `h` give the proportions of its window. */
interface SharedPicture {
  id: string;
  w: number;
  h: number;
}
type Shared = ReadonlyMap<string, SharedPicture>;

/** The pictures that are shown in more than one place of the page (the first block, a step, a tooth's sheet), in the order they first appear. */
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

const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
const nameOf = (t: PageTooth, w: PageWords): string => (w.teeth.lowerName ? lowerFirst(t.name) : t.name);

/** A tooth's state as the mark of the chips and of the legend. */
const cueOf = (state: PageTooth['state']): string => (state === 'planned' ? 'plan' : state);

/** The teeth a step is about, by the step's key (turned around from `tooth.steps[].key`), in the order the teeth are listed. */
function teethByStep(teeth: PageTeeth | undefined): Map<string, PageTooth[]> {
  const out = new Map<string, PageTooth[]>();
  for (const t of teeth?.items ?? []) {
    for (const x of t.steps) {
      const list = out.get(x.key);
      if (list) list.push(t);
      else out.set(x.key, [t]);
    }
  }
  return out;
}

/** Up to this many tooth badges sit in the open under a step; more of them go inside a small `<details>`. */
const BADGES_OPEN = 6;

/** The badges of the teeth a step is about: 44 px links to those teeth's sheets, the number written in the dentist's system. */
function badgesHtml(list: readonly PageTooth[], w: PageWords): string {
  if (!list.length) return '';
  const all = `<div class="tbs">${list.map((t) => `<a class="tb" href="#t${t.fdi}" aria-label="${esc(w.teeth.badge(t.label))}"><bdi dir="ltr">${esc(t.label)}</bdi></a>`).join('')}</div>`;
  return list.length > BADGES_OPEN ? `<details class="tmore"><summary>${esc(w.teeth.more(list.length))}</summary>${all}</details>` : all;
}

function stepHtml(s: PageStep, images: Readonly<Record<string, string>>, w: PageWords, shared: Shared, badges: ReadonlyMap<string, PageTooth[]>): string {
  const word = s.status === 'done' ? w.step.done : w.step.next;
  const tail = s.status === 'now' ? `<span class="now-tag">${esc(w.step.now)}</span>` : `<span class="sr"> (${esc(word)})</span>`;
  const pics = photosHtml(s.photos ?? [], images, w, true, shared);
  const about = badgesHtml(badges.get(s.key) ?? [], w);
  return `<li class="step is-${s.status}">${mark('sm')}<span class="txt">${esc(s.text)}${tail}</span>${pics ? `<div class="sp">${pics}</div>` : ''}${about ? `<div class="tbw">${about}</div>` : ''}</li>`;
}

/** One stage of the timeline: a closed or open `<details>` whose summary is the stage's title, its word and how many steps it has. */
function stageHtml(s: PageStage, open: boolean, images: Readonly<Record<string, string>>, w: PageWords, shared: Shared, badges: ReadonlyMap<string, PageTooth[]>): string {
  const word = s.state === 'done' ? w.stage.done : s.state === 'current' ? w.stage.current : w.stage.todo;
  return (
    `<li class="stage is-${s.state}">${mark('mark')}<details${open ? ' open' : ''}><summary>` +
    `<h3>${esc(s.title.text)}</h3><span class="tag">${esc(word)}</span><span class="cnt">${esc(w.stage.count(s.steps.length))}</span></summary>` +
    (s.owner ? `<p class="meta"><span class="owner"><bdi>${esc(w.with(s.owner))}</bdi></span></p>` : '') +
    `<ul class="steps">${s.steps.map((x) => stepHtml(x, images, w, shared, badges)).join('')}</ul></details></li>`
  );
}

/** "Your treatment team": a name, the specialty and role in plain words, and the stages that dentist looks after. No script, no link. */
function teamHtml(content: PageContent, w: PageWords): string {
  if (!content.team?.length) return '';
  const sep = content.lang === 'ar' ? '، ' : ', ';
  const items = content.team.map((r) => {
    const role = r.role === 'lead' ? w.team.lead : r.role === 'contributor' ? w.team.colleague : '';
    const sub = [r.specialty, role].filter(Boolean).join(' · ');
    return (
      `<li><strong><bdi>${esc(r.name)}</bdi></strong>${sub ? `<span class="owner"><bdi>${esc(sub)}</bdi></span>` : ''}` +
      (r.stages.length ? `<span class="owner"><bdi>${esc(w.team.stages(r.stages.join(sep)))}</bdi></span>` : '') +
      '</li>'
    );
  });
  return `<section aria-labelledby="h-team"><h2 id="h-team">${esc(w.team.title)}</h2><ul class="team">${items.join('')}</ul></section>`;
}

/** "Step by step": every stage; the finished ones are closed, the others open; when every stage is finished the last one stays open. */
function timelineHtml(content: PageContent, images: Readonly<Record<string, string>>, w: PageWords, shared: Shared): string {
  if (content.progress.total <= 0) return '';
  const badges = teethByStep(content.teeth);
  const allDone = content.stages.length > 0 && content.stages.every((s) => s.state === 'done');
  const last = content.stages.length - 1;
  return (
    `<section aria-labelledby="h-steps"><h2 id="h-steps">${esc(w.timeline)}</h2>` +
    `<ol class="stages">${content.stages.map((s, i) => stageHtml(s, s.state !== 'done' || (allDone && i === last), images, w, shared, badges)).join('')}</ol></section>`
  );
}

/** The progress card: the ring (its value is a dash worked out here, so no script and no `pathLength`), the milestone sentence and a pill with the next visit. */
function progressHtml(content: PageContent, w: PageWords): string {
  const { progress } = content;
  if (progress.total <= 0) return '';
  const { on, off } = ringDash(progress.percent);
  const sentence = w.stepsDone(progress.done, progress.total);
  const value = progress.percent > 0 ? `<circle class="rv" cx="60" cy="60" r="${RING_R}" transform="rotate(-90 60 60)" stroke-dasharray="${on} ${off}"/>` : '';
  return (
    `<section class="pcard" aria-labelledby="h-progress"><h2 id="h-progress">${esc(w.progress)}</h2><div class="prow">` +
    `<div class="ring"><svg viewBox="0 0 120 120" role="img" aria-label="${esc(sentence)}"><circle class="rt" cx="60" cy="60" r="${RING_R}"/>${value}</svg>` +
    `<div class="rc" aria-hidden="true"><b>${esc(w.ringCount(progress.done, progress.total))}</b><span>${esc(w.ringCaption)}</span></div></div>` +
    `<div class="pside">${content.milestone ? `<p class="milestone">${esc(w.milestone[content.milestone])}</p>` : ''}` +
    `${content.nextVisit ? `<p class="pill">${esc(w.visitPill(content.nextVisit))}</p>` : ''}</div></div></section>`
  );
}

/** One step of a tooth's sheet: its state in words (a screen reader hears it; "now" is also written). */
function toothStepHtml(x: PageTooth['steps'][number], w: PageWords): string {
  const word = x.status === 'done' ? w.step.done : w.step.next;
  const tail = x.status === 'now' ? `<span class="now-tag">${esc(w.step.now)}</span>` : `<span class="sr"> (${esc(word)})</span>`;
  return `<li class="step is-${x.status}">${mark('sm')}<span class="txt">${esc(x.text)}${tail}</span></li>`;
}

/**
 * The sheet of one tooth: hidden until a link to it is tapped (`.tp:target`). Its story: what we found, the plan for this tooth, what is done so far,
 * what is still to do (the step that is happening now is flagged), then its photos.
 */
function toothSheetHtml(t: PageTooth, images: Readonly<Record<string, string>>, w: PageWords, shared: Shared): string {
  const pics = photosHtml(t.photos, images, w, true, shared);
  const lines = (list: PageTooth['found']) => `<ul class="lines">${list.map((l) => `<li>${esc(l.text)}</li>`).join('')}</ul>`;
  const steps = (list: PageTooth['steps']) => `<ul class="steps">${list.map((x) => toothStepHtml(x, w)).join('')}</ul>`;
  const done = t.steps.filter((x) => x.status === 'done');
  const left = t.steps.filter((x) => x.status !== 'done');
  return (
    `<div id="t${t.fdi}" class="tp" role="dialog" aria-labelledby="th${t.fdi}" tabindex="-1">` +
    `<a class="scrim" href="#close" tabindex="-1" aria-hidden="true"></a>` +
    `<div class="sheet"><div class="shead"><h3 id="th${t.fdi}"><bdi>${esc(w.teeth.heading(t.label, nameOf(t, w)))}</bdi></h3><a class="close" href="#close">${esc(w.teeth.sheet.close)}</a></div>` +
    `<div class="story"><p class="meta"><span class="tag st-${t.state}">${esc(w.teeth.state[t.state])}</span></p>` +
    (t.found.length ? `<h4>${esc(w.teeth.found)}</h4>${lines(t.found)}` : '') +
    (t.plan.length ? `<h4>${esc(w.teeth.plan)}</h4>${lines(t.plan)}` : '') +
    (done.length ? `<h4>${esc(w.teeth.sheet.done)}</h4>${steps(done)}` : '') +
    (left.length ? `<h4>${esc(w.teeth.sheet.todo)}</h4>${steps(left)}` : '') +
    (pics ? `<div class="pics">${pics}</div>` : '') +
    `</div></div></div>`
  );
}

/** The two views besides today's, and today's, as radio buttons. Today's is checked: it is what shows when nothing else is chosen. */
const VIEWS = ['start', 'today', 'plan'] as const;

/** The "Your mouth" section: the map with its three views, the chips, the counts, and the sheets. */
function teethHtml(content: PageContent, teeth: PageTeeth, images: Readonly<Record<string, string>>, w: PageWords, shared: Shared): string {
  const listed = new Map<string, MouthMapTooth>(teeth.items.map((t) => [t.fdi, { today: t.state, start: true, end: true, aria: w.teeth.aria(t.label, nameOf(t, w), w.teeth.state[t.state]) }] as const));
  const map = mouthMapSvg({ system: teeth.system, dentition: teeth.dentition, listed, label: w.teeth.title, right: w.teeth.right, left: w.teeth.left });
  const radios = VIEWS.map((v) => `<input class="sr mv" type="radio" name="mv" id="mv-${v}" autocomplete="off" aria-describedby="mv-d"${v === 'today' ? ' checked' : ''}>`).join('');
  const tabs = `<div class="mtabs pad">${VIEWS.map((v) => `<label for="mv-${v}">${esc(w.teeth.view[v])}</label>`).join('')}</div>`;
  const caps = VIEWS.map((v) => `<p class="mcap pad v-${v}">${esc(w.teeth.cap[v])}</p>`).join('');
  const item = (cls: string, word: string) => `<li><span class="lgm ${cls}" aria-hidden="true"></span>${esc(word)}</li>`;
  const legends = [
    `<ul class="mleg pad v-start">${item('start', w.teeth.legend.start)}</ul>`,
    `<ul class="mleg pad v-today">${(['done', 'now', 'planned'] as const).map((k) => item(cueOf(k), w.teeth.state[k])).join('')}</ul>`,
    `<ul class="mleg pad v-plan">${item('end', w.teeth.legend.end)}</ul>`,
  ].join('');

  const chips = teeth.items
    .map(
      (t) =>
        `<li><a class="tchip" href="#t${t.fdi}" aria-label="${esc(w.teeth.aria(t.label, nameOf(t, w), w.teeth.state[t.state]))}"><span class="lgm ${cueOf(t.state)}"></span><bdi dir="ltr">${esc(t.label)}</bdi></a></li>`,
    )
    .join('');

  const sum = teethSummary(content);
  const row = (word: string, n: number) => `<div class="srow"><dt>${esc(word)}</dt><dd>${n}</dd></div>`;
  const haveSteps = sum.steps.total > 0;
  const box = (cls: string, title: string, rows: string) => `<div class="sbox${cls}"><h3>${esc(title)}</h3><dl>${rows}</dl></div>`;
  const counts =
    `<div class="sum pad">` +
    box(' is-done', w.teeth.sum.done, row(w.teeth.sum.teethDone, sum.teeth.done) + (haveSteps ? row(w.teeth.sum.stepsDone, sum.steps.done) : '')) +
    box('', w.teeth.sum.todo, row(w.teeth.sum.teethTodo, sum.teeth.total - sum.teeth.done) + (haveSteps ? row(w.teeth.sum.stepsLeft, sum.steps.left) : '')) +
    `</div>`;
  const cheer = content.milestone ? `<p class="cheer pad">${esc(w.teeth.cheer[content.milestone])}</p>` : '';
  const now = content.stages.flatMap((s) => s.steps).find((x) => x.status === 'now');
  const next = now ? `<div class="nextb pad"><p class="nextl">${esc(w.teeth.next(now.text))}</p>${badgesHtml(teethByStep(teeth).get(now.key) ?? [], w)}</div>` : '';

  return (
    `<section id="teeth" aria-labelledby="h-teeth"><h2 id="h-teeth" class="pad">${esc(w.teeth.title)}</h2><p class="thint pad">${esc(w.teeth.hint)}</p>` +
    `<div class="mm">${radios}<span id="mv-d" class="sr">${esc(w.teeth.views)}</span>${tabs}<div class="mwrap">${map.svg}</div>${caps}${legends}</div>` +
    `<p class="chipsT pad">${esc(w.teeth.chips)}</p><ul class="tchips pad">${chips}</ul>` +
    counts +
    cheer +
    next +
    teeth.items.map((t) => toothSheetHtml(t, images, w, shared)).join('') +
    `</section>`
  );
}

/** The link of the "I have a question" button: the clinic's number and a short fixed message. Nothing about the patient is in it. */
export function whatsappHref(number: string, text: string): string {
  return `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}

export function renderPatientPage(content: PageContent, images: Readonly<Record<string, string>> = {}, opts: RenderOptions = {}): string {
  const w = pageWords(content.lang);
  const rtl = content.lang === 'ar';
  const { clinic } = content;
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
  const teeth = content.teeth?.items.length ? teethHtml(content, content.teeth, images, w, shared) : '';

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
    progressHtml(content, w) +
    teeth +
    situation +
    found +
    timelineHtml(content, images, w, shared) +
    teamHtml(content, w) +
    visit +
    ask +
    `<p class="private">${esc(w.private)}</p>` +
    made +
    `</main></body></html>`
  );
}
