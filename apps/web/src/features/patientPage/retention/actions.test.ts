import { describe, expect, it, vi } from 'vitest';
import type { PatientAnswer } from '@casecapture/shared';
import { answerOf, handleFrameMessage, type ActionDeps } from './actions';
import type { Decision } from './cards';
import type { FrameMessage } from './messages';
import type { PageMemory } from './memory';
import type { RetentionFacts } from './types';

const NOW = 1_792_300_000_000;
const facts: RetentionFacts = {
  v: 1,
  specialty: 'ortho',
  group: 'ortho',
  clinic: 'Smile Clinic',
  review: 'https://g.page/r/x/review',
  on: { confirm: true, checkin: true, late: true, finished: true, notify: true },
  visit: { date: '2026-11-17', time: '16:30' },
  lastVisitAt: 1_792_227_600_000,
  lateAfterWeeks: 5,
  aftercare: { kind: 'extraction', at: 1_792_227_600_000 },
  finished: null,
  next: 'wire',
  todayDo: { en: [], ar: [] },
};
const decision: Decision = { reveal: [], state: {}, weeks: null, careDay: 4, careTips: 3 };

function deps(over: Partial<ActionDeps> = {}, memory: PageMemory = {}) {
  const remembered: Partial<PageMemory>[] = [];
  const sent: Array<{ answer: PatientAnswer; urgent: boolean }> = [];
  const shown: Array<[string, string]> = [];
  const said: string[] = [];
  const downloads: Array<[string, string]> = [];
  const d: ActionDeps = {
    pageId: 'PAGEPAGEPAGEPAGE',
    facts,
    decision,
    lang: 'en',
    now: () => NOW,
    memory: () => memory,
    remember: (p) => void remembered.push(p),
    send: async (answer, urgent) => {
      sent.push({ answer, urgent });
      return true;
    },
    show: (card, state) => void shown.push([card, state]),
    say: (t) => void said.push(t),
    download: (name, text) => void downloads.push([name, text]),
    enable: vi.fn(async () => 'on' as const),
    disable: vi.fn(async () => undefined),
    url: 'https://app.test/p/PAGEPAGEPAGEPAGE#KEY&l=en',
    ...over,
  };
  return { d, remembered, sent, shown, said, downloads };
}
const msg = (act: FrameMessage['act'], card: FrameMessage['card'], v = '', note?: string): FrameMessage => ({ act, card, v, ...(note !== undefined ? { note } : {}) });

describe('which taps are answers', () => {
  it('turns each into the small answer the dentist will read', () => {
    const d = deps().d;
    expect(answerOf(msg('confirm', 'visit', 'yes'), d)).toEqual({ kind: 'confirm', value: 'yes', ref: '2026-11-17', at: NOW });
    expect(answerOf(msg('other', 'visit', 'later'), d)).toEqual({ kind: 'other_time', value: 'later', ref: '2026-11-17', at: NOW });
    expect(answerOf(msg('late', 'today', '2026-11-17'), d)).toEqual({ kind: 'late', value: 'running_late', ref: '2026-11-17', at: NOW });
    expect(answerOf(msg('feel', 'care', 'pain'), d)).toEqual({ kind: 'feel', value: 'pain', ref: 'd3', at: NOW });
    expect(answerOf(msg('rate', 'rate', '5'), d)).toEqual({ kind: 'rating', value: '5', ref: '1792227600000', at: NOW });
    expect(answerOf(msg('review', 'rate'), d)).toEqual({ kind: 'review', value: 'sent', ref: '1792227600000', at: NOW });
    expect(answerOf(msg('review', 'done'), d)).toEqual({ kind: 'review', value: 'sent', ref: 'done', at: NOW });
  });
  it('the patient own tick (the doctor may show my words) goes inside the same locked answer, only with a note and only when ticked', () => {
    const d = deps({}, { rating: { ref: '1792227600000', v: 5 } }).d;
    expect(answerOf({ ...msg('note', 'rate', '', 'Lovely visit'), share: true }, d)).toEqual({ kind: 'rating', value: '5', ref: '1792227600000', note: 'Lovely visit', share: true, at: NOW });
    expect(answerOf(msg('note', 'rate', '', 'Lovely visit'), d)).toEqual({ kind: 'rating', value: '5', ref: '1792227600000', note: 'Lovely visit', at: NOW });
    expect(answerOf({ ...msg('note', 'rate', '', ''), share: true }, d)).toBeNull();
  });
  it('a private note goes with the rating the patient gave, and only when there is a note', () => {
    expect(answerOf(msg('note', 'rate', '', '  waited long '), deps({}, { rating: { ref: '1792227600000', v: 2 } }).d)).toEqual({ kind: 'rating', value: '2', ref: '1792227600000', note: 'waited long', at: NOW });
    expect(answerOf(msg('note', 'rate', '', ''), deps({}, { rating: { ref: 'x', v: 2 } }).d)).toBeNull();
    expect(answerOf(msg('note', 'rate', '', 'hello'), deps({}, {}).d)).toBeNull();
  });
  it('taps that are not answers give none', () => {
    const d = deps().d;
    for (const act of ['calendar', 'pick', 'back', 'open_other', 'book', 'booked', 'again', 'care_wa', 'care_call', 'notify_on', 'notify_off', 'notify_later'] as const) expect(answerOf(msg(act, 'visit'), d), act).toBeNull();
  });
});

