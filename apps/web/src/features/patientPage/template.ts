import { esc } from '@/lib/text';
import { ARABIC_STACK } from '@/features/export/html/buildCaseHtml';
import { MOUTH_MAP_CSS, mouthMapSvg, mouthViewCss, type MouthMapGroup, type MouthMapTooth } from '@/features/specialties/widgets/teeth/mouthMap';
import { groupOfId, groupTeeth, type GroupId } from '@/features/specialties/widgets/teeth/toothGroups';
import type { BilingualContent, FoundLine, PageContent, PageFindingPhoto, PageGroup, PageLang, PageLinePhoto, PagePhoto, PageStage, PageStep, PageTeeth, PageTooth, PageToothState } from './content';
import { teethSummary } from './teethSummary';
import { imageSize } from './imageSize';
import { pageWords, type PageWords } from './pageWords';
import { stageIsOpen } from './stageOpen';
import { RETENTION_CSS, retentionCards } from './retention/cardsHtml';
import { formatTimeLabel } from './retention/time';

/**
 * The patient page as ONE standalone HTML document: inline styles, no script of any kind, nothing loaded from anywhere (the pictures are inside
 * it as data addresses). It is built on the dentist's device, encrypted there and shown to the patient in a frame that cannot run code, so it must
 * work as plain HTML and CSS. Every word that came from the dentist or the case goes through `esc`. Layout uses logical properties only (start / end),
 * so the same stylesheet serves left-to-right and right-to-left.
 *
 * TWO LANGUAGES, SWITCHED BY THE PATIENT, WITHOUT SCRIPT. The document holds an English copy and an Arabic copy of the page, side by side:
 *   <input type=radio name=lg id=lg-en checked> <input type=radio name=lg id=lg-ar>      (hidden by a clip, never `display:none`)
 *   <div class="lgbar">  two <label for=lg-en|lg-ar>: the visible switch  </div>
 *   <div class="L L-en" lang=en dir=ltr> … </div>   <div class="L L-ar" lang=ar dir=rtl> … </div>
 * The radios and the copies are siblings, so `#lg-ar:checked~.L-en{display:none}` hides the other copy (a copy that is `display:none` is out of the
 * accessibility tree too). The page OPENS IN ENGLISH. `<html>` says en / ltr, each copy says its own `lang` and `dir`, and the Arabic font stack sits on
 * `[lang=ar]`. What is the same in both is written ONCE: the style, the hidden SVG that holds every picture, the switch. What differs is written per copy,
 * and every id of a copy carries its language (`en-h-steps`, `ar-t16`, `mv-en-start`), so no id and no radio group is shared by the two copies.
 *
 * The order of a copy: the clinic, the greeting, the progress card (a ring and one warm sentence), "Your mouth", "What we found"
 * (the group of photos first, then the lines), "Step by step" (the timeline), the team, the next visit, the WhatsApp button. A page without teeth skips "Your mouth".
 *
 * "Your mouth": the mouth map of `mouthMap.ts` (one inline SVG whose tooth links go to `#<lang>-t<fdi>`), three buttons that change what the picture shows
 * (radio buttons hidden by a clip, never `display:none`, and `~` sibling rules keyed on CLASSES, so the two copies share the same few rules), a row of tooth
 * chips, the counts, and one SHEET per tooth. A sheet is a bottom sheet (a centred card on wide screens) that a style rule (`:target`) shows when a link to
 * it is tapped; Close and the dimmed backdrop are links to `#close`, which no element has, so nothing is scrolled to and the sheet simply stops being the
 * target. The frame fills the screen and the page scrolls inside it, so `position: fixed` pins the sheet to what the patient sees. No ancestor of a sheet
 * may get `transform`, `filter`, `contain` or `will-change`: that would make `fixed` mean "inside that ancestor". A sheet that is the target inside the
 * HIDDEN copy is never drawn (its copy is `display:none`), and the scroll lock (`html:has(…)`) only counts a sheet inside the copy that is showing.
 * Because the page lives in a `srcdoc` frame, whose base address is the app's own, a link that is only "#something" would load the app inside the frame:
 * the page therefore says `<base href="about:srcdoc">` (only when it has the teeth section).
 *
 * "WHAT WE FOUND" puts every photo BESIDE the problem it was linked to. The section opens with the general group (`photosHtml`): the ticked photos that are linked to no problem and sit on no step
 * (smile, front view, x-rays), in the order the dentist set, the before and the after side by side. Then come the findings, ONE list in the dentist's order (the order is his story, so a finding
 * with photos is not moved ahead of the others): a finding without a photo is a compact bullet; a finding with photos is a block, its words and, directly under them, ITS photos (`foundListHtml`):
 * one photo is the width of the block at a calm height, two sit side by side, three or more go two to a row (the odd last one across the row). A photo whose tooth or group has a sheet is a link
 * to that sheet (`#en-t47`), where it is shown big with the story of the tooth; a photo with no sheet is a plain picture. A photo linked to two problems is under both (another `<use>`).
 * DIAGNOSIS PHOTOS also sit in the sheet of their tooth or group (`findingPicsHtml`; where each one goes is decided in `findingPhotos.ts`).
 * With the build option `everyPhotoAtTop` (picture B of the owner's choice) the general group holds every ticked photo, so a linked photo is also there.
 *
 * A FINISHED STAGE is folded, but its ticked step photos are not hidden: its summary says "1 step · 2 photos" and shows a strip of thumbnails (first two and "+n"). The strip is part of the
 * summary, so a tap on it opens the stage like a tap anywhere on the line; it disappears while the stage is open (the photos are then under their steps).
 *
 * EVERY picture (and the clinic's logo) is written ONCE, as a `<symbol>` in a hidden SVG, and each place shows it with `<svg><use href="#ph1"/></svg>`:
 * a picture appears in both copies, often twice in one, and its bytes are never repeated. No script is involved.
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
const STYLE = (extra: string): string => `
:root{color-scheme:light dark;--tick:polygon(14% 52%,0 68%,38% 100%,100% 22%,86% 8%,38% 72%);--bg:#F4F8FA;--card:#FFFFFF;--ink:#14202A;--ink2:#46576A;--line:#D5E0E8;--accent:#066A8C;--accent-fill:#0780A6;--on-accent:#FFFFFF;--ok:#047857;--ok-soft:#E1F4EC;--now-soft:#E0F0F6;--track:#DCE6ED;--warn:#B45309;--warn-soft:#FDF1D7;--scrim:rgb(8 12 18/.5)}
@media (prefers-color-scheme:dark){:root{--bg:#0D151C;--card:#16212B;--ink:#EAF1F6;--ink2:#AEBDC9;--line:#2B3A48;--accent:#6FD6F2;--accent-fill:#35C3EA;--on-accent:#06222B;--ok:#34D399;--ok-soft:#0F3A2D;--now-soft:#12333F;--track:#2B3A48;--warn:#FBBF24;--warn-soft:#3A2A08;--scrim:rgb(0 0 0/.6)}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font-family:${SYSTEM_STACK};font-size:18px;line-height:1.65}
[lang=ar]{font-family:${ARABIC_STACK},${SYSTEM_STACK}}
.L-ar{display:none}
#lg-ar:checked~.L-en{display:none}
#lg-ar:checked~.L-ar{display:block}
.lgbar{max-width:640px;margin-inline:auto;padding:14px 16px 0}
.lgs{display:flex;gap:4px;padding:4px;border-radius:999px;background:var(--track)}
.lgs label{flex:1 1 0;display:flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:4px 12px;border:1px solid transparent;border-radius:999px;color:var(--ink2);font-size:17px;font-weight:600;line-height:1.25;text-align:center;cursor:pointer}
#lg-en:checked~.lgbar [for=lg-en],#lg-ar:checked~.lgbar [for=lg-ar]{background:var(--card);border-color:var(--accent);color:var(--ink);font-weight:700;box-shadow:0 1px 3px rgb(0 0 0/.18)}
#lg-en:checked~.lgbar [for=lg-en]::before,#lg-ar:checked~.lgbar [for=lg-ar]::before{content:"";flex:none;width:14px;height:14px;background:var(--accent);clip-path:var(--tick)}
#lg-en:focus-visible~.lgbar [for=lg-en],#lg-ar:focus-visible~.lgbar [for=lg-ar]{outline:3px solid var(--accent);outline-offset:2px}
.page{max-width:640px;margin-inline:auto;padding:20px 16px 56px;display:flex;flex-direction:column;gap:20px}
.clinic{display:flex;align-items:center;gap:12px;padding-block-end:4px}
.logo{display:block;flex:none;background:#fff;border-radius:10px;padding:4px;border:1px solid var(--line)}
.logo svg{display:block;height:38px;width:auto;max-width:110px}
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
figcaption{margin-block-start:6px;font-size:16px;color:var(--ink2);text-align:center}
.pair,.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.grid.one{grid-template-columns:1fr}
.pair+.grid,.grid+.pair{margin-block-start:12px}
.gp+.lines{margin-block-start:16px}
.sub{margin:22px 0 4px;font-size:17px;font-weight:700;color:var(--ink2)}
.lines.quiet{color:var(--ink2)}
.lines.quiet li::before{background:transparent;border:2px solid var(--ink2);box-sizing:border-box;width:11px;height:11px;inset-inline-start:0;inset-block-start:.65em}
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
.stage.flat{padding-inline-start:0}
.stage.flat::before{display:none}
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
.step .for{flex:0 0 100%;padding-inline-start:30px;font-size:15px;color:var(--ink2)}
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
${extra}`.replaceAll('\n', '');

/** Every picture is a symbol shown through `<use>`: these two rules are for those windows, and for the hidden SVG that holds the symbols. Only a page with a picture or a logo has them. */
const PICTURE_CSS = '.defs{position:absolute;width:0;height:0;overflow:hidden}svg.ph{display:block;width:100%;height:auto;border-radius:12px;background:var(--track)}.fpics{margin-block-start:12px}';

