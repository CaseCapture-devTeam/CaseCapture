import { beforeAll, describe, expect, it } from 'vitest';
import { PATIENT_REMINDERS_DEFAULT, type PatientReminders } from '@casecapture/shared';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { deriveJourney, markKey } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { loadWordingOf } from '../build';
import type { PageWording } from '../wording';
import { NO_SAY, hashOfContent, patientPageContents, type BilingualContent, type BilingualOptions } from '../content';
import { renderPatientPage } from '../template';
import { copyOf } from '../testKit';
import { applyDecision, parseFacts } from './inject';
import { decideCards } from './cards';
import { FRAME_ACTS } from './messages';
import { factsOfCase } from './facts';

let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const PHOTOS = [
  { id: 'b', category: 'extraoral', order: 0, cover: false },
  { id: 'a', category: 'final', order: 1, cover: false },
];
const DAY = 86_400_000;
const NOW = new Date(2026, 9, 20, 12, 0, 0).getTime();

/** An orthodontic case with the first two steps ticked (on the given days ago) and a next visit. */
function ortho(over: { done?: Array<[string, number]>; visit?: string | null } = {}): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Class II elastics', hl: false }], '2': [] };
  c.patient.name = 'Mona Hassan Ali';
  c.beforeIds = ['b'];
  c.afterIds = ['a'];
  const view = deriveJourney(c, getSpecialty('ortho'));
  const marks: Record<string, { s: 'done'; at: number }> = {};
  for (const [text, ago] of over.done ?? []) {
    const stage = view.stages.find((st) => st.steps.some((x) => x.text === text))!;
    marks[markKey(stage.id, text)] = { s: 'done', at: NOW - ago * DAY };
  }
  c.journey = { v: 1, ...(Object.keys(marks).length ? { marks } : {}), ...(over.visit === null ? {} : { nextVisit: over.visit ?? '2026-11-17T16:30' }) };
  return c;
}

function contents(c: CaseRecord, prefs: PatientReminders | null = PATIENT_REMINDERS_DEFAULT, over: Partial<BilingualOptions> = {}, pro = false): BilingualContent {
  return patientPageContents(c, getSpecialty('ortho'), wording, {
    photoIds: ['b', 'a'],
    showName: true,
    say: NO_SAY,
    photos: PHOTOS,
    clinic: "Dr Yousef's Clinic",
    doctor: 'Yousef',
    logo: null,
    whatsapp: '+201001234567',
    madeWith: true,
    today: '2026-10-20',
    ...(prefs ? { retention: { prefs, pro } } : {}),
    ...over,
  });
}
const page = (c: CaseRecord, prefs: PatientReminders | null = PATIENT_REMINDERS_DEFAULT, pro = false) => renderPatientPage(contents(c, prefs, {}, pro), { b: JPG, a: JPG }, { origin: 'https://app.test' });
const env = { answers: true, notify: 'ask' as const, memory: {} };