describe('what the parent does with a tap', () => {
  it('sends a confirmation, remembers it, and does not mark a failed one as given', async () => {
    const ok = deps();
    await handleFrameMessage(msg('confirm', 'visit', 'yes'), ok.d);
    expect(ok.sent).toHaveLength(1);
    expect(ok.remembered).toEqual([{ confirm: '2026-11-17' }]);
    const bad = deps({ send: async () => false });
    await handleFrameMessage(msg('confirm', 'visit', 'yes'), bad.d);
    expect(bad.remembered).toEqual([]);
    expect(bad.shown).toEqual([['visit', 'ask']]);
    expect(bad.said).toEqual(['Could not send. Check your internet and try again.']);
  });

  it('marks "Please call me" urgent, and only that', async () => {
    const call = deps();
    await handleFrameMessage(msg('feel', 'care', 'call'), call.d);
    expect(call.sent[0]).toMatchObject({ urgent: true, answer: { kind: 'feel', value: 'call', ref: 'd3' } });
    expect(call.remembered).toEqual([{ feel: { ref: 'd3', v: 'call' } }]);
    const pain = deps();
    await handleFrameMessage(msg('feel', 'care', 'pain'), pain.d);
    expect(pain.sent[0]!.urgent).toBe(false);
  });

  it('remembers a rating and sends the private note later as the same rating with the note', async () => {
    const t = deps();
    await handleFrameMessage(msg('rate', 'rate', '2'), t.d);
    expect(t.remembered).toEqual([{ rating: { ref: '1792227600000', v: 2 } }]);
    const n = deps({}, { rating: { ref: '1792227600000', v: 2 } });
    await handleFrameMessage(msg('note', 'rate', '', 'too long a wait'), n.d);
    expect(n.sent[0]!.answer).toMatchObject({ kind: 'rating', value: '2', note: 'too long a wait' });
  });

  it('a note that could not be sent goes back to the pane it was written in: the good one after 4 or 5 stars, the low one after fewer', async () => {
    const good = deps({ send: async () => false }, { rating: { ref: '1792227600000', v: 5 } });
    await handleFrameMessage({ ...msg('note', 'rate', '', 'Lovely'), share: true }, good.d);
    expect(good.shown).toEqual([['rate', 'good']]);
    const low = deps({ send: async () => false }, { rating: { ref: '1792227600000', v: 2 } });
    await handleFrameMessage(msg('note', 'rate', '', 'Too long'), low.d);
    expect(low.shown).toEqual([['rate', 'low']]);
  });

  it('a wrong-answer reply is put back in the pane it was in, in Arabic words for an Arabic page', async () => {
    const t = deps({ send: async () => false, lang: 'ar' });
    await handleFrameMessage(msg('late', 'today', '2026-11-17'), t.d);
    expect(t.shown).toEqual([['today', 'x']]);
    expect(t.said[0]).toContain('تعذّر الإرسال');
  });

  it('makes the calendar file on the phone, with the visit\'s date and time, and sends nothing', async () => {
    const t = deps();
    await handleFrameMessage(msg('calendar', 'visit'), t.d);
    expect(t.sent).toEqual([]);
    expect(t.downloads).toHaveLength(1);
    expect(t.downloads[0]![0]).toBe('visit.ics');
    expect(t.downloads[0]![1]).toContain('DTSTART:20261117T163000');
    expect(t.downloads[0]![1]).toContain('SUMMARY:Dental visit · Smile Clinic');
  });

  it('puts the gentle note and the notification card away for good, by their own memory', async () => {
    const t = deps();
    await handleFrameMessage(msg('booked', 'late'), t.d);
    await handleFrameMessage(msg('notify_later', 'notify'), t.d);
    expect(t.remembered).toEqual([{ booked: 1_792_227_600_000 }, { notNow: NOW }]);
    expect(t.sent).toEqual([]);
  });

  it('turns notifications on (busy, then on / blocked / back to ask with a line when it failed) and off', async () => {
    for (const [result, pane, said] of [['on', 'on', 0], ['blocked', 'blocked', 0], ['failed', 'ask', 1]] as const) {
      const t = deps({ enable: async () => result });
      await handleFrameMessage(msg('notify_on', 'notify'), t.d);
      expect(t.shown).toEqual([['notify', 'busy'], ['notify', pane]]);
      expect(t.said).toHaveLength(said);
    }
    const on = deps();
    await handleFrameMessage(msg('notify_on', 'notify'), on.d);
    expect(on.d.enable).toHaveBeenCalledWith('PAGEPAGEPAGEPAGE', { clinic: 'Smile Clinic', url: 'https://app.test/p/PAGEPAGEPAGEPAGE#KEY&l=en', lang: 'en' });
    const off = deps();
    await handleFrameMessage(msg('notify_off', 'notify'), off.d);
    expect(off.d.disable).toHaveBeenCalledWith('PAGEPAGEPAGEPAGE');
    expect(off.shown).toEqual([['notify', 'ask']]);
  });

  it('never throws, whatever goes wrong', async () => {
    const t = deps({ send: async () => { throw new Error('boom'); } });
    await expect(handleFrameMessage(msg('confirm', 'visit', 'yes'), t.d)).resolves.toBeUndefined();
    expect(t.said).toHaveLength(1);
  });

  it('a visit that is no longer on the page cannot be confirmed', async () => {
    const t = deps({ facts: { ...facts, visit: null } });
    await handleFrameMessage(msg('confirm', 'visit', 'yes'), t.d);
    expect(t.sent).toEqual([]);
  });
});

