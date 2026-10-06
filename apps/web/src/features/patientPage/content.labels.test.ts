import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { addStage, setAddedSteps } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { loadWordingOf } from './build';
import { patientPageContent, type ContentOptions } from './content';
import { chipsOnly, type PageWording } from './wording';

/** Several specialties in one case, the names of stages and plan rows, and what an Arabic page does with a label that has no Arabic. */

const names = (id: string) => {
  const x = getSpecialty(id);
  return { en: x.name, ar: x.nameAr };
};
const ARABIC = /\p{Script=Arabic}/u;
const LATIN = /[A-Za-z]/;

const opts = (over: Partial<ContentOptions> = {}): ContentOptions => ({
  lang: 'ar',
  photoIds: [],
  showName: false,
  say: {},
  photos: [],
  clinic: 'Smile Clinic',
  doctor: 'Hassan',
  logo: null,
  whatsapp: null,
  madeWith: true,
  today: '2026-10-06',
  specialtyName: names,
  ...over,
});

/** A periodontal case with a stage added from endodontics, as in the real case that showed English on an Arabic page. */
function perioWithEndo(title?: string): CaseRecord {
  const { c } = fixtureCase('perio');
  c.problem = {};
  c.plan = [
    { id: 'a', label: 'Diagnosis', values: [] },
    { id: 'b', label: 'Prognosis', values: ['Good'] },
    { id: 'c', label: 'Non-surgical therapy', values: ['Scaling & root planing'] },
  ];
  c.steps = { '0': [{ text: 'Scaling & root planing', hl: false }], '1': [{ text: 'Re-probing', hl: false }], '2': [{ text: 'Crown lengthening', hl: false }] };
  let j = addStage(undefined, getSpecialty('endo'), { newId: () => 'e1', ...(title !== undefined ? { title } : {}) });
  j = setAddedSteps(j, 'x:e1', [
    { text: 'Local anesthesia', hl: false },
    { text: 'Rubber dam isolation', hl: false },
    { text: 'Access cavity', hl: false },
  ]);
  c.journey = j;
  return c;
}
const perio = () => getSpecialty('perio');
async function page(c: CaseRecord, lang: 'ar' | 'en', over: Partial<ContentOptions> = {}, w?: PageWording) {
  const wording = w ?? (await loadWordingOf('perio', ['perio', 'endo']));
  return patientPageContent(c, perio(), wording, opts({ lang, ...over }));
}
const stage = (p: Awaited<ReturnType<typeof page>>, id: string) => p.stages.find((x) => x.id === id)!;

