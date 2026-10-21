import type { Page } from '@playwright/test';

/**
 * The "no squeeze" check: it looks at the page the way a dentist does and reports text that has been crushed into a thin strip.
 * It runs inside the page (so it sees real sizes, in any language and either direction) and returns a short list of what is wrong.
 *
 *  1. TEXT SLIVER   a visible text element narrower than about 6 letters (width < 6 x font size x 0.5) that holds more than 8 characters.
 *  2. WORD PER LINE a text block that wraps to many lines with about one word per line: more than 3 lines for fewer than 3 words,
 *                   or 3 and more lines with at most one and a half words per line in a box narrower than 8 letters (the "Rated / the / last / visit" look).
 *  3. CHIP STRIP    a pill or badge (rounded, inline, padded) whose text is taller than 3 x its font size and thin (3 lines in less than 10 x its font size), or a tower of 5+ lines.
 *  4. STICKS OUT    an element that sticks out sideways past the screen (and would make the page scroll sideways) or past the box that clips it
 *                   (a dialog, a card, a panel with hidden overflow). Boxes that are meant to scroll sideways (overflow auto / scroll) are left alone.
 *
 * Things that are not on screen (closed, hidden, off to the side, screen-reader only, the picture of a patient page inside its frame) are skipped.
 */

export interface Violation {
  rule: 1 | 2 | 3 | 4;
  /** A short way to find the element: tag, test id / id / first classes, and what it sits in. */
  selector: string;
  /** The first words of its text. */
  text: string;
  /** The measured numbers (widths, lines). */
  detail: string;
}

export interface SqueezeResult {
  label: string;
  viewport: string;
  violations: Violation[];
}