/**
 * Thumbnails (a folded stage's strip): a square window on the same symbol, at least 44 px; the strip of a stage is hidden while the stage is open.
 * Only a page that has a thumbnail carries these rules, so a page without any is written exactly as it always was.
 */
const THUMB_CSS =
  'svg.th{display:block;flex:none;width:52px;height:52px;border-radius:10px;background:var(--track)}' +
  '.ths{display:flex;flex-wrap:wrap;align-items:center;gap:6px}' +
  '.thn{display:inline-flex;align-items:center;justify-content:center;flex:none;min-width:44px;height:52px;padding:0 8px;border-radius:10px;background:var(--track);color:var(--ink2);font-size:16px;font-weight:700}' +
  '.stage>details>summary .ths{flex:1 1 100%;margin-block-start:6px}details[open]>summary .ths{display:none}';

/**
 * The photos under a finding (`.fb` is the finding's list item, `.fgr` its grid of photos). One photo is a calm window the width of the block, two sit side by side, more go two to a row and an odd
 * last one goes across the row. The windows are fixed in shape and crop the picture (the symbol is drawn with `slice`); the sheet shows the whole picture. A block has no bullet of its own on the
 * list item: its words carry the bullet, so the photos use the whole width of the section. Only a page with such a block carries these rules.
 */
const FOUND_CSS =
  '.lines li.fb{padding-inline-start:0;margin-block:16px}.lines li.fb::before{display:none}' +
  '.ft{position:relative;margin:0;padding-inline-start:22px}.ft::before{content:"";position:absolute;inset-inline-start:2px;inset-block-start:.75em;width:8px;height:8px;border-radius:50%;background:var(--accent-fill)}' +
  '.fgr{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-block-start:8px}.fgr.one{grid-template-columns:1fr}' +
  '.fgr svg.ph{height:auto;aspect-ratio:4/3}.fgr.one svg.ph{aspect-ratio:auto;height:min(56vw,340px)}' +
  '.fgr.many figure:last-child:nth-child(odd){grid-column:1/-1}.fgr.many figure:last-child:nth-child(odd) svg.ph{aspect-ratio:auto;height:min(56vw,340px)}' +
  '.fgr a.fl{display:block;border-radius:12px}.fgr figcaption{margin-block-start:4px;font-size:15px}';

/**
 * The styles of the "Your mouth" section: the map's own (`mouthMap.ts`; its base rules draw TODAY, so that is what shows whenever nothing else is
 * chosen), the two other views switched on by the radio buttons, the tabs, the chips, the counts and the sheets. Only a page with teeth carries them.
 * The view switches are keyed on the CLASSES of the radio buttons (`mv-start`, `mv-today`, `mv-plan`) and of the labels (`lb-…`), and every `~` rule stays
 * inside the one block that holds the radios, so the English copy and the Arabic copy use the same rules.
 */