describe('a case with a stage added from another specialty', () => {
  it("looks the steps of that stage up in THAT specialty's wording", async () => {
    const ar = await page(perioWithEndo('Endodontics'), 'ar');
    expect(stage(ar, 'x:e1').steps.map((x) => [x.text, x.source])).toEqual([
      ['تخدير المنطقة ليكون العلاج مريحًا', 'plain'],
      ['غطاء مطاطي رقيق حول السن يُبقيه نظيفًا وجافًا ويحميك', 'plain'],
      ['عمل فتحة صغيرة في أعلى السن للوصول إلى العصب', 'plain'],
    ]);
    const en = await page(perioWithEndo('Endodontics'), 'en');
    expect(stage(en, 'x:e1').steps[0]).toMatchObject({ text: 'Numbing the area so the treatment is comfortable', source: 'plain' });
  });

  it("with only the case's own wording loaded those steps stay as typed (what the page used to do)", async () => {
    const own = (await loadWordingOf('perio', ['perio'])).by.perio!.chips;
    const ar = await page(perioWithEndo('Endodontics'), 'ar', {}, chipsOnly('perio', own));
    expect(stage(ar, 'x:e1').steps[0]).toMatchObject({ text: 'Local anesthesia', source: 'typed' });
  });

  it("falls back to the case's own wording, then to any loaded wording, then to the chip as typed", async () => {
    const c = perioWithEndo('Endodontics');
    c.journey = setAddedSteps(c.journey, 'x:e1', [{ text: 'Crown lengthening', hl: false }, { text: 'Class II skeletal', hl: false }, { text: 'Something only I write', hl: false }]);
    const steps = stage(await page(c, 'ar'), 'x:e1').steps;
    // a perio chip in an endo stage: the case's own file knows it
    expect(steps[0]).toMatchObject({ text: 'إعادة تشكيل اللثة ليظهر جزء أكبر من السن لتثبيت حشو أو تلبيسة', source: 'plain' });
    // an orthodontic chip: no loaded file knows it
    expect(steps[1]!.source).toBe('typed');
    expect(steps[2]).toMatchObject({ text: 'Something only I write', source: 'typed' });
    // any loaded file: a chip only the endo file knows, in one of the case's own stages
    const own = perioWithEndo('Endodontics');
    own.steps['0'] = [{ text: 'Access cavity', hl: false }];
    expect(stage(await page(own, 'ar'), 'p:0').steps[0]).toMatchObject({ source: 'plain' });
  });

  it('names the added stage after its specialty, in the page language', async () => {
    expect(stage(await page(perioWithEndo('Endodontics'), 'ar'), 'x:e1').title).toMatchObject({ text: 'علاج الجذور', source: 'plain' });
    expect(stage(await page(perioWithEndo('علاج الجذور'), 'en'), 'x:e1').title).toMatchObject({ text: 'Endodontics', source: 'plain' });
    expect(stage(await page(perioWithEndo(''), 'ar'), 'x:e1').title.text).toBe('علاج الجذور');
  });

  it("keeps a name the dentist gave the added stage, and the dentist's own words win", async () => {
    const renamed = await page(perioWithEndo('Root canal visit'), 'ar');
    expect(stage(renamed, 'x:e1').title).toMatchObject({ text: 'Root canal visit', source: 'typed' });
    const said = await page(perioWithEndo('Endodontics'), 'ar', { say: { 't:x:e1': 'زيارة علاج الجذر' } });
    expect(stage(said, 'x:e1').title).toMatchObject({ text: 'زيارة علاج الجذر', source: 'edited', auto: 'علاج الجذور' });
  });
});

