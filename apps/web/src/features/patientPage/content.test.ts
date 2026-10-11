import { beforeAll, describe, expect, it } from 'vitest';
import { loadWordingOf } from './build';
import type { PageWording } from './wording';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { cycleMark, markKey, setNextVisit, setOwner, writeJourney } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { NO_SAY, cleanSay, firstNameOf, formatVisit, hashOfContent, mapContents, milestoneOf, patientPageContent, patientPageContents, previewLines, withoutRetiredSay, type BilingualOptions, type ContentOptions } from './content';
import { hashOne } from './testKit';

let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

const TODAY = '2026-10-06';
const opts = (over: Partial<ContentOptions> = {}): ContentOptions => ({
  lang: 'en',
  photoIds: [],
  showName: false,
  say: {},
  photos: [],
  clinic: 'Smile Clinic',
  doctor: 'Hassan',
  logo: null,
  whatsapp: null,
  madeWith: true,
  today: TODAY,
  ...over,
});

/** An orthodontic case with three problems, a plan and the journey: stage 0 has two steps, stage 1 one, stage 2 one. */
function ortho(): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.problem = { '0': [{ text: 'Mouth breather', hl: false }], '1': [{ text: 'Class II skeletal', hl: false }], '2': [{ text: 'Crowding typed by the dentist', hl: false }] };
  c.plan = [
    { id: 'a', label: 'Appliance', values: ['Roth'] },
    { id: 'b', label: 'Extractions', values: [] },
  ];
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [{ text: 'Debond', hl: false }] };
  c.patient.name = 'Mona Hassan Ali';
  return c;
}
const sp = () => getSpecialty('ortho');
const make = (c: CaseRecord, over: Partial<ContentOptions> = {}) => patientPageContent(c, sp(), wording, opts(over));
const mark = (c: CaseRecord, stage: string, text: string) => writeJourney(c, cycleMark(c.journey, stage, text, 123456789));
/** A step an older version of the app left as skipped (a tap can no longer make one, so the saved data is built by hand). */
const markSkipped = (c: CaseRecord, stage: string, text: string) => writeJourney(c, { ...(c.journey ?? { v: 1 }), marks: { ...(c.journey?.marks ?? {}), [markKey(stage, text)]: { s: 'skipped' } } });