/** Runs in the page. Kept as ONE self-contained function (no imports, no outer variables) so Playwright can send it as it is. */
function inPage(): Violation[] {
  const out: Violation[] = [];
  const seen = new Set<string>();
  const vw = window.innerWidth;
  const doc = document.documentElement;
  const rtl = getComputedStyle(doc).direction === 'rtl';

  const short = (s: string, n = 48) => (s.replace(/\s+/g, ' ').trim().slice(0, n));
  const describe = (el: Element): string => {
    const tag = el.tagName.toLowerCase();
    const id = (el as HTMLElement).id ? `#${(el as HTMLElement).id}` : '';
    const tid = el.getAttribute('data-testid');
    const cls = typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className.split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
    let s = `${tag}${id}${tid ? `[data-testid=${tid}]` : ''}${cls && !id && !tid ? `.${cls}` : ''}`;
    // what it sits in: the nearest ancestor with a test id, a role of dialog / region, or an id
    let p = el.parentElement;
    for (let i = 0; p && i < 8; i += 1, p = p.parentElement) {
      const ptid = p.getAttribute('data-testid');
      const role = p.getAttribute('role');
      if (ptid || p.id || role === 'dialog' || role === 'menu' || p.tagName === 'MAIN' || p.tagName === 'ASIDE') {
        s += ` in ${p.tagName.toLowerCase()}${p.id ? `#${p.id}` : ''}${ptid ? `[data-testid=${ptid}]` : ''}${role ? `[role=${role}]` : ''}`;
        break;
      }
    }
    return s;
  };
  const add = (rule: Violation['rule'], el: Element, detail: string) => {
    const key = `${rule}|${describe(el)}|${short((el as HTMLElement).innerText ?? el.textContent ?? '', 24)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ rule, selector: describe(el), text: short((el as HTMLElement).innerText ?? el.textContent ?? ''), detail });
  };

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'CANVAS', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'IFRAME', 'VIDEO', 'IMG', 'PATH', 'HEAD', 'TITLE', 'META', 'LINK']);
  const hiddenByAncestor = new Map<Element, boolean>();
  const isHiddenTree = (el: Element): boolean => {
    const cached = hiddenByAncestor.get(el);
    if (cached !== undefined) return cached;
    let hidden = false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) === 0) hidden = true;
    else if (el.getAttribute('aria-hidden') === 'true' && (el.tagName === 'DIV' || el.tagName === 'SPAN') && !el.textContent?.trim()) hidden = true;
    else if (el.hasAttribute('inert') || el.hasAttribute('hidden')) hidden = true;
    // "screen reader only": a 1 px box that clips what is inside it
    else if (cs.position === 'absolute' && (cs.overflowX === 'hidden' || cs.overflowX === 'clip') && el.getBoundingClientRect().width <= 2 && el.getBoundingClientRect().height <= 2) hidden = true;
    else if (el.parentElement) hidden = isHiddenTree(el.parentElement);
    hiddenByAncestor.set(el, hidden);
    return hidden;
  };

  const lineInfo = (el: Element): { lines: number; words: number; chars: number } => {
    let words = 0;
    let chars = 0;
    const tops: number[] = [];
    const fs = parseFloat(getComputedStyle(el).fontSize) || 14;
    const range = document.createRange();
    for (const n of Array.from(el.childNodes)) {
      if (n.nodeType !== Node.TEXT_NODE) continue;
      const t = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      chars += t.replace(/[‎‏؜‪-‮⁦-⁩\s]/g, '').length;
      words += t.split(' ').length;
      range.selectNodeContents(n);
      for (const r of Array.from(range.getClientRects())) {
        if (r.width < 1 || r.height < 1) continue;
        if (!tops.some((x) => Math.abs(x - r.top) < fs * 0.6)) tops.push(r.top);
      }
    }
    return { lines: tops.length, words, chars };
  };

  const all = Array.from(document.body.querySelectorAll('*'));
  const clipAncestor = (el: Element): HTMLElement | null => {
    for (let p = el.parentElement; p && p !== document.body && p !== doc; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.position === 'fixed') return null;
      if (cs.overflowX === 'hidden' || cs.overflowX === 'clip') return p;
      // a box that scrolls sideways on purpose is where this element is allowed to be as wide as it likes
      if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') return null;
    }
    return null;
  };
  const insideScroller = (el: Element): boolean => {
    for (let p = el.parentElement; p && p !== document.body && p !== doc; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') return true;
      if (cs.position === 'fixed') return false;
    }
    return false;
  };

  for (const el of all) {
    if (SKIP_TAGS.has(el.tagName.toUpperCase()) || el instanceof SVGElement) continue;
    if (isHiddenTree(el)) continue;
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) continue; // gone, or screen-reader only
    if (rect.right <= 0 || rect.left >= vw) continue; // off to the side (a closed drawer, a slide)
    const fs = parseFloat(cs.fontSize) || 14;
    const info = lineInfo(el);

    // ---- 1 + 2: text
    if (info.chars > 0) {
      const own = rect.width;
      // (only when the words wrap onto 3 lines or more, or are cut off: a short word or a number alone in a small box is fine)
      const wrapped = info.lines >= 3 || el.scrollWidth > el.clientWidth + 1;
      if (info.chars > 8 && own < 6 * fs * 0.5 && cs.display !== 'inline' && wrapped) add(1, el, `width ${Math.round(own)}px for ${info.chars} characters at ${fs}px`);
      if ((info.lines > 3 && info.words < 3) || (info.lines >= 3 && info.words >= 2 && info.words / info.lines <= 1.5 && rect.width < 8 * fs)) add(2, el, `${info.words} word(s) on ${info.lines} lines, width ${Math.round(rect.width)}px at ${fs}px`);
    }

    // ---- 3: a chip / badge
    const radius = parseFloat(cs.borderTopLeftRadius) || 0;
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    // a chip is a small inline pill or badge (rounded-full, or inline and rounded) with a little padding: not a card or a big button
    const pill = radius >= 1000;
    const chipLike = (pill || (cs.display.startsWith('inline') && radius >= 8)) && padX >= 8 && padX <= 40 && padY <= 20 && fs <= 18 && (el.textContent ?? '').trim().length > 0;
    if (chipLike) {
      const lh = parseFloat(cs.lineHeight) || fs * 1.2;
      const lines = Math.round((rect.height - padY) / lh);
      // thin and 3 lines or more, or simply a tower of 5 lines or more
      if (rect.height - padY > 3 * fs && ((lines >= 3 && rect.width < 10 * fs) || lines >= 5) && (el.textContent ?? '').trim().length > 8 && rect.width < vw * 0.9) add(3, el, `chip ${Math.round(rect.width)} x ${Math.round(rect.height)}px at ${fs}px (about ${lines} lines)`);
    }

    // ---- 4: sticks out sideways (only things a person reads or taps)
    const readable = info.chars > 0 || ['BUTTON', 'A', 'LABEL'].includes(el.tagName) || el.getAttribute('role') === 'button';
    if (readable && cs.position !== 'fixed') {
      const box = clipAncestor(el);
      if (box) {
        const b = box.getBoundingClientRect();
        const over = rtl ? b.left - rect.left : rect.right - b.right;
        const overOther = rtl ? rect.right - b.right : b.left - rect.left;
        if ((over > 2 || overOther > 2) && b.width > 0 && !insideScroller(el)) add(4, el, `sticks out ${Math.round(Math.max(over, overOther))}px of ${describe(box)} (${Math.round(b.width)}px wide)`);
      } else if (!insideScroller(el)) {
        if (rect.right > vw + 2 || rect.left < -2) add(4, el, `sticks out of the screen: ${Math.round(rect.left)} to ${Math.round(rect.right)} (screen ${vw}px)`);
      }
    }
  }
  return out;
}

/** Look at the page as it is now. Waits a moment for motion to settle first. `label` says what is on screen ("Cases, ar, dark, 360"). */
export async function findSqueezeViolations(page: Page, label: string): Promise<SqueezeResult> {
  await page.waitForTimeout(250);
  const viewport = page.viewportSize();
  // (a page that hangs must not hang the test for ever)
  const violations = await Promise.race([page.evaluate(inPage), new Promise<Violation[]>((_, rej) => setTimeout(() => rej(new Error(`the check did not finish on ${label}`)), 30_000))]);
  return { label, viewport: viewport ? `${viewport.width}x${viewport.height}` : '?', violations };
}

/** One readable block for a failed test. */
export function formatSqueeze(results: SqueezeResult[]): string {
  const lines: string[] = [];
  for (const r of results) {
    if (!r.violations.length) continue;
    lines.push(`${r.label} @ ${r.viewport}`);
    for (const v of r.violations) lines.push(`   rule ${v.rule}  ${v.selector}  "${v.text}"  ${v.detail}`);
  }
  return lines.join('\n');
}

/** A tiny page that is squeezed on purpose: a name column and a chip crushed beside two big buttons (the bug as it was reported). */
export const SQUEEZED_FIXTURE = `
<div style="width:440px;font:14px sans-serif">
  <ul style="list-style:none;margin:0;padding:0">
    <li class="row" style="display:flex;gap:16px;align-items:center;padding:12px">
      <div style="display:flex;flex:1;min-width:0;gap:12px">
        <span style="flex:none;width:44px;height:44px;border-radius:50%;background:#ccd"></span>
        <div id="name-col" style="width:40px">
          <p id="the-name" style="margin:0;font-weight:700;width:40px">Basmallah A.</p>
          <p id="the-question" style="margin:0;width:40px">Rated the last visit</p>
          <span id="the-chip" style="display:inline-flex;align-items:flex-start;border-radius:999px;padding:4px 10px;width:56px;background:#c33;color:#fff">3 of 5 private note: hi</span>
        </div>
      </div>
      <div style="display:flex;flex:none;gap:8px"><a href="#" style="white-space:nowrap;padding:10px 16px;background:#2a2;color:#fff">Reply on WhatsApp</a><button style="white-space:nowrap;padding:10px 16px">Done for now</button></div>
    </li>
  </ul>
  <div id="clip" style="width:200px;overflow:hidden"><span id="wide" style="display:inline-block;white-space:nowrap;width:320px">This line is wider than its box</span></div>
</div>`;

/** When the page scrolls sideways: the first few elements that reach past the right (or left) edge of the screen, widest first. */
export async function sidewaysCulprits(page: Page): Promise<string> {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const rows: { s: string; over: number }[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const over = Math.max(r.right - vw, -r.left);
      if (over <= 1) continue;
      // inside a box that clips or scrolls it, it cannot widen the page (an absolutely placed thing is only held by a box at or above the one it is placed against)
      let clipped = false;
      let held = getComputedStyle(el).position !== 'absolute';
      for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (cs.position !== 'static') held = true;
        if ((held && cs.overflowX !== 'visible') || cs.position === 'fixed') {
          clipped = true;
          break;
        }
      }
      if (clipped) continue;
      const cls = typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className.split(/\s+/).filter(Boolean).slice(0, 3).join('.') : '';
      rows.push({ s: `${el.tagName.toLowerCase()}${(el as HTMLElement).id ? `#${(el as HTMLElement).id}` : ''}${cls ? `.${cls}` : ''} (${Math.round(r.left)}..${Math.round(r.right)})`, over });
    }
    return rows.sort((a, b) => b.over - a.over).slice(0, 4).map((x) => x.s).join('; ');
  });
}
