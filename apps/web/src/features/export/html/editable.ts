/**
 * THE EDITABLE CASE PAGE (the page the "link for another app" shows inside another company's system). It is the very page a share link shows (`buildCaseHtml`), with small buttons added:
 * tick / untick a step, add a photo to a step, edit a plan line, add a photo to a diagnosis line. The buttons exist ONLY in this mode: every other page (files, share links, the patient page)
 * is built without `editable` and is exactly what it was.
 *
 * The page cannot change anything itself. It runs in a sandboxed frame (scripts allowed, no same-origin access, nothing of ours reachable), and a button only sends a message to the page
 * around it: `{ type: 'cc-edit', v: 1, action, ... }`. The outer page (features/team/link/AppLinkPage.tsx) checks every message strictly against what it just drew and writes the change into the
 * case; anything else it ignores. The frame also reports how far it is scrolled (`{ type: 'cc-pos', top, left }`) so a rebuilt page can be put back to the same place.
 */

/** The words on the buttons, in the page's own language (set by the builder; the template has no dictionary of its own). */
export interface EditWords {
  tick: string;
  untick: string;
  photo: string;
  editPlan: string;
  dxPhoto: string;
}

export interface EditableOptions {
  /**
   * The STORED key of every step, per stage id, in the order the stage lists its steps. The page may show the steps in another language (app-written words are translated for display),
   * but a tick is always filed under the key the case itself uses.
   */
  stepKeys: Record<string, string[]>;
  /** The ids of the case's plan rows (those with a label), in order. */
  planIds: string[];
  /** The diagnosis lines that take a photo: the words as the page prints them, in order. Their numbers are what a button sends. */
  dxLines: string[];
  words: EditWords;
  /** Where to scroll back to after the page was rebuilt (from the last `cc-pos` message), or none. */
  restore?: { top: number; left: number } | null;
}

/** Lucide's `circle-check`, `camera` and `pencil` as inline pictures (the page has no external file). The tick's check shows only while the button is pressed. */
const svg = (inner: string): string => `<svg class="ed-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${inner}</svg>`;
export const EDIT_ICONS: Record<'tick' | 'stepPhoto' | 'dxPhoto' | 'plan', string> = {
  tick: svg('<circle cx="12" cy="12" r="9"/><path class="ed-ck" d="m8 12.5 3 3 5-6"/>'),
  stepPhoto: svg('<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>'),
  dxPhoto: svg('<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>'),
  plan: svg('<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>'),
};

/**
 * The buttons' look. The page's own colour variables, so it follows whichever look the page has; a 28 px button with a 44 px tap area; a visible focus ring; no animation at all.
 * Logical properties only (right-to-left follows the page). Dropped when the page is printed.
 */
export const EDIT_CSS =
  '.ed-b{-webkit-appearance:none;appearance:none;position:relative;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:28px;height:28px;margin:-4px 3px;padding:0;border:1px solid var(--line);border-radius:999px;background:transparent;color:var(--ink);cursor:pointer;vertical-align:middle;font:inherit;line-height:1;-webkit-tap-highlight-color:transparent}' +
  '.ed-b::after{content:"";position:absolute;top:-8px;right:-8px;bottom:-8px;left:-8px}' +
  '.ed-i{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}' +
  '.ed-b:hover{border-color:var(--a)}.ed-b:focus-visible{outline:3px solid var(--a);outline-offset:2px}' +
  '.ed-tick .ed-ck{opacity:0}.ed-tick[aria-pressed=true]{background:var(--a);border-color:var(--a);color:var(--ona)}.ed-tick[aria-pressed=true] .ed-ck{opacity:1}' +
  '.ed-b[data-busy]{opacity:.45;pointer-events:none}' +
  '.ed-plan{margin-inline-start:8px}.ed-dxPhoto{margin-inline-start:8px}' +
  '.tchips span.ed-chip{display:inline-flex;align-items:center;flex-wrap:nowrap;gap:0;max-width:100%}.ed-chip>.ed-b{flex:none}' +
  '@media print{.ed-b{display:none!important}}';

/**
 * Run by the page. A click on a button sends ONE message with the few fields that button names (read from its own attributes) and nothing else; the page around checks them again. It also
 * reports the scroll position (a few times a second at most) and, when the page was built with `window.__ccRestore`, puts the page back where it was before the rebuild.
 */
export const EDIT_SCRIPT =
  "(function(){try{" +
  "var sc=document.getElementById('scroller');" +
  "function el(){return sc||document.scrollingElement||document.documentElement}" +
  "function post(m){try{parent.postMessage(m,'*')}catch(e){}}" +
  "document.addEventListener('click',function(e){" +
  "var b=e.target&&e.target.closest?e.target.closest('[data-ed]'):null;if(!b)return;" +
  "e.preventDefault();e.stopPropagation();" +
  "var a=b.getAttribute('data-ed'),m={type:'cc-edit',v:1,action:a};" +
  "if(a==='tick'){m.stage=b.getAttribute('data-stage');m.step=b.getAttribute('data-step');m.to=b.getAttribute('data-to')}" +
  "else if(a==='stepPhoto'){m.stage=b.getAttribute('data-stage');m.step=b.getAttribute('data-step')}" +
  "else if(a==='plan'){m.row=b.getAttribute('data-row')}" +
  "else if(a==='dxPhoto'){m.line=Number(b.getAttribute('data-line'))}" +
  "else return;" +
  "if(a==='tick'){b.setAttribute('data-busy','1');setTimeout(function(){b.removeAttribute('data-busy')},5000)}" +
  "post(m)},true);" +
  "var last=0,timer=0;" +
  "function pos(){var e=el();post({type:'cc-pos',top:Math.round(e.scrollTop||0),left:Math.round(e.scrollLeft||0)})}" +
  "(sc||window).addEventListener('scroll',function(){var n=Date.now();if(n-last>250){last=n;pos()}else{clearTimeout(timer);timer=setTimeout(pos,260)}},true);" +
  "var r=window.__ccRestore;" +
  "if(r&&typeof r.top==='number'){var go=function(){var e=el(),b=e.style.scrollBehavior;e.style.scrollBehavior='auto';e.scrollTop=r.top;e.scrollLeft=r.left||0;e.style.scrollBehavior=b};" +
  "go();setTimeout(go,120);setTimeout(go,500);addEventListener('load',function(){setTimeout(go,60)})}" +
  "}catch(e){}})();";

/** The page with the buttons' style and script added just before its end, and (when given) the place to scroll back to. */
export function addEditable(html: string, restore?: { top: number; left: number } | null): string {
  const place = restore && Number.isFinite(restore.top) ? `window.__ccRestore={top:${Math.max(0, Math.round(restore.top))},left:${Math.max(0, Math.round(restore.left || 0))}};` : '';
  const tag = `<style>${EDIT_CSS}</style><script>${place}${EDIT_SCRIPT}</script>`;
  const at = html.toLowerCase().lastIndexOf('</body');
  return at < 0 ? html + tag : html.slice(0, at) + tag + html.slice(at);
}
