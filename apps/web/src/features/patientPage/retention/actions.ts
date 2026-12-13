import { isLowAnswer, isUrgentAnswer, type PatientAnswer } from '@casecapture/shared';
import type { CardName, Decision } from './cards';
import { buildIcs } from './ics';
import type { PageMemory } from './memory';
import type { FrameMessage } from './messages';
import { retentionWords } from './patientText';
import type { EnableResult, PatientRecord } from './patientPush';
import type { RetentionFacts } from './types';
import { visitRefOf } from './visitRef';

/**
 * WHAT THE PARENT DOES WHEN THE PAGE'S FRAME REPORTS A TAP. Every effect (the network, the phone's notifications, the calendar file, the memory) is passed in, so the logic can be tested with no browser.
 * A tap never throws: an answer that could not be sent puts the card back in the pane it was in and says so (one short line), and the patient can tap again.
 */

export interface ActionDeps {
  pageId: string;
  facts: RetentionFacts;
  decision: Decision;
  /** The language the page is read in. */
  lang: 'en' | 'ar';
  /** The patient's phone clock. */
  now: () => number;
  memory: () => PageMemory;
  remember: (patch: Partial<PageMemory>) => void;
  /** Lock and send an answer. True when the server took it. */
  send: (answer: PatientAnswer, urgent: boolean, low?: boolean) => Promise<boolean>;
  /** Show a pane on a card (both copies of the page). */
  show: (card: CardName, state: string) => void;
  /** Say, in one line, that something could not be done. */
  say: (text: string) => void;
  /** Hand the phone a calendar file. */
  download: (name: string, text: string) => void;
  enable: (pageId: string, rec: PatientRecord) => Promise<EnableResult>;
  disable: (pageId: string) => Promise<void>;
  /** The address of the page as the patient opened it (with the key). */
  url: string;
  /** Copy a starter phrase to the phone's clipboard (the patient edits it into their own words). Resolves false when the phone would not. Left out = not offered. */
  copy?: (text: string) => Promise<boolean>;
}

/** The answer a tap stands for, or null when the tap is not an answer. */
export function answerOf(msg: FrameMessage, d: Pick<ActionDeps, 'facts' | 'decision' | 'memory' | 'now'>): PatientAnswer | null {
  const at = d.now();
  const visit = d.facts.visit?.date;
  switch (msg.act) {
    case 'late':
      return { kind: 'late', value: 'running_late', ref: msg.v, at };
    case 'confirm':
      return visit ? { kind: 'confirm', value: 'yes', ref: visit, at } : null;
    case 'other':
      return visit ? { kind: 'other_time', value: msg.v, ref: visit, at } : null;
    case 'feel':
      return { kind: 'feel', value: msg.v, ref: `d${d.decision.careTips ?? 1}`, at };
    case 'rate':
      return visitRefOf(d.facts) !== null ? { kind: 'rating', value: msg.v, ref: visitRefOf(d.facts)!, at } : null;
    case 'note': {
      const r = d.memory().rating;
      const note = msg.note?.trim();
      // The patient's own tick travels inside the locked answer, with the note and nowhere else.
      return r && note && visitRefOf(d.facts) !== null ? { kind: 'rating', value: String(r.v), ref: visitRefOf(d.facts)!, note, ...(msg.share === true ? { share: true as const } : {}), at } : null;
    }
    case 'review':
      return { kind: 'review', value: 'sent', ref: msg.card === 'done' ? 'done' : d.facts.lastVisitAt !== null ? String(d.facts.lastVisitAt) : 'done', at };
    default:
      return null;
  }
}

/** The pane a card goes back to when its answer could not be sent. */
const BACK: Partial<Record<FrameMessage['act'], string>> = { confirm: 'ask', feel: 'ask', rate: 'ask', note: 'low', late: 'x' };

export async function handleFrameMessage(msg: FrameMessage, d: ActionDeps): Promise<void> {
  const w = retentionWords(d.lang);
  const { facts } = d;
  try {
    // The calendar, the memory and the notifications are not answers.
    if (msg.act === 'calendar' && facts.visit) {
      const ics = buildIcs({
        date: facts.visit.date,
        time: facts.visit.time ?? null,
        title: w.visit.calTitle(facts.clinic),
        description: w.visit.calDesc,
        alarm: w.visit.calTitle(facts.clinic),
        uid: `${d.pageId}-${facts.visit.date}`,
        now: d.now(),
      });
      d.download('visit.ics', ics);
      return;
    }
    if (msg.act === 'booked') {
      d.remember(facts.lastVisitAt !== null ? { booked: facts.lastVisitAt } : {});
      return;
    }
    // The two public review buttons are plain links: the tap is only COUNTED (by the page, see visits), nothing is sent as an answer and no rating decides who sees them.
    if (msg.act === 'review_google' || msg.act === 'review_facebook') return;
    if (msg.act === 'prompt') {
      const text = w.done.share.prompts[Number(msg.v)];
      if (text && d.copy) d.say((await d.copy(text)) ? w.done.share.copied : w.done.share.copyFailed);
      return;
    }
    if (msg.act === 'notify_later') {
      d.remember({ notNow: d.now() });
      return;
    }
    if (msg.act === 'notify_off') {
      await d.disable(d.pageId);
      d.show('notify', 'ask');
      return;
    }
    if (msg.act === 'notify_on') {
      d.show('notify', 'busy');
      const result = await d.enable(d.pageId, { clinic: facts.clinic, url: d.url, lang: d.lang });
      d.show('notify', result === 'on' ? 'on' : result === 'blocked' ? 'blocked' : 'ask');
      if (result === 'failed') d.say(w.offline);
      return;
    }
    const answer = answerOf(msg, d);
    if (!answer) return;
    const ok = await d.send(answer, isUrgentAnswer(answer), isLowAnswer(answer));
    if (!ok) {
      // A note goes back to the pane it was written in: the good one (4 or 5 stars) or the low one.
      const back = msg.act === 'note' ? ((d.memory().rating?.v ?? 0) >= 4 ? 'good' : 'low') : BACK[msg.act];
      if (back) d.show(msg.card, back);
      d.say(w.offline);
      return;
    }
    if (msg.act === 'confirm' && facts.visit) d.remember({ confirm: facts.visit.date });
    else if (msg.act === 'feel') d.remember({ feel: { ref: answer.ref ?? 'd1', v: msg.v as 'fine' | 'pain' | 'call' } });
    else if (msg.act === 'rate') d.remember({ rating: { ref: answer.ref ?? '', v: Number(msg.v) } });
  } catch {
    d.say(w.offline);
  }
}

/** Offer a text as a downloaded file (the calendar entry). Browser only. */
export function downloadText(name: string, text: string, mime = 'text/calendar;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