describe('the words of a line: the dentist, then the plain twin, then the chip as typed', () => {
  it('uses the plain twin when there is one, in the page language', () => {
    const c = ortho();
    const en = make(c);
    expect(en.found[0]).toMatchObject({ key: 'f:mouth breather', source: 'plain' });
    expect(en.found[0]!.text).toMatch(/breathe through your mouth/);
    const ar = make(c, { lang: 'ar' });
    expect(ar.found[0]!.text).toBe('التنفس يكون غالبًا من الفم بدل الأنف');
  });

  it('shows a chip without a twin exactly as typed, and says so', () => {
    const line = make(ortho()).found.find((l) => l.text === 'Crowding typed by the dentist');
    expect(line).toMatchObject({ source: 'typed', auto: 'Crowding typed by the dentist' });
  });

  it('a step made from the plan (with its teeth in the name) finds the twin of the treatment and puts the teeth back', () => {
    const c = ortho();
    c.steps = { '0': [{ text: 'Extractions: 16, 26', hl: false }, { text: 'Debond: UR6, UL6 (2)', hl: false }, { text: 'Bond upper: please call', hl: false }, { text: 'Crowns: 16', hl: false }], '1': [], '2': [] };
    const lines = (lang: 'en' | 'ar') => make(c, { lang }).stages.flatMap((st) => st.steps);
    const en = lines('en');
    expect(en.map((x) => [x.text, x.source])).toEqual([
      ['Removing the planned teeth to make room: 16, 26', 'plain'],
      ['Removing the braces and cleaning the glue off your teeth: UR6, UL6 (2)', 'plain'],
      ['Bond upper: please call', 'typed'], // a colon that is not followed by teeth is left alone
      ['Crowns: 16', 'typed'], // no twin for the treatment: exactly as typed
    ]);
    // in Arabic the treatment is said in Arabic and the teeth follow it
    expect(lines('ar')[0]!.text).toMatch(/: 16, 26$/);
    expect(lines('ar')[0]!.text).not.toMatch(/Removing/);
  });

  it("the dentist's own wording wins over the twin, and keeps the automatic words for Reset", () => {
    const content = make(ortho(), { say: { 'f:mouth breather': '  You   breathe\nthrough your mouth ' } });
    expect(content.found[0]).toMatchObject({ text: 'You breathe through your mouth', source: 'edited' });
    expect(content.found[0]!.auto).toMatch(/breathe through your mouth instead of your nose/);
  });

  it('an empty edit is no edit', () => {
    expect(make(ortho(), { say: { 'f:mouth breather': '   ' } }).found[0]!.source).toBe('plain');
  });

  it('a chip saved under an OLD wording finds the twin of its new wording', async () => {
    const sleep = await loadWordingOf('sleep', ['sleep']);
    const { c, sp: s } = fixtureCase('sleep');
    c.problem = { '0': [{ text: 'STOP-BANG ≥ 3', hl: false }] };
    const content = patientPageContent(c, s, sleep, opts());
    const line = content.found[0]!;
    expect(line.key).toBe('f:osa risk factors ≥ 3');
    expect(line.source).toBe('plain');
  });

  it('has no plan rows: the content carries none, whatever the case plan holds, in either language', () => {
    const c = ortho();
    expect(c.plan.some((r) => r.values.length > 0)).toBe(true);
    for (const lang of ['en', 'ar'] as const) {
      const content = make(c, { lang });
      expect('plan' in content).toBe(false);
      const text = JSON.stringify(content);
      expect(text).not.toContain('pg:');
      expect(text).not.toContain('"p:appliance');
      expect(text).not.toContain('Roth');
    }
  });

  it('an old wording of a plan row is not a wording of any line, and changes nothing on the page', () => {
    const c = ortho();
    const plain = make(c);
    const said = make(c, { say: { 'pg:appliance': 'The braces', 'p:appliance|roth': 'Roth braces' } });
    expect(said).toEqual(plain);
    expect(hashOne(said)).toBe(hashOne(plain));
  });

  it('drops the keys of the old plan rows from the wording that is saved, and nothing else', () => {
    const say = { 'pg:appliance': 'a', 'p:appliance|roth': 'b', 'f:mouth breather': 'c', 't:p:0': 'd', 's:p:0|extractions': 'e', 'tooth:16:p:rct': 'f', 'tooth:16:f:caries': 'g' };
    expect(withoutRetiredSay(say)).toEqual({ 'f:mouth breather': 'c', 't:p:0': 'd', 's:p:0|extractions': 'e', 'tooth:16:p:rct': 'f', 'tooth:16:f:caries': 'g' });
    expect(withoutRetiredSay({})).toEqual({});
    expect(cleanSay('  x  ')).toBe('x');
  });
});