const TEETH_CSS = `${MOUTH_MAP_CSS}${mouthViewCss({ start: '.mv-start:checked~.mwrap', plan: '.mv-plan:checked~.mwrap' })}
.thint{margin:0 0 14px;color:var(--ink2);font-size:16px}
.mwrap{max-width:420px;margin-inline:auto}
.mtabs{display:flex;gap:4px;margin-block-end:12px;padding:4px;border-radius:999px;background:var(--track)}
.mtabs label{flex:1 1 0;display:flex;align-items:center;justify-content:center;min-height:44px;padding:4px 8px;border:1px solid transparent;border-radius:999px;color:var(--ink2);font-size:16px;font-weight:600;line-height:1.25;text-align:center;cursor:pointer}
.mv-start:checked~.mtabs .lb-start,.mv-today:checked~.mtabs .lb-today,.mv-plan:checked~.mtabs .lb-plan{background:var(--card);border-color:var(--accent);color:var(--ink);font-weight:700;box-shadow:0 1px 3px rgb(0 0 0/.18)}
.mv-start:focus-visible~.mtabs .lb-start,.mv-today:focus-visible~.mtabs .lb-today,.mv-plan:focus-visible~.mtabs .lb-plan{outline:3px solid var(--accent);outline-offset:2px}
.mcap,.mleg{display:none}
.mv-start:checked~p.v-start,.mv-today:checked~p.v-today,.mv-plan:checked~p.v-plan{display:block}
.mv-start:checked~ul.v-start,.mv-today:checked~ul.v-today,.mv-plan:checked~ul.v-plan{display:flex}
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
.tchips li{max-width:100%}
.tchip.tgrp{max-width:100%;border-radius:22px;text-align:start;line-height:1.35}
.tgrp .gtx{min-width:0}
.tgrp .lgm{flex:none}
.tbg{padding:0 14px;text-align:start;line-height:1.3}
.also{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin-block-start:10px;font-size:16px;color:var(--ink2)}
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
@media (max-width:640px){.tsec{padding-inline:6px}.tsec .pad{margin-inline:12px}}
html:has(#lg-en:checked):has(.L-en .tp:target),html:has(#lg-ar:checked):has(.L-ar .tp:target){overflow:hidden}
.tp{display:none;position:fixed;inset:0;z-index:20;flex-direction:column;justify-content:flex-end}
.tp:target{display:flex}
.tp:focus{outline:none}
.scrim{position:absolute;inset:0;background:var(--scrim)}
.sheet{position:relative;max-height:86%;overflow-y:auto;overscroll-behavior:contain;background:var(--card);border:1px solid var(--line);border-radius:22px 22px 0 0}
.tp:target .sheet{animation:sheetin .22s ease-out}
.tp:target .scrim{animation:fadein .22s ease-out}
@keyframes sheetin{from{opacity:0;transform:translateY(28px)}}
/* gentle motion where the device asks for less (this page is a file and cannot read the app's Motion setting): the ring still fills and the sheets still arrive, about 1.6 times slower and without the long slide */
@media (prefers-reduced-motion:reduce){.rv{animation-duration:1.44s}details[open]>:not(summary){animation-duration:.24s}.tp:target .sheet{animation-name:sheetin-gentle;animation-duration:.35s}.tp:target .scrim{animation-duration:.35s}@keyframes sheetin-gentle{from{opacity:0;transform:translateY(12px)}}}
.shead{position:sticky;inset-block-start:0;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px 10px 18px;background:var(--card);border-block-end:1px solid var(--line)}
.shead h3{flex:1;min-width:0}
.story{padding:12px 18px calc(24px + env(safe-area-inset-bottom,0px))}
.tp h4{margin:16px 0 2px;font-size:16px;color:var(--ink2)}
.tp .tag.st-done{background:var(--ok-soft);color:var(--ok)}
.tp .tag.st-now,.tp .tag.st-planned{background:var(--now-soft);color:var(--accent)}
.tp .pics{margin-block-start:14px}
@media (min-width:700px){.tp{justify-content:center;align-items:center}.sheet{width:min(520px,calc(100% - 32px));max-height:80%;border-radius:22px}}`;

const mark = (cls: string): string => `<span class="${cls}" aria-hidden="true"></span>`;

/** One language's copy of the page: its words, and the prefix of every id inside it (`en-`, `ar-`). */
interface Copy {
  lang: PageLang;
  w: PageWords;
  /** Put before every id of the copy and before the `t` of its tooth links. */
  p: string;
}

/** The name of the switch, in both languages (the group has no copy of its own). */
const LANGUAGE_NAME = 'Language · اللغة';

/** The id of the clinic logo's symbol. */
const LOGO_ID = 'ph-logo';

/** A picture shown in the page: written once as a symbol (`id`) and shown through `<use>`; `w` and `h` give the proportions of its window. */
interface SharedPicture {
  id: string;
  w: number;
  h: number;
}
type Shared = ReadonlyMap<string, SharedPicture>;

/** Every picture the page shows (the first block's, a step's, a tooth's sheet's, in either language), each once, in the order they first appear. */
function sharedPictures(contents: readonly PageContent[], images: Readonly<Record<string, string>>): Map<string, SharedPicture> {
  const out = new Map<string, SharedPicture>();
  const add = (list: readonly PagePhoto[]) => {
    for (const p of list) {
      if (out.has(p.id) || !isImage(images[p.id])) continue;
      const size = imageSize(images[p.id]!) ?? { w: 4, h: 3 };
      out.set(p.id, { id: `ph${out.size + 1}`, w: size.w, h: size.h });
    }
  };
  for (const content of contents) {
    add(content.photos);
    for (const s of content.stages) for (const x of s.steps) add(x.photos ?? []);
    add(content.found.flatMap((l) => l.photos ?? []));
    add((content.alsoNoted ?? []).flatMap((l) => l.photos ?? []));
    for (const t of content.teeth?.items ?? []) add([...t.photos, ...(t.foundPhotos ?? [])]);
    for (const g of content.teeth?.groups ?? []) add([...g.photos, ...(g.foundPhotos ?? [])]);
  }
  return out;
}

/** The hidden SVG that holds each picture (and the logo) once. */
function pictureDefs(shared: Shared, images: Readonly<Record<string, string>>, logo: string | null, logoBox: { w: number; h: number } | null): string {
  const symbols = [...shared].map(
    ([id, s]) => `<symbol id="${s.id}" viewBox="0 0 ${s.w} ${s.h}"><image href="${esc(images[id]!)}" width="${s.w}" height="${s.h}" preserveAspectRatio="xMidYMid slice"/></symbol>`,
  );
  if (logo && logoBox) symbols.push(`<symbol id="${LOGO_ID}" viewBox="0 0 ${logoBox.w} ${logoBox.h}"><image href="${esc(logo)}" width="${logoBox.w}" height="${logoBox.h}" preserveAspectRatio="xMidYMid meet"/></symbol>`);
  return symbols.length ? `<svg class="defs" width="0" height="0" aria-hidden="true">${symbols.join('')}</svg>` : '';
}

/** A picture and its word. A photo of the first block says nothing when it is neither the before nor the after; a photo under a step says "during treatment". */
function figure(p: PagePhoto, w: PageWords, onStep: boolean, shared: Shared): string {
  const cap = p.role === 'before' ? w.before : p.role === 'after' ? w.after : onStep ? w.during : '';
  const sym = shared.get(p.id);
  if (!sym) return '';
  const pic = `<svg class="ph" viewBox="0 0 ${sym.w} ${sym.h}" style="aspect-ratio:${sym.w}/${sym.h}" aria-hidden="true"><use href="#${sym.id}"/></svg>`;
  const words = cap || p.caption || '';
  return `<figure>${pic}${words ? `<figcaption>${esc(words)}</figcaption>` : ''}</figure>`;
}