describe('the facts of a page', () => {
  it('a dentist who switched the reminders off gets none: the content (and its fingerprint) is exactly what it was', () => {
    const c = ortho({ done: [['Extractions', 3]] });
    const off = contents(c, null);
    expect(off.en.retention).toBeUndefined();
    expect(off.ar.retention).toBeUndefined();
    expect(contents(c, { ...PATIENT_REMINDERS_DEFAULT, on: false }).en.retention).toBeUndefined();
    expect(page(c, null)).not.toContain('cc-retention');
    expect(page(c, null)).not.toContain('data-cc=');
  });

  it('are the same for both languages, except the visit lines which each speak their own language', () => {
    const c = ortho({ done: [['Extractions', 3]] });
    const both = contents(c);
    expect(both.en.retention).toEqual(both.ar.retention);
    const f = both.en.retention!;
    expect(f.todayDo.en.length).toBeGreaterThan(0);
    expect(f.todayDo.ar.length).toBeGreaterThan(0);
    expect(f.todayDo.en).not.toEqual(f.todayDo.ar);
    expect(f.group).toBe('ortho');
    expect(f.visit).toEqual({ date: '2026-11-17', time: '16:30' });
    expect(f.clinic).toBe("Dr Yousef's Clinic");
  });

  it('read the next visit with or without a time (an old date-only value stays valid) and drop a visit that has passed', () => {
    expect(contents(ortho({ visit: '2026-11-17' })).en.retention!.visit).toEqual({ date: '2026-11-17' });
    expect(contents(ortho({ visit: '2026-10-01T10:00' })).en.retention!.visit).toBeNull();
    expect(contents(ortho({ visit: null })).en.retention!.visit).toBeNull();
  });

  it('know when the last step was ticked, the care after a tooth removal, and the rhythm of the specialty', () => {
    const f = contents(ortho({ done: [['Extractions', 3], ['Bond upper', 9]] })).en.retention!;
    expect(f.lastVisitAt).toBe(NOW - 3 * DAY);
    expect(f.aftercare).toEqual({ kind: 'extraction', at: NOW - 3 * DAY });
    expect(f.lateAfterWeeks).toBe(5);
    expect(f.finished).toBeNull();
    expect(f.next).not.toBeNull();
  });

  it('turn the gentle note off for a specialty whose switch is off, and the answer cards off with their switches', () => {
    const prefs: PatientReminders = { ...PATIENT_REMINDERS_DEFAULT, rhythm: { ...PATIENT_REMINDERS_DEFAULT.rhythm, ortho: { every: 4, after: 5, on: false } }, msgs: { ...PATIENT_REMINDERS_DEFAULT.msgs, confirm: false, checkin: false } };
    const f = contents(ortho({ done: [['Extractions', 3]] }), prefs).en.retention!;
    expect(f.lateAfterWeeks).toBeNull();
    expect(f.on).toMatchObject({ confirm: false, checkin: false });
  });

  it('say finished when every step is ticked, with the months, the visits and whether a before and after picture are on the page', () => {
    const f = contents(ortho({ done: [['Extractions', 400], ['Bond upper', 200], ['Class II elastics', 1]] })).en.retention!;
    expect(f.finished).toMatchObject({ steps: 3, visits: 3 });
    expect(f.finished!.months).toBeGreaterThan(10);
    expect(f.next).toBeNull();
  });

  it('are the same for two builds of an unchanged case (the page is not sent again for nothing) and change with the dentist\'s choices', () => {
    const c = ortho({ done: [['Extractions', 3]] });
    expect(hashOfContent(contents(c))).toBe(hashOfContent(contents(c)));
    expect(hashOfContent(contents(c, undefined, {}, true))).not.toBe(hashOfContent(contents(c, { ...PATIENT_REMINDERS_DEFAULT, review: 'https://g.page/r/x/review' }, {}, true)));
    expect(hashOfContent(contents(c))).not.toBe(hashOfContent(contents(c, null)));
  });

  it('can be worked out from a case alone, for the reminders (no page words)', () => {
    const f = factsOfCase(ortho({ done: [['Extractions', 3]] }), PATIENT_REMINDERS_DEFAULT)!;
    expect(f.group).toBe('ortho');
    expect(f.lastVisitAt).toBe(NOW - 3 * DAY);
    expect(f.todayDo).toEqual({ en: [], ar: [] });
    expect(factsOfCase(ortho(), { ...PATIENT_REMINDERS_DEFAULT, on: false })).toBeNull();
  });
});