describe('the journey on the page', () => {
  it('the first planned step of the current stage is "now", the rest are "next"', () => {
    const c = ortho();
    const stages = make(c).stages;
    expect(stages.map((s) => s.state)).toEqual(['current', 'todo', 'todo']);
    expect(stages[0]!.steps.map((s) => s.status)).toEqual(['now', 'next']);
    expect(stages[1]!.steps.map((s) => s.status)).toEqual(['next']);
  });

  it('a done step is done, and the next planned one becomes "now"', () => {
    const c = ortho();
    mark(c, 'p:0', 'Extractions');
    const first = make(c).stages[0]!;
    expect(first.steps.map((s) => s.status)).toEqual(['done', 'now']);
  });

  it('a finished stage shows all its steps done; the next stage is current', () => {
    const c = ortho();
    mark(c, 'p:0', 'Extractions');
    mark(c, 'p:0', 'Bond upper');
    const stages = make(c).stages;
    expect(stages.map((s) => s.state)).toEqual(['done', 'current', 'todo']);
    expect(stages[0]!.steps.every((s) => s.status === 'done')).toBe(true);
    expect(stages[1]!.steps[0]!.status).toBe('now');
  });

  it('a step an older version left as skipped is not shown and is not counted', () => {
    const c = ortho();
    markSkipped(c, 'p:0', 'Extractions');
    const content = make(c);
    expect(content.stages[0]!.steps).toHaveLength(1);
    expect(content.progress).toEqual({ done: 0, total: 3, percent: 0 });
  });

  it('a stage with nothing left to show, and a stage with no steps, are left out', () => {
    const c = ortho();
    c.steps['2'] = [];
    markSkipped(c, 'p:1', 'Space closure'); // its only step is skipped, so nothing is left to show
    expect(make(c).stages.map((s) => s.id)).toEqual(['p:0']);
  });

  it('counts progress over the steps the patient sees', () => {
    const c = ortho();
    mark(c, 'p:0', 'Extractions');
    expect(make(c).progress).toEqual({ done: 1, total: 4, percent: 25 });
  });

  it('names who is responsible for a stage, only when the dentist chose to show the specialists', () => {
    const c = ortho();
    writeJourney(c, setOwner(c.journey, 'p:1', 'Dr. Sara'));
    const stages = make(c, { showSpecialists: true }).stages;
    expect(stages[1]!.owner).toBe('Dr. Sara');
    expect(stages[0]!.owner).toBeNull();
    // off (and left out, which is the default): no stage names anyone
    for (const over of [{ showSpecialists: false }, {}]) expect(make(c, over).stages.map((s) => s.owner)).toEqual([null, null, null]);
  });

  it('gives another fingerprint with the specialists on than off, and the same one when no stage has a specialist', () => {
    const c = ortho();
    expect(hashOne(make(c, { showSpecialists: true }))).toBe(hashOne(make(c)));
    writeJourney(c, setOwner(c.journey, 'p:1', 'Dr. Sara'));
    expect(hashOne(make(c, { showSpecialists: true }))).not.toBe(hashOne(make(c)));
    expect(hashOne(make(c, { showSpecialists: false }))).toBe(hashOne(make(c)));
  });

  it('lets the dentist reword a stage title and a step', () => {
    const content = make(ortho(), { say: { 't:p:0': 'Getting started', 's:p:0|extractions': 'We remove two teeth' } });
    expect(content.stages[0]!.title).toMatchObject({ text: 'Getting started', source: 'edited' });
    expect(content.stages[0]!.steps[0]).toMatchObject({ text: 'We remove two teeth', source: 'edited' });
  });

  it('carries NO date of a past step anywhere', () => {
    const c = ortho();
    mark(c, 'p:0', 'Extractions');
    const text = JSON.stringify(make(c));
    expect(text).not.toContain('123456789');
    expect(text).not.toMatch(/doneAt|"at"/);
  });
});

describe('progress milestones', () => {
  it('is one calm line by progress', () => {
    expect(milestoneOf(0, 0)).toBeNull();
    expect(milestoneOf(0, 10)).toBe('ready');
    expect(milestoneOf(3, 10)).toBe('started');
    expect(milestoneOf(5, 10)).toBe('half');
    expect(milestoneOf(79, 100)).toBe('half');
    expect(milestoneOf(8, 10)).toBe('almost');
    expect(milestoneOf(10, 10)).toBe('complete');
  });
});