/** Pictures in the page's own way: the before and the after side by side, then the others in a grid. `onStep`: they hang under a step of the journey. */
function photosHtml(photos: readonly PagePhoto[], w: PageWords, onStep: boolean, shared: Shared): string {
  const shown = photos.filter((p) => shared.has(p.id));
  if (!shown.length) return '';
  // The general group keeps the order the dentist set: the before and the after sit side by side where the first of them stands, the others follow in their order (runs of them are one grid).
  if (!onStep) {
    const b = shown.find((p) => p.role === 'before');
    const a = shown.find((p) => p.role === 'after');
    const parts: string[] = [];
    let run: PagePhoto[] = [];
    const flush = () => {
      if (run.length) parts.push(`<div class="grid${run.length === 1 ? ' one' : ''}">${run.map((p) => figure(p, w, onStep, shared)).join('')}</div>`);
      run = [];
    };
    for (const p of shown) {
      if (b && a && (p === b || p === a)) {
        if (p === (shown.indexOf(b) < shown.indexOf(a) ? b : a)) {
          flush();
          parts.push(`<div class="pair">${figure(b, w, onStep, shared)}${figure(a, w, onStep, shared)}</div>`);
        }
      } else run.push(p);
    }
    flush();
    return parts.join('');
  }
  const before = shown.find((p) => p.role === 'before');
  const after = shown.find((p) => p.role === 'after');
  const rest = shown.filter((p) => !(before && after && (p === before || p === after)));
  const pair = before && after ? `<div class="pair">${figure(before, w, onStep, shared)}${figure(after, w, onStep, shared)}</div>` : '';
  const grid = rest.length ? `<div class="grid${rest.length === 1 ? ' one' : ''}">${rest.map((p) => figure(p, w, onStep, shared)).join('')}</div>` : '';
  return pair + grid;
}

/**
 * The diagnosis photos of "What we found": a picture of the finding and, when the place has several lines, the words of the line it belongs to (nothing clinical of its own).
 * The same `<use>` of the one symbol as every other picture of the page.
 */
function findingPicsHtml(photos: readonly PageFindingPhoto[], shared: Shared): string {
  const shown = photos.filter((p) => shared.has(p.id));
  if (!shown.length) return '';
  const one = (p: PageFindingPhoto): string => {
    const sym = shared.get(p.id)!;
    const pic = `<svg class="ph" viewBox="0 0 ${sym.w} ${sym.h}" style="aspect-ratio:${sym.w}/${sym.h}" aria-hidden="true"><use href="#${sym.id}"/></svg>`;
    return `<figure>${pic}${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}</figure>`;
  };
  return `<div class="grid fpics${shown.length === 1 ? ' one' : ''}">${shown.map(one).join('')}</div>`;
}

/** How many thumbnails a row or a strip shows before it says "+n". */
const THUMBS = 2;

/** A square thumbnail of a picture: the page's one symbol again, cropped to a square window (no extra bytes). */
function thumbHtml(id: string, shared: Shared): string {
  const sym = shared.get(id)!;
  return `<svg class="th" viewBox="0 0 ${sym.w} ${sym.h}" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><use href="#${sym.id}"/></svg>`;
}

/** The first two thumbnails of the pictures that exist, and "+n" for the rest. `ids` are already known to be in `shared`. */
function thumbsHtml(ids: readonly string[], shared: Shared): string {
  const more = ids.length - THUMBS;
  return ids.slice(0, THUMBS).map((id) => thumbHtml(id, shared)).join('') + (more > 0 ? `<span class="thn" aria-hidden="true"><bdi dir="ltr" translate="no">+${more}</bdi></span>` : '');
}

/**
 * A photo under its finding: the picture in a window that crops it (the sheet shows the whole of it), and, when the photo has a sheet in this copy, a link to that sheet (the whole picture is the
 * target, named for a screen reader as the tooth or group and "1 photo"). The words under it are its caption (the one tooth it was taken for), else "Before" / "After" for the pair of the case.
 * The same `<use>` of the one symbol as every other place of the picture.
 */
function lineFigure(p: PageLinePhoto, shared: Shared, sheets: ReadonlyMap<string, string>, k: Copy): string {
  const sym = shared.get(p.id);
  if (!sym) return '';
  const pic = `<svg class="ph" viewBox="0 0 ${sym.w} ${sym.h}" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><use href="#${sym.id}"/></svg>`;
  const name = p.sheet ? sheets.get(p.sheet) : undefined;
  const shown = name ? `<a class="fl" href="#${k.p}${p.sheet}" aria-label="${esc(`${name}${k.lang === 'ar' ? '، ' : ', '}${k.w.photoCount(1)}`)}">${pic}</a>` : pic;
  const words = p.caption || (p.role === 'before' ? k.w.before : p.role === 'after' ? k.w.after : '');
  return `<figure>${shown}${words ? `<figcaption>${esc(words)}</figcaption>` : ''}</figure>`;
}

/** The finding lines of "What we found" as ONE list, in the dentist's order: a line without a photo is a bullet, a line with photos is a block (its words, then its photos). */
function foundListHtml(content: PageContent, shared: Shared, k: Copy, lines: readonly FoundLine[] = content.found, quiet = false): string {
  if (!lines.length) return '';
  // The sheets that exist in this copy, by id, with the name a link to each is given.
  const sheets = new Map<string, string>([
    ...(content.teeth?.groups ?? []).map((g) => [`g-${g.id}`, g.name.text] as const),
    ...(content.teeth?.items ?? []).map((t) => [`t${t.fdi}`, k.w.teeth.badge(t.label)] as const),
  ]);
  const items = lines.map((l) => {
    const figures = (l.photos ?? []).filter((p) => shared.has(p.id)).map((p) => lineFigure(p, shared, sheets, k));
    if (!figures.length) return `<li>${esc(l.text)}</li>`;
    return `<li class="fb"><p class="ft">${esc(l.text)}</p><div class="fgr ${figures.length === 1 ? 'one' : figures.length === 2 ? 'two' : 'many'}">${figures.join('')}</div></li>`;
  });
  return `<ul class="lines${quiet ? ' quiet' : ''}">${items.join('')}</ul>`;
}

const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
const nameOf = (t: PageTooth, w: PageWords): string => (w.teeth.lowerName ? lowerFirst(t.name) : t.name);

/** A tooth's state as the mark of the chips and of the legend. */
const cueOf = (state: PageTooth['state']): string => (state === 'planned' ? 'plan' : state);