describe('the names of stages and the titles of plan rows', () => {
  it('have plain twins in both languages', async () => {
    const c = perioWithEndo('Endodontics');
    const ar = await page(c, 'ar');
    expect(ar.stages.filter((x) => x.id.startsWith('p:')).map((x) => x.title.text)).toEqual(['المرحلة الأولى: علاج بدون جراحة', 'فحص للاطمئنان على حالة اللثة', 'المرحلة الثانية: جراحة عند الحاجة ثم المتابعة']);
    expect(ar.plan.map((g) => g.title.text)).toEqual(['المتوقع من العلاج', 'العلاج بدون جراحة']);
    const en = await page(c, 'en');
    expect(en.stages[0]!.title).toMatchObject({ text: 'First stage: treatment without surgery', source: 'plain' });
    expect(en.plan.map((g) => g.title.text)).toEqual(['What to expect', 'Treatment without surgery']);
  });

  it('lets the dentist reword them', async () => {
    const ar = await page(perioWithEndo('Endodontics'), 'ar', { say: { 'pg:prognosis': 'ماذا نتوقع', 't:p:0': 'البداية' } });
    expect(ar.plan[0]!.title).toMatchObject({ text: 'ماذا نتوقع', source: 'edited', auto: 'المتوقع من العلاج' });
    expect(ar.stages[0]!.title).toMatchObject({ text: 'البداية', source: 'edited' });
  });

  it('on an Arabic page, a stage of the dentist\'s own template with no twin becomes "المرحلة n", by its place on the page', async () => {
    const c = perioWithEndo('Endodontics');
    const sp = structuredClone(perio());
    sp.steps = sp.steps.map((col, i) => (i === 1 ? { ...col, label: 'My own phase' } : col));
    const w = await loadWordingOf('perio', ['perio', 'endo']);
    const ar = patientPageContent(c, sp, w, opts({ lang: 'ar' }));
    expect(stage(ar, 'p:1').title).toMatchObject({ text: 'المرحلة 2', source: 'typed' });
    // the same label on an English page is shown as typed
    expect(stage(patientPageContent(c, sp, w, opts({ lang: 'en' })), 'p:1').title).toMatchObject({ text: 'My own phase', source: 'typed' });
    // a label typed in Arabic is kept on either page
    sp.steps = sp.steps.map((col, i) => (i === 1 ? { ...col, label: 'مرحلتي' } : col));
    expect(stage(patientPageContent(c, sp, w, opts({ lang: 'ar' })), 'p:1').title).toMatchObject({ text: 'مرحلتي', source: 'typed' });
    expect(stage(patientPageContent(c, sp, w, opts({ lang: 'en' })), 'p:1').title).toMatchObject({ text: 'مرحلتي', source: 'typed' });
  });

  it('on an Arabic page, a plan row title with no twin is left out and its lines stand alone; the dentist can still write one', async () => {
    const c = perioWithEndo('Endodontics');
    c.plan = [{ id: 'z', label: 'My own row', values: ['Scaling & root planing'] }];
    const ar = await page(c, 'ar');
    expect(ar.plan[0]!.title).toMatchObject({ key: 'pg:my own row', text: '', source: 'typed' });
    expect(ar.plan[0]!.lines).toHaveLength(1);
    expect((await page(c, 'ar', { say: { 'pg:my own row': 'خطتي' } })).plan[0]!.title).toMatchObject({ text: 'خطتي', source: 'edited' });
    expect((await page(c, 'en')).plan[0]!.title.text).toBe('My own row');
    c.plan = [{ id: 'z', label: 'صفي', values: ['Scaling & root planing'] }];
    expect((await page(c, 'ar')).plan[0]!.title.text).toBe('صفي');
  });

  it('on an English page, chips and labels the dentist typed in Arabic are shown as typed', async () => {
    const c = perioWithEndo('Endodontics');
    c.problem = { '0': [{ text: 'التهاب لثة شديد', hl: false }] };
    c.plan = [{ id: 'z', label: 'خطة العلاج', values: ['تنظيف عميق'] }];
    const en = await page(c, 'en');
    expect(en.found[0]).toMatchObject({ text: 'التهاب لثة شديد', source: 'typed' });
    expect(en.plan[0]!.title.text).toBe('خطة العلاج');
    expect(en.plan[0]!.lines[0]!.text).toBe('تنظيف عميق');
  });
});

describe('nothing on an Arabic page is left in English', () => {
  it('every title and line of a full perio case with an added endo stage is Arabic, from the plain twins', async () => {
    const { c } = fixtureCase('perio');
    const sp = perio();
    c.problem = {};
    sp.problem.forEach((col, i) => (c.problem[String(i)] = col.presets.slice(0, 2).map((text) => ({ text, hl: false }))));
    c.steps = {};
    sp.steps.forEach((col, i) => (c.steps[String(i)] = col.presets.slice(0, 2).map((text) => ({ text, hl: false }))));
    c.plan = sp.plan.map((row, i) => ({ id: String(i), label: row.label, values: row.presets.slice(0, 1) }));
    let j = addStage(undefined, getSpecialty('endo'), { newId: () => 'e1', title: 'Endodontics' });
    j = setAddedSteps(j, 'x:e1', getSpecialty('endo').steps.flatMap((col) => col.presets.slice(0, 1)).map((text) => ({ text, hl: false })));
    c.journey = j;
    const ar = await page(c, 'ar');
    const lines = [...ar.found, ...ar.plan.flatMap((g) => [g.title, ...g.lines]), ...ar.stages.flatMap((x) => [x.title, ...x.steps])];
    expect(lines.length).toBeGreaterThan(15);
    expect(lines.filter((l) => LATIN.test(l.text) || !ARABIC.test(l.text)).map((l) => `${l.key} = ${l.text}`)).toEqual([]);
    expect(lines.every((l) => l.source === 'plain')).toBe(true);
  });
});