describe('the rest of the page', () => {
  it('writes the next visit in the page language, and only when it is not in the past', () => {
    const c = ortho();
    writeJourney(c, setNextVisit(c.journey, '2026-10-14'));
    expect(make(c).nextVisit).toMatch(/^Wednesday,? 14 October 2026$/);
    expect(make(c, { lang: 'ar' }).nextVisit).toMatch(/14/);
    expect(make(c, { lang: 'ar' }).nextVisit).not.toMatch(/[٠-٩]/);
    expect(make(c, { today: '2026-10-15' }).nextVisit).toBeNull();
    expect(make(c, { today: '2026-10-14' }).nextVisit).toMatch(/14 October 2026/);
    expect(formatVisit('not a date', 'en')).toBeNull();
  });

  it('has no patient name unless the dentist switched it on, and then only the first name', () => {
    const c = ortho();
    expect(make(c).firstName).toBeNull();
    expect(JSON.stringify(make(c))).not.toContain('Mona');
    expect(make(c, { showName: true }).firstName).toBe('Mona');
    expect(JSON.stringify(make(c, { showName: true }))).not.toContain('Hassan Ali');
    expect(firstNameOf('   ')).toBeNull();
  });

  it('uses the case doctor, else the saved one, titled for the page language', () => {
    const c = ortho();
    c.doctor = '';
    expect(make(c).clinic.doctor).toBe('Dr. Hassan');
    expect(make(c, { lang: 'ar' }).clinic.doctor).toBe('د. Hassan');
    c.doctor = 'Sara';
    expect(make(c).clinic.doctor).toBe('Dr. Sara');
  });

  it('keeps only the chosen photos that exist, with their roles', () => {
    const c = ortho();
    c.beforeIds = ['b'];
    c.afterIds = ['a'];
    const photos = [
      { id: 'b', category: 'extraoral', order: 0, cover: false },
      { id: 'a', category: 'final', order: 1, cover: false },
      { id: 'o', category: 'intraoral', order: 2, cover: true },
    ];
    const content = make(c, { photos, photoIds: ['o', 'b', 'a', 'missing', 'o'] });
    expect(content.photos).toEqual([
      { id: 'o', role: 'other' },
      { id: 'b', role: 'before' },
      { id: 'a', role: 'after' },
    ]);
  });

  it('needs a real number for the question button', () => {
    expect(make(ortho(), { whatsapp: '+201001234567' }).whatsapp).toBe('+201001234567');
    expect(make(ortho(), { whatsapp: '+' }).whatsapp).toBeNull();
    expect(make(ortho(), { whatsapp: null }).whatsapp).toBeNull();
  });

  it('lists every rewordable line in reading order', () => {
    const groups = previewLines(make(ortho()));
    expect(groups.map((g) => g.id)).toEqual(['found', 'journey']);
    expect(groups[1]!.lines[0]!.key).toBe('t:p:0');
    expect(groups.some((g) => (g.id as string) === 'plan' || g.lines.some((l) => l.key.startsWith('pg:') || l.key.startsWith('p:appliance')))).toBe(false);
  });
});

describe('the fingerprint', () => {
  it('is the same for the same case, and changes with a tapped step, a reworded line or a new date', () => {
    const c = ortho();
    const h0 = hashOne(make(c));
    expect(hashOne(make(c))).toBe(h0);
    expect(hashOne(make(structuredClone(c)))).toBe(h0);
    const done = ortho();
    mark(done, 'p:0', 'Extractions');
    expect(hashOne(make(done))).not.toBe(h0);
    expect(hashOne(make(c, { say: { 'f:mouth breather': 'Mouth breathing' } }))).not.toBe(h0);
    const dated = ortho();
    writeJourney(dated, setNextVisit(dated.journey, '2026-11-01'));
    expect(hashOne(make(dated))).not.toBe(h0);
  });

  it('does not change with the time a step was done (that date is in the case, never in the content)', () => {
    const a = ortho();
    const b = ortho();
    writeJourney(a, cycleMark(a.journey, 'p:0', 'Extractions', 1));
    writeJourney(b, cycleMark(b.journey, 'p:0', 'Extractions', 99999));
    expect(hashOne(make(a))).toBe(hashOne(make(b)));
  });
});