/** Where a badge under a step leads: a tooth's story, or the story of a group of teeth ("Your upper teeth"). */
interface About {
  /** The id of the sheet without the copy's prefix (`t16`, `g-upper`). */
  id: string;
  /** What the badge says, and its accessible name. */
  text: string;
  aria: string;
  /** A tooth badge shows the number (read left to right whatever the language); a group badge shows words. */
  group: boolean;
}

/** The label of a group wherever it is a link or a chip: its name, and what it is treated with ("Your upper teeth · Night guard"). */
function groupWhat(g: PageGroup, w: PageWords): string {
  return g.plan.length === 1 ? g.plan[0]!.text : g.plan.length > 1 ? w.teeth.group.treatments(g.plan.length) : '';
}
const groupLabel = (g: PageGroup, w: PageWords): string => {
  const what = groupWhat(g, w);
  return what ? `${g.name.text} · ${what}` : g.name.text;
};

/** What each step is about, by the step's key (turned around from `tooth.steps[].key` and `group.steps[].key`), the groups first, then the teeth in the order they are listed. */
function aboutByStep(teeth: PageTeeth | undefined, w: PageWords): Map<string, About[]> {
  const out = new Map<string, About[]>();
  const add = (key: string, a: About) => out.set(key, [...(out.get(key) ?? []), a]);
  for (const g of teeth?.groups ?? []) for (const x of g.steps) add(x.key, { id: `g-${g.id}`, text: g.name.text, aria: g.name.text, group: true });
  for (const t of teeth?.items ?? []) for (const x of t.steps) add(x.key, { id: `t${t.fdi}`, text: t.label, aria: w.teeth.badge(t.label), group: false });
  return out;
}

/** Put a name or a number into the place of a sentence's place-holder, marked `translate="no"` so a translator (the phone's or the browser's) leaves it as written. The words around it stay translatable. */
const SLOT_A = String.fromCharCode(0xe000);
const SLOT_B = String.fromCharCode(0xe001);
function around(sentence: (name: string) => string, name: string, attrs = 'translate="no"'): string {
  const parts = sentence(SLOT_A).split(SLOT_A);
  if (parts.length !== 2) return esc(sentence(name));
  return `${esc(parts[0]!)}<bdi ${attrs}>${esc(name)}</bdi>${esc(parts[1]!)}`;
}

/** "3 of 8" in the progress ring: the two numbers are kept as written by a translator, the word between them is not. */
function ringCountHtml(w: PageWords, done: number, total: number): string {
  const first = (w.ringCount as (a: unknown, b: unknown) => string)(SLOT_A, SLOT_B).split(SLOT_A);
  const second = (first[1] ?? '').split(SLOT_B);
  if (first.length !== 2 || second.length !== 2) return esc(w.ringCount(done, total));
  return `${esc(first[0]!)}<bdi translate="no">${done}</bdi>${esc(second[0]!)}<bdi translate="no">${total}</bdi>${esc(second[1]!)}`;
}

/** Up to this many tooth badges sit in the open under a step; more of them go inside a small `<details>`. */
const BADGES_OPEN = 6;

/** The badges of what a step is about: 44 px links to those teeth's (or that group's) sheets, a tooth's number written in the dentist's system. */
function badgesHtml(list: readonly About[], k: Copy): string {
  if (!list.length) return '';
  const one = (a: About) => `<a class="tb${a.group ? ' tbg' : ''}" href="#${k.p}${a.id}" aria-label="${esc(a.aria)}">${a.group ? `<bdi>${esc(a.text)}</bdi>` : `<bdi dir="ltr" translate="no">${esc(a.text)}</bdi>`}</a>`;
  const all = `<div class="tbs">${list.map(one).join('')}</div>`;
  return list.length > BADGES_OPEN ? `<details class="tmore"><summary>${esc(k.w.teeth.more(list.length))}</summary>${all}</details>` : all;
}

function stepHtml(s: PageStep, w: PageWords, shared: Shared, badges: ReadonlyMap<string, About[]>, k: Copy): string {
  const word = s.status === 'done' ? w.step.done : w.step.next;
  const tail = s.status === 'now' ? `<span class="now-tag">${esc(w.step.now)}</span>` : `<span class="sr"> (${esc(word)})</span>`;
  const pics = photosHtml(s.photos ?? [], w, true, shared);
  const about = badgesHtml(badges.get(s.key) ?? [], k);
  const forWords = s.forAll ? w.step.forAll : s.for?.length ? w.step.for(s.for.join(w.step.and)) : '';
  const forHtml = forWords ? `<span class="for"><bdi>${esc(forWords)}</bdi></span>` : '';
  return `<li class="step is-${s.status}">${mark('sm')}<span class="txt">${esc(s.text)}${tail}</span>${forHtml}${pics ? `<div class="sp">${pics}</div>` : ''}${about ? `<div class="tbw">${about}</div>` : ''}</li>`;
}

/** One stage of the timeline: a closed or open `<details>` whose summary is the stage's title, its word and how many steps it has. */
function stageHtml(s: PageStage, open: boolean, shared: Shared, badges: ReadonlyMap<string, About[]>, k: Copy): string {
  const { w } = k;
  // PROTOTYPE (flat steps): no heading, no fold: the steps are the list
  if (s.flat) return `<li class="stage flat is-${s.state}"><ul class="steps">${s.steps.map((x) => stepHtml(x, w, shared, badges, k)).join('')}</ul></li>`;
  const word = s.state === 'done' ? w.stage.done : s.state === 'current' ? w.stage.current : w.stage.todo;
  // A folded stage still shows its ticked photos: the count and a strip of thumbnails on the closed line (both are hidden / harmless once the stage is open).
  const pics = open ? [] : [...new Set(s.steps.flatMap((x) => (x.photos ?? []).map((p) => p.id)))].filter((id) => shared.has(id));
  const count = pics.length ? `${w.stage.count(s.steps.length)} · ${w.photoCount(pics.length)}` : w.stage.count(s.steps.length);
  return (
    `<li class="stage is-${s.state}">${mark('mark')}<details${open ? ' open' : ''}><summary>` +
    `<h3>${esc(s.title.text)}</h3><span class="tag">${esc(word)}</span><span class="cnt">${esc(count)}</span>${pics.length ? `<span class="ths">${thumbsHtml(pics, shared)}</span>` : ''}</summary>` +
    (s.owner ? `<p class="meta"><span class="owner"><bdi>${around(w.with, s.owner)}</bdi></span></p>` : '') +
    `<ul class="steps">${s.steps.map((x) => stepHtml(x, w, shared, badges, k)).join('')}</ul></details></li>`
  );
}

