import { AFTERCARE_KINDS, type RetentionFacts } from './types';
import type { CardName, Decision } from './cards';
import { FRAME_SCRIPT } from './frameScript';
import { SCROLL_PROBE } from '@/features/share/visit';
import { isStepKind } from './cardsHtml';
import { PATIENT_RHYTHM_GROUPS } from '@casecapture/shared';

/**
 * THE PARENT'S HALF OF THE CARDS. The patient page is plain HTML with its cards written HIDDEN (`cardsHtml.ts`) and its facts in a `<meta name="cc-retention">`. After the page is decrypted, the parent
 * reads the facts (and does not trust them: a damaged or odd value means "no cards"), decides what is due today (`cards.ts`), and rewrites the page text: reveals the due cards, sets each card's pane,
 * fills in the few numbers that depend on the day, and adds the one small script that reports taps. All of it is string work on the page's own text, so it also works in tests with no browser.
 */

const META_RE = /<meta name="cc-retention" content="([^"]*)">/;
const UNESC: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

const isStr = (v: unknown): v is string => typeof v === 'string';
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The facts a page carries, or null (no facts, or something that is not what the dentist's device writes). */
export function parseFacts(html: string): RetentionFacts | null {
  const m = META_RE.exec(html);
  if (!m) return null;
  try {
    const raw: unknown = JSON.parse(m[1]!.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => UNESC[e]!));
    if (!isObj(raw) || raw.v !== 1) return null;
    const on = raw.on;
    if (!isObj(on) || !(['confirm', 'checkin', 'late', 'finished', 'notify'] as const).every((k) => typeof on[k] === 'boolean')) return null;
    if (!isStr(raw.specialty) || !(PATIENT_RHYTHM_GROUPS as readonly unknown[]).includes(raw.group) || !isStr(raw.clinic) || !isStr(raw.review)) return null;
    const visit = raw.visit;
    if (visit !== null && !(isObj(visit) && isStr(visit.date) && /^\d{4}-\d{2}-\d{2}$/.test(visit.date) && (visit.time === undefined || (isStr(visit.time) && /^\d{2}:\d{2}$/.test(visit.time))))) return null;
    const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
    if (raw.lastVisitAt !== null && !num(raw.lastVisitAt)) return null;
    // Newer pages only: the Facebook link (a text) and the number of the visit (a whole number or null). Anything odd is dropped, never trusted.
    if (raw.reviewFb !== undefined && !isStr(raw.reviewFb)) raw.reviewFb = '';
    if (raw.visitNo !== undefined && raw.visitNo !== null && !(num(raw.visitNo) && Number.isInteger(raw.visitNo) && raw.visitNo >= 1 && raw.visitNo <= 999)) raw.visitNo = null;
    if (raw.lateAfterWeeks !== null && !num(raw.lateAfterWeeks)) return null;
    const af = raw.aftercare;
    if (af !== null && !(isObj(af) && (AFTERCARE_KINDS as readonly unknown[]).includes(af.kind) && num(af.at))) return null;
    const fin = raw.finished;
    if (fin !== null && !(isObj(fin) && num(fin.at) && num(fin.months) && num(fin.visits) && num(fin.steps) && typeof fin.pair === 'boolean')) return null;
    if (raw.next !== null && !(isStr(raw.next) && isStepKind(raw.next))) return null;
    return raw as unknown as RetentionFacts;
  } catch {
    return null;
  }
}

const reveal = (html: string, name: string): string => html.replace(new RegExp(`(data-cc="${name}" data-s="[a-z]*"(?: data-day="\\d")?) hidden`, 'g'), '$1');
const setState = (html: string, name: string, state: string): string => html.replace(new RegExp(`data-cc="${name}" data-s="[a-z]*"`, 'g'), `data-cc="${name}" data-s="${state}"`);
const setDay = (html: string, tips: number): string => html.replace(/data-cc="care" data-s="([a-z]*)" data-day="\d"/g, `data-cc="care" data-s="$1" data-day="${tips}"`);

/** The page, as the patient's phone shows it today: the due cards revealed in their panes, the day's numbers filled in, the tap-reporting script added. */
export function applyDecision(html: string, d: Decision): string {
  let out = html;
  const names: CardName[] = ['today', 'visit', 'late', 'care', 'rate', 'notify', 'done', 'next'];
  for (const name of names) {
    if (!d.reveal.includes(name)) continue;
    const s = d.state[name];
    if (s) out = setState(out, name, s);
    out = reveal(out, name);
  }
  if (d.careTips !== null) out = setDay(out, d.careTips);
  // A card that is not due keeps its words hidden; its numbers are filled in anyway so no `{...}` is ever left in the page.
  out = out.replaceAll('{day}', String(d.careDay ?? 1)).replaceAll('{weeks}', String(d.weeks ?? 0));
  out = out.replace('<body>', '<body class="cc-on">');
  return out.replace('</body>', `<script>${FRAME_SCRIPT}</script><script>${SCROLL_PROBE}</script></body>`);
}
