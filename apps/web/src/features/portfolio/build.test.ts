import { describe, expect, it } from 'vitest';
import { PORTFOLIO_TITLE_MAX } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { deriveJourney, putMark, writeJourney } from '@/features/cases/journey';
import { fixtureCase, type Fixture } from '@/features/export/preview/fixtures';
import { loadPageWording } from '@/features/patientPage/build';
import { caseBodyOf, caseMonth, draftOf, leaksPatient, suggestTitle, titleProblem } from './build';
import { portfolioEligibility } from './eligibility';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';

/** A finished cosmetic case: every step done, completed, a before and an after picture. The patient is a made-up person with every identifying field filled in. */
function finished(): Fixture {
  const f = fixtureCase('cosmetic', { photoCount: 4 });
  const cats = photoCategoriesFor(f.sp);
  const face = cats.find((x) => x.kind === 'face')!.id;
  const final = cats.find((x) => x.kind === 'final')!.id;
  f.photos[0]!.category = face;
  f.photos[1]!.category = final;
  f.c.beforeIds = [f.photos[0]!.id];
  f.c.afterIds = [f.photos[1]!.id];
  f.c.status = 'completed';
  // The fixture's tooth chart lists problems nobody planned; this case has none left.
  f.c.widgets = {};
  f.c.patient = { name: 'Mona Hassan Ali', age: '31', dob: '1994-03-17', gender: 'Female', cc: 'My front tooth hurts when I smile', fileNo: 'FILE-84217', phone: '+201001234567' };
  f.c.notes = { ...f.c.notes, include: true };
  let j = f.c.journey;
  for (const s of deriveJourney(f.c, f.sp).stages) for (const x of s.steps) j = putMark(j, `${s.id}|${x.key}`, { s: 'done', at: Date.UTC(2026, 9, 12) }, Date.UTC(2026, 9, 12));
  writeJourney(f.c, j);
  return f;
}

describe('which cases may be shown', () => {
  it('a finished case with a before and an after is ready', () => {
    const f = finished();
    const r = portfolioEligibility(f.c, f.sp, treeFor(f.c), f.photos);
    expect(r).toEqual({ ready: true, before: f.photos[0]!.id, after: f.photos[1]!.id });
  });

  it('says how many steps are left, before anything else', () => {
    const f = finished();
    const first = deriveJourney(f.c, f.sp).stages.find((s) => s.steps.length > 0)!;
    writeJourney(f.c, putMark(f.c.journey, `${first.id}|${first.steps[0]!.key}`, { s: 'planned', at: 1 }, 1));
    f.c.status = 'active';
    const r = portfolioEligibility(f.c, f.sp, treeFor(f.c), f.photos);
    expect(r).toMatchObject({ ready: false, reason: { kind: 'steps_left', n: 1 } });
  });

  it('says there is no after picture, no before picture, and that the case is not marked completed', () => {
    const noAfter = finished();
    noAfter.c.afterIds = [];
    noAfter.photos[1]!.category = 'unused';
    expect(portfolioEligibility(noAfter.c, noAfter.sp, treeFor(noAfter.c), noAfter.photos)).toMatchObject({ ready: false, reason: { kind: 'no_after' } });
    const noBefore = finished();
    noBefore.c.beforeIds = [];
    noBefore.photos.forEach((p) => (p.category = 'unused'));
    expect(portfolioEligibility(noBefore.c, noBefore.sp, treeFor(noBefore.c), noBefore.photos)).toMatchObject({ ready: false, reason: { kind: 'no_before' } });
    const open = finished();
    open.c.status = 'active';
    expect(portfolioEligibility(open.c, open.sp, treeFor(open.c), open.photos)).toMatchObject({ ready: false, reason: { kind: 'not_completed' } });
  });

  it('a case with no steps at all is not finished', () => {
    const f = finished();
    f.c.steps = {};
    f.c.journey = undefined;
    expect(portfolioEligibility(f.c, f.sp, treeFor(f.c), f.photos)).toMatchObject({ ready: false, reason: { kind: 'no_steps' } });
  });
});