/** "Your treatment team": a name, the specialty and role in plain words, and the stages that dentist looks after. No script, no link. */
function teamHtml(content: PageContent, k: Copy): string {
  if (!content.team?.length) return '';
  const { w } = k;
  const sep = k.lang === 'ar' ? '، ' : ', ';
  const items = content.team.map((r) => {
    const role = r.role === 'lead' ? w.team.lead : r.role === 'contributor' ? w.team.colleague : '';
    const sub = [r.specialty, role].filter(Boolean).join(' · ');
    return (
      `<li><strong><bdi translate="no">${esc(r.name)}</bdi></strong>${sub ? `<span class="owner"><bdi>${esc(sub)}</bdi></span>` : ''}` +
      (r.stages.length ? `<span class="owner"><bdi>${esc(w.team.stages(r.stages.join(sep)))}</bdi></span>` : '') +
      '</li>'
    );
  });
  return `<section aria-labelledby="${k.p}h-team"><h2 id="${k.p}h-team">${esc(w.team.title)}</h2><ul class="team">${items.join('')}</ul></section>`;
}

/** "Step by step": every stage; the finished ones are closed, the others open; when every stage is finished the last one stays open. */
function timelineHtml(content: PageContent, shared: Shared, k: Copy): string {
  if (content.progress.total <= 0) return '';
  const badges = aboutByStep(content.teeth, k.w);
  return (
    `<section aria-labelledby="${k.p}h-steps"><h2 id="${k.p}h-steps">${esc(k.w.timeline)}</h2>` +
    `<ol class="stages">${content.stages.map((s, i) => stageHtml(s, stageIsOpen(content, i), shared, badges, k)).join('')}</ol></section>`
  );
}