describe('the cards in the page', () => {
  it('stay script-free: the cards are hidden HTML and the facts a meta, never a script', () => {
    const html = page(ortho({ done: [['Extractions', 3]] }));
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('<meta name="cc-retention" content="');
    expect(html).toMatch(/data-cc="visit"[^>]* hidden/);
    expect(html).toMatch(/data-cc="care"[^>]* hidden/);
  });

  it('are written in both copies, each in its own language, with the clinic name and the visit time in the page language', () => {
    const html = page(ortho({ done: [['Extractions', 3]] }));
    const en = copyOf(html, 'en');
    const ar = copyOf(html, 'ar');
    expect(en).toContain('Will you be able to come?');
    expect(en).toContain('Yes, I will come');
    expect(en).toContain('4:30 pm');
    expect(en).toContain('How do you feel today?');
    expect(ar).toContain('هل ستتمكن من الحضور؟');
    expect(ar).toContain('4:30 م');
    expect(ar).toContain('كيف تشعر اليوم؟');
    expect(en).not.toContain('هل ستتمكن');
    // the new next-visit card stands where the page's own section was, which steps aside
    expect(en).toContain('class="vstatic"');
  });

  it('give every button a plain action the parent knows, every link a safe address, and never put a patient word in an action', () => {
    const html = page(ortho({ done: [['Extractions', 3]] }));
    const acts = [...html.matchAll(/data-a="([a-z_]+)"/g)].map((m) => m[1]);
    expect(acts.length).toBeGreaterThan(10);
    for (const a of acts) expect(FRAME_ACTS as readonly (string | undefined)[], a).toContain(a);
    const hrefs = [...html.matchAll(/class="cb [a-z]+" href="([^"]+)"/g)].map((m) => m[1]!);
    for (const h of hrefs) expect(h).toMatch(/^(https:\/\/wa\.me\/|tel:\+|https:\/\/g\.page\/)/);
    // the WhatsApp message for another time names the date, never the patient
    expect(decodeURIComponent(hrefs.find((h) => h.includes('Could%20I%20come%20earlier'))!)).toContain('17 November 2026');
    expect(hrefs.join(' ')).not.toContain('Mona');
  });

  const finished = () => ortho({ done: [['Extractions', 400], ['Bond upper', 200], ['Class II elastics', 1]] });
  const withLinks: PatientReminders = { ...PATIENT_REMINDERS_DEFAULT, review: 'https://g.page/r/abc/review', reviewFb: 'https://www.facebook.com/dr-yousef-clinic/reviews' };

  it('show "Share your experience" with the Google and Facebook buttons to a PRO dentist\'s finished patient, only the links that were filled in', () => {
    const c = finished();
    const en = copyOf(page(c, withLinks, true), 'en');
    expect(en).toContain('Share your experience');
    expect(en).toContain('href="https://g.page/r/abc/review"');
    expect(en).toContain('data-a="review_google"');
    expect(en).toContain('href="https://www.facebook.com/dr-yousef-clinic/reviews"');
    expect(en).toContain('data-a="review_facebook"');
    const onlyGoogle = copyOf(page(c, { ...withLinks, reviewFb: '' }, true), 'en');
    expect(onlyGoogle).toContain('data-a="review_google"');
    expect(onlyGoogle).not.toContain('review_facebook');
    expect(copyOf(page(c, { ...withLinks, review: '' }, true), 'en')).not.toContain('review_google');
    expect(copyOf(page(c, { ...withLinks, review: '', reviewFb: '' }, true), 'en')).not.toContain('Share your experience');
    // the Arabic copy has its own words
    expect(copyOf(page(c, withLinks, true), 'ar')).toContain('شاركنا تجربتك');
  });

  it('show NO review button when the dentist is not on Pro, even with both links saved (the facts hold none)', () => {
    const c = finished();
    const html = page(c, withLinks, false);
    expect(html).not.toContain('g.page/r/abc');
    expect(html).not.toContain('facebook.com/dr-yousef');
    expect(html).not.toContain('review_google');
    expect(html).not.toContain('Share your experience');
    expect(parseFacts(html)).toMatchObject({ review: '', reviewFb: '' });
  });

  it('offer the public buttons to EVERY finished patient: no rating, however low, hides them (no review gating), and the private rating cards hold no public button', () => {
    // a patient who rated 2 stars earlier and then finished: the page is the same for them as for anyone (the ratings never reach the page)
    const html = page(finished(), withLinks, true);
    const done = copyOf(html, 'en');
    expect(/<section class="cc ok" data-cc="done"[^>]*>/.exec(done)![0]).not.toContain('hidden');
    expect(done).toContain('review_google');
    // the per-visit rating card is private: a good or a low pane, never a link to a public review
    const rate = /<section class="cc" data-cc="rate"[^]*?<\/section>/.exec(copyOf(page(ortho({ done: [['Extractions', 1]] }), withLinks, true), 'en'))![0];
    expect(rate).not.toContain('review');
    expect(rate).not.toContain('g.page');
    expect(rate).toContain('data-a="rate"');
    expect(rate).toContain('Send privately');
    // nothing in the facts makes the buttons depend on stars
    expect(JSON.stringify(parseFacts(html))).not.toMatch(/stars|rating/i);
  });

  it('lets the patient leave a few words after a GOOD rating too, with their own tick "the doctor may show my words, without my name" (empty by default), in both panes and both languages', () => {
    const html = page(ortho({ done: [['Extractions', 1]] }), withLinks, true);
    for (const lang of ['en', 'ar'] as const) {
      const rate = /<section class="cc" data-cc="rate"[^]*?<\/section>/.exec(copyOf(html, lang))![0];
      const good = /<div data-p="good">[^]*?(?=<div data-p="low">)/.exec(rate)?.[0] ?? '';
      const low = /<div data-p="low">[^]*?(?=<div data-p="thanks">)/.exec(rate)?.[0] ?? '';
      for (const pane of [good, low]) {
        expect(pane, lang).toContain('<textarea class="cn"');
        // a tick that is never ticked for the patient, with the sentence beside it
        expect(pane, lang).toMatch(/<input type="checkbox" class="cs">/);
        expect(pane, lang).not.toContain('checked');
        expect(pane, lang).toContain('data-a="note"');
      }
      expect(rate, lang).toContain(lang === 'en' ? 'The doctor may show my words on their public page, without my name' : 'يمكن للطبيب عرض كلماتي في صفحته العامة دون ذكر اسمي');
      expect(rate, lang).toContain(lang === 'en' ? 'Leave this box empty and only the clinic reads your words.' : 'اترك المربع فارغًا وستقرأ العيادة كلماتك وحدها.');
    }
    // the public review buttons stay out of the private card
    expect(/<section class="cc" data-cc="rate"[^]*?<\/section>/.exec(copyOf(html, 'en'))![0]).not.toContain('review');
  });

  it('gives gentle starter phrases the patient taps to copy and finishes in their own words (never a ready-made review), and a way to tell the doctor privately first', () => {
    const en = copyOf(page(finished(), withLinks, true), 'en');
    const prompts = [...en.matchAll(/data-a="prompt" data-v="(\d)">([^<]+)</g)].map((m) => m[2]);
    expect(prompts).toEqual(['What I liked most:', 'The clinic was', 'My treatment took']);
    for (const p of prompts) expect(p!.length).toBeLessThan(30);
    expect(en).toContain('privately first');
    expect(en).toContain('Something not right?');
  });

  it('celebrate a finished treatment (with the before and after) and leave "Your next step" out', () => {
    const html = page(ortho({ done: [['Extractions', 400], ['Bond upper', 200], ['Class II elastics', 1]] }));
    const en = copyOf(html, 'en');
    expect(en).toContain('Congratulations, Mona');
    expect(en).toContain('Wear your retainer every night');
    expect(en).toContain('class="pair"');
    expect(en).not.toContain('Why it matters');
  });
});