describe('the patient never travels', () => {
  const PATIENT_TEXT = ['Mona', 'Hassan Ali', '1994', '03-17', 'FILE-84217', '84217', '01001234567', '1001234567', 'front tooth hurts', 'Female'];

  it('a case with a name, age, date of birth, file number, phone and notes sends none of them', async () => {
    const f = finished();
    f.c.notes = { ...f.c.notes, include: true };
    (f.c.notes as unknown as Record<string, unknown>).text = 'Ask Mona about the 84217 invoice';
    const wording = await loadPageWording(f.c);
    const draft = draftOf(f.c, f.sp, wording, f.photos, { caseRef: f.c.syncId!, before: f.photos[0]!.id, after: f.photos[1]!.id });
    const body = caseBodyOf(draft, ['before', 'after'], f.c.patient, true);
    const sent = JSON.stringify(body);
    for (const secret of PATIENT_TEXT) expect(sent, secret).not.toContain(secret);
    expect(Object.keys(body).sort()).toEqual(['caseRef', 'consent', 'highlights', 'month', 'pictures', 'specialty', 'title']);
    expect(Object.keys(body.highlights).sort()).toEqual(['done', 'plan']);
    expect(body.consent).toBe(true);
    expect(body.caseRef).toBe(f.c.syncId);
    expect(body.month).toMatch(/^2026-10$/);
    // Lines come from the plain-words tables, in both languages.
    expect(body.highlights.done.length).toBeGreaterThan(0);
    expect(body.highlights.done.every((l) => l.en && l.ar)).toBe(true);
  });

  it('a line or a title that says the patient is refused or left out', async () => {
    const f = finished();
    const wording = await loadPageWording(f.c);
    const draft = draftOf(f.c, f.sp, wording, f.photos, { caseRef: f.c.syncId!, before: f.photos[0]!.id, after: f.photos[1]!.id });
    expect(() => caseBodyOf({ ...draft, title: 'Mona smile' }, ['before', 'after'], f.c.patient, true)).toThrow('portfolio_title_names_patient');
    const poisoned = { ...draft, done: [...draft.done, { typed: true, en: 'Mona came twice', ar: 'x', on: true, blocked: false }] };
    const sent = JSON.stringify(caseBodyOf(poisoned, ['before', 'after'], f.c.patient, true));
    expect(sent).not.toContain('Mona');
  });

  it('nothing is built without the patient agreement', async () => {
    const f = finished();
    const wording = await loadPageWording(f.c);
    const draft = draftOf(f.c, f.sp, wording, f.photos, { caseRef: f.c.syncId!, before: f.photos[0]!.id, after: f.photos[1]!.id });
    expect(() => caseBodyOf(draft, ['before', 'after'], f.c.patient, false)).toThrow('portfolio_consent_required');
  });

  it('lines the dentist typed himself start off', async () => {
    const f = finished();
    const wording = await loadPageWording(f.c);
    const draft = draftOf(f.c, f.sp, wording, f.photos, { caseRef: f.c.syncId!, before: f.photos[0]!.id, after: f.photos[1]!.id });
    for (const l of [...draft.plan, ...draft.done]) expect(l.on).toBe(!l.typed && !l.blocked);
    expect(draft.plan.length).toBeLessThanOrEqual(10);
  });
});

describe('the name guard', () => {
  const p = { name: 'Mona Hassan Ali', phone: '+20 100 123 4567', fileNo: 'FILE-84217', dob: '1994-03-17', age: '31' };
  it('finds the name as a whole word, in Arabic anywhere, and the numbers', () => {
    expect(leaksPatient('Smile makeover for Mona', p)).toBe(true);
    expect(leaksPatient('monastery', p)).toBe(false);
    expect(leaksPatient('Alignment of teeth', { ...p, name: 'Ali' })).toBe(false);
    expect(leaksPatient('تجميل ابتسامة منى', { ...p, name: 'منى أحمد' })).toBe(true);
    expect(leaksPatient('Invoice 84217', p)).toBe(true);
    expect(leaksPatient('Call 01001234567', p)).toBe(true);
    expect(leaksPatient('Born in 1994', p)).toBe(true);
    expect(leaksPatient('Call 555', p)).toBe(false);
    expect(leaksPatient('Call +201001234567 now', { ...p, phone: '+201001234567' })).toBe(true);
    expect(leaksPatient('Crown on tooth 16', p)).toBe(false);
  });
  it('checks a title: short, long, patient', () => {
    const pat = { ...p, cc: '', gender: '' };
    expect(titleProblem('A', pat)).toBe('short');
    expect(titleProblem('x'.repeat(PORTFOLIO_TITLE_MAX + 1), pat)).toBe('long');
    expect(titleProblem('Mona makeover', pat)).toBe('patient');
    expect(titleProblem('Smile makeover', pat)).toBeNull();
  });
  it('suggests a title from the first treatments, never longer than the limit', () => {
    const line = (en: string) => ({ typed: false, en, ar: en, on: true, blocked: false });
    expect(suggestTitle([line('Crown: 16'), line('Crown: 17'), line('Whitening')], 'Cosmetic')).toBe('Crown and whitening');
    expect(suggestTitle([], 'Cosmetic')).toBe('Cosmetic');
    expect(suggestTitle([line('x'.repeat(200))], 'Cosmetic').length).toBeLessThanOrEqual(PORTFOLIO_TITLE_MAX);
  });
  it('gives the month of the last step, never a day', () => {
    const f = finished();
    expect(caseMonth(f.c as CaseRecord, f.sp)).toBe('2026-10');
  });
});