/** The progress card: the ring (its value is a dash worked out here, so no script and no `pathLength`), the milestone sentence and a pill with the next visit. */
function progressHtml(content: PageContent, k: Copy): string {
  const { progress } = content;
  if (progress.total <= 0) return '';
  const { w } = k;
  const { on, off } = ringDash(progress.percent);
  const sentence = w.stepsDone(progress.done, progress.total);
  const value = progress.percent > 0 ? `<circle class="rv" cx="60" cy="60" r="${RING_R}" transform="rotate(-90 60 60)" stroke-dasharray="${on} ${off}"/>` : '';
  return (
    `<section class="pcard" aria-labelledby="${k.p}h-progress"><h2 id="${k.p}h-progress">${esc(w.progress)}</h2><div class="prow">` +
    `<div class="ring"><svg viewBox="0 0 120 120" role="img" aria-label="${esc(sentence)}"><circle class="rt" cx="60" cy="60" r="${RING_R}"/>${value}</svg>` +
    `<div class="rc" aria-hidden="true"><b>${ringCountHtml(w, progress.done, progress.total)}</b><span>${esc(w.ringCaption)}</span></div></div>` +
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

/** Everything one sheet holds, whether it is a tooth's or a group's. */
interface Sheet {
  /** The id of the sheet without the copy's prefix, and the id of its heading. */
  id: string;
  headingId: string;
  /** The heading, already escaped. */
  heading: string;
  state: PageToothState;
  found: PageTooth['found'];
  plan: PageTooth['plan'];
  planTitle: string;
  steps: PageTooth['steps'];
  photos: PageTooth['photos'];
  /** The diagnosis photos of "What we found". */
  foundPhotos: readonly PageFindingPhoto[];
  /** Links to the groups a tooth is also part of (already built), or ''. */
  also: string;
}

/**
 * The sheet of one tooth or one group: hidden until a link to it is tapped (`.tp:target`). Its story: what we found, the plan, what is done so far,
 * what is still to do (the step that is happening now is flagged), then its photos.
 */
function sheetHtml(o: Sheet, shared: Shared, k: Copy): string {
  const { w } = k;
  const pics = photosHtml(o.photos, w, true, shared);
  const foundPics = findingPicsHtml(o.foundPhotos, shared);
  const lines = (list: PageTooth['found']) => `<ul class="lines">${list.map((l) => `<li>${esc(l.text)}</li>`).join('')}</ul>`;
  const steps = (list: PageTooth['steps']) => `<ul class="steps">${list.map((x) => toothStepHtml(x, w)).join('')}</ul>`;
  const done = o.steps.filter((x) => x.status === 'done');
  const left = o.steps.filter((x) => x.status !== 'done');
  return (
    `<div id="${k.p}${o.id}" class="tp" role="dialog" aria-labelledby="${k.p}${o.headingId}" tabindex="-1">` +
    `<a class="scrim" href="#close" tabindex="-1" aria-hidden="true"></a>` +
    `<div class="sheet" tabindex="-1"><div class="shead"><h3 id="${k.p}${o.headingId}">${o.heading}</h3><a class="close" href="#close">${esc(w.teeth.sheet.close)}</a></div>` +
    `<div class="story"><p class="meta"><span class="tag st-${o.state}">${esc(w.teeth.state[o.state])}</span></p>` +
    o.also +
    (o.found.length || foundPics ? `<h4>${esc(w.teeth.found)}</h4>${o.found.length ? lines(o.found) : ''}${foundPics}` : '') +
    (o.plan.length ? `<h4>${esc(o.planTitle)}</h4>${lines(o.plan)}` : '') +
    (done.length ? `<h4>${esc(w.teeth.sheet.done)}</h4>${steps(done)}` : '') +
    (left.length ? `<h4>${esc(w.teeth.sheet.todo)}</h4>${steps(left)}` : '') +
    (pics ? `<div class="pics">${pics}</div>` : '') +
    `</div></div></div>`
  );
}

/** One tooth's sheet. A tooth that is also part of a group says so, with a link to the group's sheet. */
function toothSheetHtml(t: PageTooth, groups: ReadonlyMap<GroupId, PageGroup>, shared: Shared, k: Copy): string {
  const { w } = k;
  const also = (t.groups ?? []).flatMap((id) => (groups.has(id) ? [groups.get(id)!] : []));
  return sheetHtml(
    {
      id: `t${t.fdi}`,
      headingId: `th${t.fdi}`,
      heading: `<bdi>${around((label) => w.teeth.heading(label, nameOf(t, w)), t.label, 'dir="ltr" translate="no"')}</bdi>`,
      state: t.state,
      found: t.found,
      plan: t.plan,
      planTitle: w.teeth.plan,
      steps: t.steps,
      photos: t.photos,
      foundPhotos: t.foundPhotos ?? [],
      also: also.length
        ? `<div class="also"><span>${esc(w.teeth.group.also)}</span>${also.map((g) => `<a class="tb tbg" href="#${k.p}g-${g.id}"><bdi>${esc(groupLabel(g, w))}</bdi></a>`).join('')}</div>`
        : '',
    },
    shared,
    k,
  );
}

/** One group's sheet: the group's name, what was found on all of it, its plan, its steps, its photos. */
function groupSheetHtml(g: PageGroup, shared: Shared, k: Copy): string {
  return sheetHtml({ id: `g-${g.id}`, headingId: `gh-${g.id}`, heading: `<bdi>${esc(g.name.text)}</bdi>`, state: g.state, found: g.found, plan: g.plan, planTitle: k.w.teeth.group.plan, steps: g.steps, photos: g.photos, foundPhotos: g.foundPhotos ?? [], also: '' }, shared, k);
}

/** The two views besides today's, and today's, as radio buttons. Today's is checked: it is what shows when nothing else is chosen. */
const VIEWS = ['start', 'today', 'plan'] as const;

/** The "Your mouth" section: the map with its three views, the chips, the counts, and the sheets. */
function teethHtml(content: PageContent, teeth: PageTeeth, shared: Shared, k: Copy): string {
  const { w } = k;
  const groups = teeth.groups ?? [];
  const listed = new Map<string, MouthMapTooth>(teeth.items.map((t) => [t.fdi, { today: t.state, start: true, end: true, aria: w.teeth.aria(t.label, nameOf(t, w), w.teeth.state[t.state]) }] as const));
  // A group is drawn once, as a band behind its teeth (the teeth that are only part of it are plain); the biggest group first.
  const bands: MouthMapGroup[] = groups.map((g) => ({ id: g.id, teeth: groupTeeth(groupOfId(g.id), teeth.dentition), today: g.state, start: true, end: true, aria: w.teeth.group.aria(g.name.text, groupWhat(g, w), w.teeth.state[g.state]) }));
  const map = mouthMapSvg({ system: teeth.system, dentition: teeth.dentition, listed, groups: bands, label: w.teeth.title, right: w.teeth.right, left: w.teeth.left, idPrefix: k.p });
  // The radios of the two copies are two groups (`mv-en`, `mv-ar`): choosing a view in one never touches the other.
  const radios = VIEWS.map((v) => `<input class="sr mv mv-${v}" type="radio" name="mv-${k.lang}" id="mv-${k.lang}-${v}" autocomplete="off" aria-describedby="mv-${k.lang}-d"${v === 'today' ? ' checked' : ''}>`).join('');
  const tabs = `<div class="mtabs pad">${VIEWS.map((v) => `<label class="lb-${v}" for="mv-${k.lang}-${v}">${esc(w.teeth.view[v])}</label>`).join('')}</div>`;
  const caps = VIEWS.map((v) => `<p class="mcap pad v-${v}">${esc(w.teeth.cap[v])}</p>`).join('');
  const item = (cls: string, word: string) => `<li><span class="lgm ${cls}" aria-hidden="true"></span>${esc(word)}</li>`;
  const legends = [
    `<ul class="mleg pad v-start">${item('start', w.teeth.legend.start)}</ul>`,
    `<ul class="mleg pad v-today">${(['done', 'now', 'planned'] as const).map((s) => item(cueOf(s), w.teeth.state[s])).join('')}</ul>`,
    `<ul class="mleg pad v-plan">${item('end', w.teeth.legend.end)}</ul>`,
  ].join('');

  const groupChips = groups.map(
    (g) =>
      `<li><a class="tchip tgrp" href="#${k.p}g-${g.id}" aria-label="${esc(w.teeth.group.aria(g.name.text, groupWhat(g, w), w.teeth.state[g.state]))}"><span class="lgm ${cueOf(g.state)}"></span><span class="gtx">${esc(groupLabel(g, w))}</span></a></li>`,
  );
  const chips =
    groupChips.join('') +
    teeth.items
    .map(
      (t) =>
        `<li><a class="tchip" href="#${k.p}t${t.fdi}" aria-label="${esc(w.teeth.aria(t.label, nameOf(t, w), w.teeth.state[t.state]))}"><span class="lgm ${cueOf(t.state)}"></span><bdi dir="ltr" translate="no">${esc(t.label)}</bdi></a></li>`,
    )
    .join('');

  const sum = teethSummary(content);
  // A group is one area of the mouth, so with a group the counts speak of areas, never of a number of teeth.
  const teethDone = groups.length ? w.teeth.group.areasDone : w.teeth.sum.teethDone;
  const teethTodo = groups.length ? w.teeth.group.areasTodo : w.teeth.sum.teethTodo;
  const row = (word: string, n: number) => `<div class="srow"><dt>${esc(word)}</dt><dd translate="no">${n}</dd></div>`;
  const haveSteps = sum.steps.total > 0;
  const box = (cls: string, title: string, rows: string) => `<div class="sbox${cls}"><h3>${esc(title)}</h3><dl>${rows}</dl></div>`;
  const counts =
    `<div class="sum pad">` +
    box(' is-done', w.teeth.sum.done, row(teethDone, sum.teeth.done) + (haveSteps ? row(w.teeth.sum.stepsDone, sum.steps.done) : '')) +
    box('', w.teeth.sum.todo, row(teethTodo, sum.teeth.total - sum.teeth.done) + (haveSteps ? row(w.teeth.sum.stepsLeft, sum.steps.left) : '')) +
    `</div>`;
  const cheer = content.milestone ? `<p class="cheer pad">${esc(w.teeth.cheer[content.milestone])}</p>` : '';
  const now = content.stages.flatMap((s) => s.steps).find((x) => x.status === 'now');
  const next = now ? `<div class="nextb pad"><p class="nextl">${esc(w.teeth.next(now.text))}</p>${badgesHtml(aboutByStep(teeth, w).get(now.key) ?? [], k)}</div>` : '';

  return (
    `<section class="tsec" aria-labelledby="${k.p}h-teeth"><h2 id="${k.p}h-teeth" class="pad">${esc(w.teeth.title)}</h2><p class="thint pad">${esc(groups.length ? w.teeth.group.hint : w.teeth.hint)}</p>` +
    `<div class="mm">${radios}<span id="mv-${k.lang}-d" class="sr">${esc(w.teeth.views)}</span>${tabs}<div class="mwrap">${map.svg}</div>${caps}${legends}</div>` +
    `<p class="chipsT pad">${esc(w.teeth.chips)}</p><ul class="tchips pad">${chips}</ul>` +
    counts +
    cheer +
    next +
    groups.map((g) => groupSheetHtml(g, shared, k)).join('') +
    teeth.items.map((t) => toothSheetHtml(t, new Map(groups.map((g) => [g.id, g] as const)), shared, k)).join('') +
    `</section>`
  );
}

/** The link of the "I have a question" button: the clinic's number and a short fixed message. Nothing about the patient is in it. */
export function whatsappHref(number: string, text: string): string {
  return `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}

/** The before and the after picture of the case, side by side, for the celebration card ('' when the page does not show both). */
function pairHtml(content: PageContent, w: PageWords, shared: Shared): string {
  const all = [...content.photos, ...content.found.flatMap((l) => l.photos ?? []), ...(content.alsoNoted ?? []).flatMap((l) => l.photos ?? [])];
  const before = all.find((p) => p.role === 'before');
  const after = all.find((p) => p.role === 'after');
  return before && after ? photosHtml([before, after], w, false, shared) : '';
}

/** One language's copy of the page, as the `<main>` it is made of. */
function copyHtml(content: PageContent, k: Copy, shared: Shared, logoBox: { w: number; h: number } | null, origin: string): string {
  const { w } = k;
  const { clinic } = content;
  const logo = logoBox ? `<span class="logo"><svg viewBox="0 0 ${logoBox.w} ${logoBox.h}" aria-hidden="true" style="aspect-ratio:${logoBox.w}/${logoBox.h}"><use href="#${LOGO_ID}"/></svg></span>` : '';
  const head =
    clinic.name || clinic.doctor || logo
      ? `<header class="clinic">${logo}<div>${clinic.name ? `<strong><bdi translate="no">${esc(clinic.name)}</bdi></strong>` : ''}${clinic.doctor ? `<span><bdi translate="no">${esc(clinic.doctor)}</bdi></span>` : ''}</div></header>`
      : '';

  // The general group of photos (the ones linked to no problem and on no step), then the findings, each with its own photos under it.
  const photos = photosHtml(content.photos, w, false, shared);
  const foundList = foundListHtml(content, shared, k);
  // The findings that are not problems come after the problems, quietly, under their own small heading.
  const noted = content.alsoNoted?.length ? `<h3 class="sub" id="${k.p}h-noted">${esc(w.alsoNoted)}</h3>${foundListHtml(content, shared, k, content.alsoNoted, true)}` : '';
  const found =
    content.found.length || content.alsoNoted?.length || photos
      ? `<section aria-labelledby="${k.p}h-found"><h2 id="${k.p}h-found">${esc(w.found)}</h2>${photos ? `<div class="gp">${photos}</div>` : ''}${foundList}${noted}</section>`
      : '';
  const teeth = content.teeth?.items.length || content.teeth?.groups?.length ? teethHtml(content, content.teeth, shared, k) : '';

  // The cards that bring the patient back (visit, delay, care, finish, notifications): written hidden, shown by the page's parent on the day. With the visit card the static "next visit" section steps aside (`vstatic`).
  const facts = content.retention;
  const cards = facts
    ? retentionCards({
        content,
        facts,
        lang: k.lang,
        p: k.p,
        wa: (text) => (content.whatsapp ? whatsappHref(content.whatsapp, text) : null),
        pair: pairHtml(content, w, shared),
        visitLabel: content.nextVisit,
        timeLabel: facts.visit?.time ? formatTimeLabel(facts.visit.time, k.lang) : null,
      })
    : { top: '', afterProgress: '', visit: '' };
  const visit = content.nextVisit ? `<section${cards.visit ? ' class="vstatic"' : ''} aria-labelledby="${k.p}h-visit"><h2 id="${k.p}h-visit">${esc(w.nextVisit)}</h2><p class="visit">${esc(content.nextVisit)}</p></section>${cards.visit}` : '';
  const ask = content.whatsapp
    ? `<section aria-label="${esc(w.ask)}"><a class="btn" href="${esc(whatsappHref(content.whatsapp, w.askText))}" target="_blank" rel="noopener">${esc(w.ask)}</a><p class="hint">${esc(w.askHint)}</p></section>`
    : '';
  const made = content.madeWith
    ? `<p class="made">${origin ? `<a href="${esc(origin)}/" target="_blank" rel="noopener">${esc(w.madeWith)}</a>` : esc(w.madeWith)}</p>`
    : '';

  return (
    `<main class="page">` +
    head +
    `<div>${content.firstName ? `<p class="kicker"><bdi>${around(w.hello, content.firstName)}</bdi></p>` : ''}<h1>${esc(w.title)}</h1><p class="intro">${esc(w.intro)}</p></div>` +
    cards.top +
    progressHtml(content, k) +
    cards.afterProgress +
    teeth +
    found +
    timelineHtml(content, shared, k) +
    teamHtml(content, k) +
    visit +
    ask +
    `<p class="private">${esc(w.private)}</p>` +
    made +
    `</main>`
  );
}

export function renderPatientPage(contents: BilingualContent, images: Readonly<Record<string, string>> = {}, opts: RenderOptions = {}): string {
  const en: Copy = { lang: 'en', w: pageWords('en'), p: 'en-' };
  const ar: Copy = { lang: 'ar', w: pageWords('ar'), p: 'ar-' };
  const origin = (opts.origin ?? '').replace(/\/+$/, '');
  const shared = sharedPictures([contents.en, contents.ar], images);
  const logo = isImage(contents.en.clinic.logo) ? contents.en.clinic.logo : null;
  const logoBox = logo ? imageSize(logo) ?? { w: 1, h: 1 } : null;
  const hasTeeth = [contents.en, contents.ar].some((c) => !!c.teeth?.items.length || !!c.teeth?.groups?.length);
  const copy = (k: Copy, content: PageContent) => `<div class="L L-${k.lang}" lang="${k.lang}" dir="${k.lang === 'ar' ? 'rtl' : 'ltr'}">${copyHtml(content, k, shared, logoBox, origin)}</div>`;

  // The switch: two radio buttons first (so that `~` reaches both copies), then the labels the patient sees, then the copies.
  const radios =
    `<input class="sr lg" type="radio" name="lg" id="lg-en" value="en" autocomplete="off" aria-describedby="lg-d" checked>` +
    `<input class="sr lg" type="radio" name="lg" id="lg-ar" value="ar" autocomplete="off" aria-describedby="lg-d">` +
    `<span id="lg-d" class="sr">${esc(LANGUAGE_NAME)}</span>`;
  const bar = `<div class="lgbar"><div class="lgs" role="group" aria-label="${esc(LANGUAGE_NAME)}"><label for="lg-en" lang="en">English</label><label for="lg-ar" lang="ar">العربية</label></div></div>`;

  const body = bar + copy(en, contents.en) + copy(ar, contents.ar);
  const thumbs = (body.includes('<svg class="th"') ? THUMB_CSS : '') + (body.includes('<li class="fb">') ? FOUND_CSS : '') + (contents.en.retention ? RETENTION_CSS : '');

  return (
    `<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="light dark">` +
    // What the page's parent needs to decide, on the patient's phone, which cards are due today (still no script in the page itself).
    `${contents.en.retention ? `<meta name="cc-retention" content="${esc(JSON.stringify(contents.en.retention))}">` : ''}` +
    // Only a page with tooth links needs it: see the note at the top of this file.
    `${hasTeeth ? '<base href="about:srcdoc">' : ''}` +
    `<title>${esc(en.w.docTitle)} · ${esc(ar.w.docTitle)}</title><style>${STYLE(`${shared.size || logo ? PICTURE_CSS : ''}${thumbs}${hasTeeth ? TEETH_CSS : ''}`)}</style></head><body>` +
    pictureDefs(shared, images, logo, logoBox) +
    radios +
    body +
    `</body></html>`
  );
}