describe('the early warning and the review buttons', () => {
  const facts2: RetentionFacts = { ...facts, visitNo: 3 };
  const run = async (msg: FrameMessage, over: Partial<ActionDeps> = {}) => {
    const sent: Array<{ answer: PatientAnswer; urgent: boolean; low: boolean }> = [];
    const said: string[] = [];
    const base = deps({
      facts: facts2,
      send: async (answer, urgent, low) => {
        sent.push({ answer, urgent, low: low === true });
        return true;
      },
      say: (t) => void said.push(t),
      ...over,
    });
    await handleFrameMessage(msg, base.d);
    return { sent, said, base };
  };

  it('stores a rating under the number of the visit (v3), one rating per visit', () => {
    const d = deps({ facts: facts2 }).d;
    expect(answerOf({ act: 'rate', card: 'rate', v: '2' }, d)).toMatchObject({ kind: 'rating', value: '2', ref: 'v3' });
    expect(answerOf({ act: 'note', card: 'rate', v: '', note: 'long wait' }, deps({ facts: facts2 }, { rating: { ref: 'v3', v: 2 } }).d)).toMatchObject({ kind: 'rating', value: '2', ref: 'v3', note: 'long wait' });
    // an older page (no number) keeps the time of the last tick
    expect(answerOf({ act: 'rate', card: 'rate', v: '4' }, deps().d)?.ref).toBe(String(facts.lastVisitAt));
  });

  it('marks a LOW rating (1 to 3), some pain and a call request for the dentist\'s phone, and nothing else', async () => {
    const flags = async (m: FrameMessage) => (await run(m)).sent.map((s) => [s.urgent, s.low]);
    expect(await flags({ act: 'rate', card: 'rate', v: '1' })).toEqual([[false, true]]);
    expect(await flags({ act: 'rate', card: 'rate', v: '3' })).toEqual([[false, true]]);
    expect(await flags({ act: 'rate', card: 'rate', v: '4' })).toEqual([[false, false]]);
    expect(await flags({ act: 'rate', card: 'rate', v: '5' })).toEqual([[false, false]]);
    expect(await flags({ act: 'feel', card: 'care', v: 'pain' })).toEqual([[false, true]]);
    expect(await flags({ act: 'feel', card: 'care', v: 'call' })).toEqual([[true, false]]);
    expect(await flags({ act: 'feel', card: 'care', v: 'fine' })).toEqual([[false, false]]);
    // the note that follows a rating is not counted a second time
    expect((await run({ act: 'note', card: 'rate', v: '', note: 'long wait' }, { memory: () => ({ rating: { ref: 'v3', v: 2 } }) })).sent.map((s) => s.low)).toEqual([false]);
  });

  it('only COUNTS a tap on a public review button: no answer, nothing sent, nothing remembered, whatever the patient rated', async () => {
    for (const act of ['review_google', 'review_facebook'] as const) {
      const r = await run({ act, card: 'done', v: '' }, { memory: () => ({ rating: { ref: 'v3', v: 1 } }) });
      expect(r.sent).toEqual([]);
      expect(r.said).toEqual([]);
    }
  });

  it('copies a starter phrase for the patient to finish in their own words, and says so; a phone that will not copy gets a gentle line; nothing is sent', async () => {
    const copy = vi.fn(async () => true);
    const ok = await run({ act: 'prompt', card: 'done', v: '1' }, { copy });
    expect(copy).toHaveBeenCalledWith('The clinic was ');
    expect(ok.said).toEqual(['Copied. Paste it in your review and finish it in your own words.']);
    expect(ok.sent).toEqual([]);
    const no = await run({ act: 'prompt', card: 'done', v: '0' }, { copy: async () => false });
    expect(no.said).toEqual(['Could not copy. You can type your own words.']);
    const ar = await run({ act: 'prompt', card: 'done', v: '2' }, { copy: async () => true, lang: 'ar' });
    expect(ar.said[0]).toContain('تم النسخ');
    // a number that names no phrase does nothing
    expect((await run({ act: 'prompt', card: 'done', v: '3' }, { copy })).said).toEqual([]);
  });
});