describe('the two languages of one page', () => {
  const both = (c: CaseRecord, over: Partial<BilingualOptions> = {}) => {
    const { lang: _lang, say: _say, ...rest } = opts();
    void _lang;
    void _say;
    return patientPageContents(c, sp(), wording, { ...rest, say: NO_SAY, ...over });
  };

  it('is the English content and the Arabic content of the same case: same steps and facts, each in its own words', () => {
    const c = ortho();
    mark(c, 'p:0', 'Extractions');
    const b = both(c);
    expect(b.en.lang).toBe('en');
    expect(b.ar.lang).toBe('ar');
    expect(b.en.progress).toEqual(b.ar.progress);
    expect(b.en.stages.map((s) => s.id)).toEqual(b.ar.stages.map((s) => s.id));
    expect(b.en.found.map((l) => l.key)).toEqual(b.ar.found.map((l) => l.key));
    expect(b.en.found[0]!.text).toBe(make(c).found[0]!.text);
    expect(b.ar.found[0]!.text).toBe(make(c, { lang: 'ar' }).found[0]!.text);
    expect(b.en.found[0]!.text).not.toBe(b.ar.found[0]!.text);
  });

  it('takes the dentist’s words of each language from that language only: a line reworded in Arabic stays as it was in English', () => {
    const c = ortho();
    const b = both(c, { say: { en: { 'f:mouth breather': 'English edit' }, ar: { 'f:mouth breather': 'تعديل عربي' } } });
    expect(b.en.found[0]).toMatchObject({ text: 'English edit', source: 'edited' });
    expect(b.ar.found[0]).toMatchObject({ text: 'تعديل عربي', source: 'edited' });
    const arOnly = both(c, { say: { en: {}, ar: { 'f:mouth breather': 'تعديل عربي' } } });
    expect(arOnly.en.found[0]).toMatchObject({ source: 'plain' });
    expect(arOnly.en.found[0]!.text).toBe(both(c).en.found[0]!.text);
    expect(arOnly.ar.found[0]).toMatchObject({ source: 'edited' });
  });

  it('shows a chip the dentist typed himself as typed in both languages, flagged as his own words in both', () => {
    const b = both(ortho());
    for (const l of [b.en, b.ar]) expect(l.found.find((x) => x.auto === 'Crowding typed by the dentist')).toMatchObject({ text: 'Crowding typed by the dentist', source: 'typed' });
  });

  it('has a fingerprint that covers both languages: a line reworded in either one changes it, and an unchanged case gives the same one', () => {
    const c = ortho();
    const h0 = hashOfContent(both(c));
    expect(hashOfContent(both(structuredClone(c)))).toBe(h0);
    expect(hashOfContent(both(c, { say: { en: { 'f:mouth breather': 'x' }, ar: {} } }))).not.toBe(h0);
    expect(hashOfContent(both(c, { say: { en: {}, ar: { 'f:mouth breather': 'x' } } }))).not.toBe(h0);
    // the same edit in the two languages is not the same thing as in one
    expect(hashOfContent(both(c, { say: { en: { 'f:mouth breather': 'x' }, ar: {} } }))).not.toBe(hashOfContent(both(c, { say: { en: {}, ar: { 'f:mouth breather': 'x' } } })));
  });

  it('is not the fingerprint of the one-language content an older app made', () => {
    const c = ortho();
    const old = hashOne(make(c, { lang: 'ar' }));
    expect(hashOfContent(both(c))).not.toBe(old);
    expect(hashOfContent(both(c))).not.toBe(hashOne(make(c)));
  });

  it('cuts the logo down to its size in the fingerprint, for both languages', () => {
    const c = ortho();
    const a = hashOfContent(both(c, { logo: 'data:image/png;base64,AAAA' }));
    expect(hashOfContent(both(c, { logo: 'data:image/png;base64,BBBB' }))).toBe(a);
    expect(hashOfContent(both(c, { logo: 'data:image/png;base64,BBBBBBBB' }))).not.toBe(a);
  });

  it('can be changed in both languages at once', () => {
    const b = mapContents(both(ortho()), (x) => ({ ...x, madeWith: false }));
    expect([b.en.madeWith, b.ar.madeWith]).toEqual([false, false]);
  });
});