describe('the facts that name the visit', () => {
  it('number the visit by the days a step was ticked on: two steps on one day are one visit, a new day is a new visit', () => {
    const one = contents(ortho({ done: [['Extractions', 5], ['Bond upper', 5]] })).en.retention!;
    expect(one.visitNo).toBe(1);
    const two = contents(ortho({ done: [['Extractions', 9], ['Bond upper', 5]] })).en.retention!;
    expect(two.visitNo).toBe(2);
    expect(contents(ortho()).en.retention!.visitNo).toBeNull();
  });
});

describe('the parent reads and rewrites the page', () => {
  it('reads the facts back from the page, also with quotes and ampersands in the clinic name', () => {
    const c = ortho({ done: [['Extractions', 3]] });
    const html = renderPatientPage(contents(c, PATIENT_REMINDERS_DEFAULT, { clinic: 'Smith & "Sons" <Dental>' }), { b: JPG, a: JPG });
    const facts = parseFacts(html)!;
    expect(facts.clinic).toBe('Smith & "Sons" <Dental>');
    expect(facts).toEqual(contents(c, PATIENT_REMINDERS_DEFAULT, { clinic: 'Smith & "Sons" <Dental>' }).en.retention);
  });

  it('treats a page with no facts, or damaged ones, as a page with no cards', () => {
    expect(parseFacts('<html></html>')).toBeNull();
    expect(parseFacts('<meta name="cc-retention" content="not json">')).toBeNull();
    expect(parseFacts('<meta name="cc-retention" content="{&quot;v&quot;:2}">')).toBeNull();
    expect(parseFacts('<meta name="cc-retention" content="{&quot;v&quot;:1,&quot;on&quot;:5}">')).toBeNull();
  });

  it('reveals only the cards that are due, fills in the day, and adds the one small script', () => {
    const c = ortho({ done: [['Extractions', 1]] });
    const html = page(c);
    const facts = parseFacts(html)!;
    const d = decideCards(facts, { ...env, now: NOW, today: '2026-10-20' });
    const out = applyDecision(html, d);
    expect(out).toContain('<body class="cc-on">');
    expect(out.match(/<script>/g)).toHaveLength(2); // the tap reporter and the read-to-the-end counter
    expect(out).toMatch(/data-cc="visit" data-s="ask"(?! hidden)/);
    expect(out).toMatch(/data-cc="care" data-s="ask" data-day="1"(?! hidden)/);
    expect(out).toMatch(/data-cc="late"[^>]* hidden/);
    expect(out).toContain('Care after your tooth removal · Day 2');
    expect(out).not.toContain('{day}');
    expect(out).not.toContain('{weeks}');
  });
});
