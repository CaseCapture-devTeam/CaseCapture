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

function contents(c: CaseRecord, prefs: PatientReminders | null = PATIENT_REMINDERS_DEFAULT, over: Partial<BilingualOptions> = {}): BilingualContent {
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
    ...(prefs ? { retention: { prefs } } : {}),
    ...over,
  });
}
const page = (c: CaseRecord, prefs: PatientReminders | null = PATIENT_REMINDERS_DEFAULT) => renderPatientPage(contents(c, prefs), { b: JPG, a: JPG }, { origin: 'https://app.test' });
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
    expect(hashOfContent(contents(c))).not.toBe(hashOfContent(contents(c, { ...PATIENT_REMINDERS_DEFAULT, review: 'https://g.page/r/x/review' })));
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

  it('show the Google review button only when the dentist gave a link', () => {
    const c = ortho({ done: [['Extractions', 400], ['Bond upper', 200], ['Class II elastics', 1]] });
    expect(page(c)).not.toContain('Leave a Google review');
    expect(page(c, { ...PATIENT_REMINDERS_DEFAULT, review: 'https://g.page/r/abc/review' })).toContain('href="https://g.page/r/abc/review"');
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
    expect(out.match(/<script>/g)).toHaveLength(1);
    expect(out).toMatch(/data-cc="visit" data-s="ask"(?! hidden)/);
    expect(out).toMatch(/data-cc="care" data-s="ask" data-day="1"(?! hidden)/);
    expect(out).toMatch(/data-cc="late"[^>]* hidden/);
    expect(out).toContain('Care after your tooth removal · Day 2');
    expect(out).not.toContain('{day}');
    expect(out).not.toContain('{weeks}');
  });
});
