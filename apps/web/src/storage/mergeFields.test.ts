import { describe, expect, it } from 'vitest';
import type { CaseJourney, CaseRecord, Tag } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { cycleMark, markKey } from '@/features/cases/journey';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { mergeCaseFields, sameCaseContent } from './mergeFields';
import { mergePatientPageCharge } from './merge';

const chips = (...names: string[]): Tag[] => names.map((text) => ({ text, hl: false }));
const make = (over: Partial<CaseRecord> = {}): CaseRecord => ({ ...blankCase(BUILT_IN_SPECIALTIES.endo!), id: 'c1', createdAt: 1, updatedAt: 1000, syncId: 'sync-1', ...over });
const marksOf = (c: CaseRecord) => Object.fromEntries(Object.entries(c.journey?.marks ?? {}).map(([k, m]) => [k, m.at ?? m.s]));
const keysOf = (c: CaseRecord) => Object.keys(c.journey?.marks ?? {}).sort();
const texts = (tags: Tag[] | undefined) => (tags ?? []).map((t) => t.text);

const PAGE = (id: string, createdAt: number, extra: Record<string, unknown> = {}) => ({ id, key: 'k'.repeat(43), lang: 'en' as const, photoIds: [], showName: true, say: {}, createdAt, updatedAt: createdAt, hash: 'h', ...extra });
const TEAM = (id: string, appliedSeq: number, extra: Record<string, unknown> = {}) => ({ id, key: 'k'.repeat(43), showPatient: false, allowExport: false, sharedAt: 1, publishedAt: 2, hash: 'h', appliedSeq, ...extra });

describe('typed content is the winner\'s', () => {
  it('patient, complaint, notes, doctor, chip wording of a chip both have and the rationale come from the winner', () => {
    const winner = make({ updatedAt: 2000, patient: { ...make().patient, name: 'Winner', cc: 'pain' }, doctor: 'Dr W', justify: { a: 'winner words' }, notes: { include: true, rows: 3, date: true, wire: false, next: true } });
    const loser = make({ updatedAt: 1500, patient: { ...make().patient, name: 'Loser', cc: 'swelling' }, doctor: 'Dr L', justify: { a: 'loser words', b: 'only loser' }, notes: { include: false, rows: 9, date: false, wire: true, next: false } });
    const m = mergeCaseFields(winner, loser);
    expect(m.patient.name).toBe('Winner');
    expect(m.patient.cc).toBe('pain');
    expect(m.doctor).toBe('Dr W');
    expect(m.notes).toEqual(winner.notes);
    expect(m.justify).toEqual({ a: 'winner words' });
  });

  it('is pure: neither copy is changed, and the result is a new object', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('a') } });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('b') } });
    const w = JSON.stringify(winner);
    const l = JSON.stringify(loser);
    const m = mergeCaseFields(winner, loser);
    expect(JSON.stringify(winner)).toBe(w);
    expect(JSON.stringify(loser)).toBe(l);
    m.steps['0']![0]!.text = 'changed';
    expect(winner.steps['0']![0]!.text).toBe('a');
  });

  it('the merged copy is one past the newer of the two, whichever way round they are given', () => {
    const a = make({ updatedAt: 2000 });
    const b = make({ updatedAt: 1500 });
    expect(mergeCaseFields(a, b).updatedAt).toBe(2001);
    expect(mergeCaseFields(b, a).updatedAt).toBe(2001);
  });

  it('the device bookkeeping is the winner\'s', () => {
    const winner = make({ updatedAt: 2000, driveFolderId: 'folder-w', driveSyncedAt: 900 });
    const loser = make({ updatedAt: 1500, driveFolderId: 'folder-l', driveSyncedAt: 1400 });
    expect(mergeCaseFields(winner, loser)).toMatchObject({ driveFolderId: 'folder-w', driveSyncedAt: 900 });
  });
});

describe('journey marks (ticks)', () => {
  const steps = { '0': chips('s1', 's2', 's3') };
  const tick = (c: CaseRecord, text: string, at: number) => void (c.journey = cycleMark(c.journey, 'p:0', text, at));

  it('a tick only one side has is kept (union by step)', () => {
    const winner = make({ updatedAt: 2000, steps });
    tick(winner, 's1', 100);
    const loser = make({ updatedAt: 1500, steps });
    tick(loser, 's2', 200);
    const m = mergeCaseFields(winner, loser);
    expect(marksOf(m)).toEqual({ 'p:0|s1': 100, 'p:0|s2': 200 });
  });

  it('when both have the step, the newer tick wins (the winner on a tie)', () => {
    const winner = make({ updatedAt: 2000, steps, journey: { v: 1, marks: { 'p:0|s1': { s: 'done', at: 100 }, 'p:0|s2': { s: 'done', at: 300 }, 'p:0|s3': { s: 'done', at: 50 } } } });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, marks: { 'p:0|s1': { s: 'done', at: 400 }, 'p:0|s2': { s: 'done', at: 250 }, 'p:0|s3': { s: 'done', at: 50 } } } });
    expect(marksOf(mergeCaseFields(winner, loser))).toEqual({ 'p:0|s1': 400, 'p:0|s2': 300, 'p:0|s3': 50 });
  });

  it('a step done on the winner but skipped (no date) on the loser: the dated one is the newer', () => {
    const winner = make({ updatedAt: 2000, steps, journey: { v: 1, marks: { 'p:0|s1': { s: 'skipped' } } } });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, marks: { 'p:0|s1': { s: 'done', at: 10 } } } });
    expect(mergeCaseFields(winner, loser).journey?.marks).toEqual({ 'p:0|s1': { s: 'done', at: 10 } });
  });

  it('a tick only the loser has is kept only if its step still exists in the merged steps', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('s1') } });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, marks: { 'p:0|s2': { s: 'done', at: 5 }, 'p:0|gone': { s: 'done', at: 6 } } } });
    // s2 is a step the loser added (so it comes in with its tick); "gone" is no step anywhere
    const m = mergeCaseFields(winner, loser);
    expect(texts(m.steps['0'])).toEqual(['s1', 's2', 's3']);
    expect(keysOf(m)).toEqual(['p:0|s2']);
  });

  it('a mark that points to an added stage comes in with that stage', () => {
    const winner = make({ updatedAt: 2000 });
    const loser = make({ updatedAt: 1500, journey: { v: 1, added: [{ id: 'x:one', specialty: 'ortho', title: 'T', steps: chips('al1') }], marks: { 'x:one|al1': { s: 'done', at: 7 } } } });
    const m = mergeCaseFields(winner, loser);
    expect(keysOf(m)).toEqual(['x:one|al1']);
    expect(m.journey?.added?.[0]?.id).toBe('x:one');
  });

  it('an un-tick on the loser (after the winner\'s tick) removes the tick', () => {
    const winner = make({ updatedAt: 2000, steps });
    tick(winner, 's1', 100);
    const loser = make({ updatedAt: 1500, steps });
    tick(loser, 's1', 50);
    tick(loser, 's1', 300); // un-tick at 300
    expect(loser.journey?.cleared).toEqual({ 'p:0|s1': 300 });
    const m = mergeCaseFields(winner, loser);
    expect(keysOf(m)).toEqual([]);
    expect(m.journey?.cleared).toEqual({ 'p:0|s1': 300 }); // remembered, for a third device
  });

  it('an un-tick on the winner removes the loser\'s older tick', () => {
    const winner = make({ updatedAt: 2000, steps });
    tick(winner, 's1', 100);
    tick(winner, 's1', 300);
    const loser = make({ updatedAt: 1500, steps });
    tick(loser, 's1', 100);
    expect(keysOf(mergeCaseFields(winner, loser))).toEqual([]);
  });

  it('a tick newer than the un-tick stays, and the memory of the un-tick is dropped', () => {
    const winner = make({ updatedAt: 2000, steps });
    tick(winner, 's1', 500);
    const loser = make({ updatedAt: 1500, steps });
    tick(loser, 's1', 100);
    tick(loser, 's1', 300); // un-ticked at 300, ticked again on the winner at 500
    const m = mergeCaseFields(winner, loser);
    expect(marksOf(m)).toEqual({ 'p:0|s1': 500 });
    expect(m.journey?.cleared).toBeUndefined();
  });

  it('a skipped step (no date) is removed by any un-tick', () => {
    const winner = make({ updatedAt: 2000, steps, journey: { v: 1, marks: { 'p:0|s1': { s: 'skipped' } } } });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, cleared: { 'p:0|s1': 40 } } });
    expect(keysOf(mergeCaseFields(winner, loser))).toEqual([]);
  });

  it('the memory of an un-tick for a step that is not there is not carried over', () => {
    const winner = make({ updatedAt: 2000, steps });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, cleared: { 'p:0|s1': 40, 'p:0|nothere': 50 } } });
    expect(mergeCaseFields(winner, loser).journey?.cleared).toEqual({ 'p:0|s1': 40 });
  });

  it('the markKey of a step is the key used (case of the text does not matter)', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('Extractions') } });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('extractions') }, journey: { v: 1, marks: { [markKey('p:0', 'EXTRACTIONS')]: { s: 'done', at: 9 } } } });
    const m = mergeCaseFields(winner, loser);
    expect(texts(m.steps['0'])).toEqual(['Extractions']); // not added twice
    expect(keysOf(m)).toEqual(['p:0|extractions']);
  });
});

describe('steps and stages the loser added', () => {
  it('are appended to the winner\'s list in the loser\'s order; ones both have are not repeated (compared as chips are)', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A', 'B', 'C') } });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('b', 'X', 'a', 'Y') } });
    expect(texts(mergeCaseFields(winner, loser).steps['0'])).toEqual(['A', 'B', 'C', 'X', 'Y']);
  });

  it('13 + 2 added on the other device is 15 on both, from either side', () => {
    const base = Array.from({ length: 13 }, (_, i) => `s${i}`);
    const a = make({ updatedAt: 2000, steps: { '0': chips(...base) } });
    const b = make({ updatedAt: 1500, steps: { '0': chips(...base, 'n1', 'n2') } });
    for (const [w, l] of [[a, b], [b, a]] as const) expect(texts(mergeCaseFields(w, l).steps['0'])).toHaveLength(15);
  });

  it('a slot only the loser has comes in; an empty or damaged slot is ignored', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A') } });
    const loser = make({ updatedAt: 1500, steps: { '1': chips('N'), '2': [], '3': 'x' as never, '4': [{ nope: 1 }] as never } });
    const m = mergeCaseFields(winner, loser);
    expect(texts(m.steps['1'])).toEqual(['N']);
    expect(m.steps['2']).toBeUndefined();
    expect(m.steps['3']).toBeUndefined();
  });

  it('a step the winner REMOVED comes back (the one honest limit): nothing the loser added is ever lost', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A') } }); // removed B
    const loser = make({ updatedAt: 1500, steps: { '0': chips('A', 'B') } });
    expect(texts(mergeCaseFields(winner, loser).steps['0'])).toEqual(['A', 'B']);
  });

  it('added stages: one only the loser has comes in whole (steps, owner); one both have gets the loser\'s new steps', () => {
    const winner = make({
      updatedAt: 2000,
      journey: { v: 1, added: [{ id: 'x:both', specialty: 'ortho', title: 'Both', steps: chips('w1') }], stages: { 'x:both': { owner: 'Dr W' } } },
    });
    const loser = make({
      updatedAt: 1500,
      journey: {
        v: 1,
        added: [
          { id: 'x:both', specialty: 'ortho', title: 'Both L', steps: chips('w1', 'l1') },
          { id: 'x:only', specialty: 'perio', title: 'Only', steps: chips('p1', 'p2') },
        ],
        stages: { 'x:both': { owner: 'Dr L' }, 'x:only': { owner: 'Dr P' } },
      },
    });
    const j = mergeCaseFields(winner, loser).journey!;
    expect(j.added?.map((a) => [a.id, a.title, a.steps.map((t) => t.text)])).toEqual([
      ['x:both', 'Both', ['w1', 'l1']],
      ['x:only', 'Only', ['p1', 'p2']],
    ]);
    expect(j.stages).toEqual({ 'x:both': { owner: 'Dr W' }, 'x:only': { owner: 'Dr P' } });
  });

  it('the winner\'s order, hidden stages, stage owners and notes, and next visit are kept', () => {
    const winner = make({ updatedAt: 2000, journey: { v: 1, order: ['p:1', 'p:0'], hidden: ['p:2'], stages: { 'p:0': { owner: 'W', note: 'wn' } }, nextVisit: '2026-05-01' } });
    const loser = make({ updatedAt: 1500, journey: { v: 1, order: ['p:0', 'p:1'], hidden: [], stages: { 'p:0': { owner: 'L' }, 'p:1': { owner: 'L1' } }, nextVisit: '2026-06-01' } });
    const j = mergeCaseFields(winner, loser).journey!;
    expect(j).toMatchObject({ order: ['p:1', 'p:0'], hidden: ['p:2'], nextVisit: '2026-05-01', stages: { 'p:0': { owner: 'W', note: 'wn' } } });
    expect(j.stages?.['p:1']).toBeUndefined();
  });

  it('a journey only the loser has comes in (pruned to steps that exist); one only the winner has stays as it is', () => {
    const steps = { '0': chips('s1') };
    const withJourney = make({ updatedAt: 1500, steps, journey: { v: 1, marks: { 'p:0|s1': { s: 'done', at: 3 }, 'p:0|zzz': { s: 'done', at: 4 } }, nextVisit: '2026-05-01' } });
    const plain = make({ updatedAt: 2000, steps });
    const m = mergeCaseFields(plain, withJourney);
    expect(keysOf(m)).toEqual(['p:0|s1']);
    expect(m.journey?.nextVisit).toBe('2026-05-01');
    const m2 = mergeCaseFields(withJourney, plain);
    expect(m2.journey).toEqual(withJourney.journey); // untouched, including its dangling mark
  });
});

describe('photos linked to steps and points, and the teeth of a step', () => {
  const steps = { '0': chips('s1', 's2') };
  it('journey.photos and journey.teeth: union by step, the winner\'s list when both have the step', () => {
    const winner = make({ updatedAt: 2000, steps, journey: { v: 1, photos: { 'p:0|s1': [{ id: 'w1', r: 'b' }] }, teeth: { 'p:0|s1': ['11'] } } });
    const loser = make({
      updatedAt: 1500,
      steps,
      journey: { v: 1, photos: { 'p:0|s1': [{ id: 'l1', r: 'a' }], 'p:0|s2': [{ id: 'l2', r: 'd' }] }, teeth: { 'p:0|s1': ['12'], 'p:0|s2': ['21'] } },
    });
    const j = mergeCaseFields(winner, loser).journey!;
    expect(j.photos).toEqual({ 'p:0|s1': [{ id: 'w1', r: 'b' }], 'p:0|s2': [{ id: 'l2', r: 'd' }] });
    expect(j.teeth).toEqual({ 'p:0|s1': ['11'], 'p:0|s2': ['21'] });
  });

  it('a photo belongs to one step: a loser\'s link to a photo the winner already linked elsewhere is not repeated', () => {
    const winner = make({ updatedAt: 2000, steps, journey: { v: 1, photos: { 'p:0|s1': [{ id: 'same', r: 'b' }] } } });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, photos: { 'p:0|s2': [{ id: 'same', r: 'a' }, { id: 'other', r: 'a' }] } } });
    expect(mergeCaseFields(winner, loser).journey!.photos).toEqual({ 'p:0|s1': [{ id: 'same', r: 'b' }], 'p:0|s2': [{ id: 'other', r: 'a' }] });
  });

  it('links to a step that is not there are not carried over', () => {
    const winner = make({ updatedAt: 2000, steps });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, photos: { 'p:0|ghost': [{ id: 'x', r: 'b' }] }, teeth: { 'p:0|ghost': ['11'] } } });
    const j = mergeCaseFields(winner, loser).journey;
    expect(j?.photos).toBeUndefined();
    expect(j?.teeth).toBeUndefined();
  });

  it('pointPhotos: union by point, the winner\'s list when both have the point', () => {
    const winner = make({ updatedAt: 2000, pointPhotos: { v: 1, points: { 'c:caries': [{ id: 'w1' }] } } });
    const loser = make({ updatedAt: 1500, pointPhotos: { v: 1, points: { 'c:caries': [{ id: 'l1' }], 'i:teeth|caries.deep': [{ id: 'l2', t: '16' }] } } });
    expect(mergeCaseFields(winner, loser).pointPhotos).toEqual({ v: 1, points: { 'c:caries': [{ id: 'w1' }], 'i:teeth|caries.deep': [{ id: 'l2', t: '16' }] } });
    // only one side has them
    expect(mergeCaseFields(make({ updatedAt: 2000 }), loser).pointPhotos?.points['c:caries']).toEqual([{ id: 'l1' }]);
    expect(mergeCaseFields(winner, make({ updatedAt: 1500 })).pointPhotos).toEqual(winner.pointPhotos);
  });
});

describe('findings, problems, plan, tooth charts', () => {
  it('findings and problem chips only the loser has are added; the winner\'s stay', () => {
    const winner = make({ updatedAt: 2000, findings: [{ text: 'Caries 16', flag: true }], problem: { '0': chips('Pain') } });
    const loser = make({ updatedAt: 1500, findings: [{ text: 'caries 16', flag: false }, { text: 'Cracked 21', flag: false }], problem: { '0': chips('pain', 'Swelling'), '1': chips('Mobility') } });
    const m = mergeCaseFields(winner, loser);
    expect(m.findings).toEqual([{ text: 'Caries 16', flag: true }, { text: 'Cracked 21', flag: false }]);
    expect(texts(m.problem['0'])).toEqual(['Pain', 'Swelling']);
    expect(texts(m.problem['1'])).toEqual(['Mobility']);
  });

  it('plan values: added per row (matched by id, then by name); a row only the loser has is added; its rationale comes with an added value', () => {
    const winner = make({
      updatedAt: 2000,
      plan: [
        { id: 'r1', label: 'Treatment', values: ['Root canal'] },
        { id: 'r2', label: 'Restoration', values: [] },
      ],
      justify: { 'why_treatment__root canal': 'winner words' },
    });
    const loser = make({
      updatedAt: 1500,
      plan: [
        { id: 'r1', label: 'Treatment', values: ['root canal', 'Crown'] },
        { id: 'other-id', label: 'RESTORATION', values: ['Post'] },
        { id: 'r9', label: 'Referral', values: ['Perio'] },
      ],
      justify: { 'why_treatment__crown': 'because', 'why_treatment__root canal': 'loser words' },
    });
    const m = mergeCaseFields(winner, loser);
    expect(m.plan.map((r) => [r.label, r.values])).toEqual([
      ['Treatment', ['Root canal', 'Crown']],
      ['Restoration', ['Post']],
      ['Referral', ['Perio']],
    ]);
    expect(m.justify).toEqual({ 'why_treatment__root canal': 'winner words', 'why_treatment__crown': 'because' });
  });

  it('a tooth that only the loser has comes in; a tooth both have keeps the winner\'s entry; names of own options come along', () => {
    const chart = (teeth: Record<string, unknown>, labels?: Record<string, unknown>) => ({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth, ...(labels ? { labels } : {}) });
    const winner = make({ updatedAt: 2000, widgets: { teeth: chart({ '16': { status: ['caries'] } }), other: { x: 1 } } });
    const loser = make({
      updatedAt: 1500,
      widgets: { teeth: chart({ '16': { status: ['crack'] }, '26': { status: ['my.opt'] } }, { 'my.opt': 'My option' }), other: { x: 2 } },
    });
    const m = mergeCaseFields(winner, loser);
    const t = m.widgets.teeth as { teeth: Record<string, unknown>; labels?: Record<string, unknown> };
    expect(t.teeth).toEqual({ '16': { status: ['caries'] }, '26': { status: ['my.opt'] } });
    expect(t.labels).toEqual({ 'my.opt': 'My option' });
    expect(m.widgets.other).toEqual({ x: 1 }); // other widget data: the winner's
  });

  it('the planned-treatment chart too; a chart the winner does not have is not taken over; no new tooth leaves the winner\'s chart untouched', () => {
    const plan = (teeth: Record<string, unknown>) => ({ formatVersion: 1, teeth });
    const winner = make({ updatedAt: 2000, widgets: { teethPlan: plan({ '11': { plan: ['crown'] } }) } });
    const loser = make({ updatedAt: 1500, widgets: { teethPlan: plan({ '12': { plan: ['extraction'] } }), teeth: plan({ '13': { status: ['caries'] } }) } });
    const m = mergeCaseFields(winner, loser);
    expect((m.widgets.teethPlan as { teeth: object }).teeth).toEqual({ '11': { plan: ['crown'] }, '12': { plan: ['extraction'] } });
    expect(m.widgets.teeth).toBeUndefined();
    const same = mergeCaseFields(winner, make({ updatedAt: 1500, widgets: { teethPlan: plan({ '11': { plan: ['other'] } }) } }));
    expect(same.widgets.teethPlan).toEqual(winner.widgets.teethPlan);
  });
});

describe('export, link, sharing, charges', () => {
  it('exportedAt is the later of the two (and stays null when neither exported); sharedAt too', () => {
    expect(mergeCaseFields(make({ updatedAt: 2, exportedAt: 100 }), make({ updatedAt: 1, exportedAt: 300 })).exportedAt).toBe(300);
    expect(mergeCaseFields(make({ updatedAt: 2, exportedAt: 400 }), make({ updatedAt: 1, exportedAt: null })).exportedAt).toBe(400);
    expect(mergeCaseFields(make({ updatedAt: 2, exportedAt: null }), make({ updatedAt: 1, exportedAt: null })).exportedAt).toBeNull();
    expect(mergeCaseFields(make({ updatedAt: 2, sharedAt: null }), make({ updatedAt: 1, sharedAt: 50 })).sharedAt).toBe(50);
  });

  it('status and case type are the winner\'s', () => {
    const m = mergeCaseFields(make({ updatedAt: 2, status: 'done' as never, casetype: 'W' }), make({ updatedAt: 1, status: 'draft', casetype: 'L' }));
    expect(m).toMatchObject({ status: 'done', casetype: 'W' });
  });

  it('the patient page: only the loser has one -> taken; the same page -> the winner\'s; two pages -> the older one (the link the patient holds)', () => {
    const none = make({ updatedAt: 2 });
    const p1 = make({ updatedAt: 1, patientPage: PAGE('AAAAAAAAAAAAAAAA', 100) });
    expect(mergeCaseFields(none, p1).patientPage?.id).toBe('AAAAAAAAAAAAAAAA');
    expect(mergeCaseFields(p1, none).patientPage?.id).toBe('AAAAAAAAAAAAAAAA');
    const sameWinner = make({ updatedAt: 2, patientPage: PAGE('AAAAAAAAAAAAAAAA', 100, { hash: 'new' }) });
    expect(mergeCaseFields(sameWinner, p1).patientPage?.hash).toBe('new');
    const older = make({ updatedAt: 1, patientPage: PAGE('BBBBBBBBBBBBBBBB', 50) });
    const newer = make({ updatedAt: 2, patientPage: PAGE('CCCCCCCCCCCCCCCC', 500) });
    expect(mergeCaseFields(newer, older).patientPage?.id).toBe('BBBBBBBBBBBBBBBB');
    expect(mergeCaseFields(older, newer).patientPage?.id).toBe('BBBBBBBBBBBBBBBB');
  });

  it('the page charge, the team charge: from whichever side has them (the later confirmation when both)', () => {
    const a = make({ updatedAt: 2, patientPageCharge: { chargedAt: 10 }, teamCharge: { chargedAt: 20 } });
    const b = make({ updatedAt: 1, patientPageCharge: { chargedAt: 30 } });
    const m = mergeCaseFields(a, b);
    expect(m.patientPageCharge).toEqual({ chargedAt: 30 });
    expect(m.teamCharge).toEqual({ chargedAt: 20 });
    expect(mergeCaseFields(b, a).teamCharge).toEqual({ chargedAt: 20 });
    expect(mergeCaseFields(make({ updatedAt: 2 }), make({ updatedAt: 1, patientPageCharge: { legacy: true } })).patientPageCharge).toEqual({ legacy: true });
    expect(mergePatientPageCharge({ legacy: true }, { chargedAt: 5 })).toEqual({ chargedAt: 5 });
    expect(mergePatientPageCharge({ chargedAt: 5 }, { legacy: true })).toEqual({ chargedAt: 5 });
    expect(mergePatientPageCharge(undefined, undefined)).toBeUndefined();
  });

  it('team: the winner\'s with the journal position moved forward; kept when only the loser has it', () => {
    const m = mergeCaseFields(make({ updatedAt: 2, team: TEAM('TEAMAAAAAAAAAAAA', 3, { hash: 'w' }) }), make({ updatedAt: 1, team: TEAM('TEAMAAAAAAAAAAAA', 9, { hash: 'l' }) }));
    expect(m.team).toMatchObject({ hash: 'w', appliedSeq: 9 });
    expect(mergeCaseFields(make({ updatedAt: 2 }), make({ updatedAt: 1, team: TEAM('TEAMBBBBBBBBBBBB', 1) })).team?.id).toBe('TEAMBBBBBBBBBBBB');
    expect(mergeCaseFields(make({ updatedAt: 2, team: TEAM('TEAMCCCCCCCCCCCC', 1) }), make({ updatedAt: 1, team: TEAM('TEAMDDDDDDDDDDDD', 1) })).team?.id).toBe('TEAMCCCCCCCCCCCC');
  });

  it('the paid-export memory (newest cycle), the counting stamp, the sync id, the revival memory and the trash', () => {
    const winner = make({ updatedAt: 2, charge: { cycle: 1, chargedAt: 10, photoHashes: [] }, countedAt: null, syncId: undefined as never, deletedAt: null });
    const loser = make({ updatedAt: 1, charge: { cycle: 2, chargedAt: 5, photoHashes: [] }, countedAt: 7, syncId: 'sid', revivedAt: 99, deletedAt: 500, trashAct: { at: 500, on: true } });
    const m = mergeCaseFields(winner, loser);
    expect(m.charge?.cycle).toBe(2);
    expect(m.countedAt).toBe(7);
    expect(m.syncId).toBe('sid');
    expect(m.revivedAt).toBe(99);
    expect(m.deletedAt).toBe(500);
    expect(m.trashAct).toEqual({ at: 500, on: true });
  });
});

describe('sameCaseContent', () => {
  it('ignores the version and the device bookkeeping, and the order of keys', () => {
    const a = make({ updatedAt: 1, driveFolderId: 'x', driveSyncedAt: 1 });
    const b = { ...a, updatedAt: 99, driveFolderId: 'y', driveSyncedAt: 50 } as CaseRecord;
    expect(sameCaseContent(a, b)).toBe(true);
    expect(sameCaseContent(a, { ...a, doctor: 'Dr X' })).toBe(false);
    const reordered = JSON.parse(JSON.stringify({ ...a, patient: Object.fromEntries(Object.entries(a.patient).reverse()) })) as CaseRecord;
    expect(sameCaseContent(a, reordered)).toBe(true);
  });

  it('merging in a copy that adds nothing changes nothing; merging again changes nothing (it settles)', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A', 'B') } });
    const same = make({ updatedAt: 1500, steps: { '0': chips('B', 'A') } });
    expect(sameCaseContent(mergeCaseFields(winner, same), winner)).toBe(true);
    const loser = make({ updatedAt: 1500, steps: { '0': chips('A', 'C') } });
    const once = mergeCaseFields(winner, loser);
    expect(sameCaseContent(once, winner)).toBe(false);
    expect(sameCaseContent(mergeCaseFields(once, loser), once)).toBe(true);
    expect(sameCaseContent(mergeCaseFields(once, winner), once)).toBe(true);
  });
});

/* ------------------------------ symmetry: the same result whichever side is "the winner" ------------------------------ */

/** A small deterministic random generator, so a failing case can be replayed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function randomCase(r: () => number, updatedAt: number): CaseRecord {
  const pool = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];
  const pick = (n: number) => pool.filter(() => r() < n);
  const steps: CaseRecord['steps'] = { '0': chips(...pick(0.6)), '1': chips(...pick(0.4)) };
  const marks: NonNullable<CaseJourney['marks']> = {};
  const cleared: Record<string, number> = {};
  for (const slot of ['0', '1']) {
    for (const t of texts(steps[slot])) {
      const roll = r();
      const at = 1 + Math.floor(r() * 1000);
      if (roll < 0.35) marks[`p:${slot}|${t}`] = { s: 'done', at };
      else if (roll < 0.55) cleared[`p:${slot}|${t}`] = at;
    }
  }
  const added = r() < 0.5 ? [{ id: `x:${r() < 0.5 ? 'one' : 'two'}`, specialty: 'ortho', title: 'T', steps: chips(...pick(0.3)) }] : undefined;
  const journey: CaseJourney = { v: 1, ...(Object.keys(marks).length ? { marks } : {}), ...(Object.keys(cleared).length ? { cleared } : {}), ...(added ? { added } : {}), ...(r() < 0.5 && texts(steps['0']).includes('s1') ? { photos: { 'p:0|s1': [{ id: `ph${Math.floor(r() * 4)}`, r: 'b' as const }] } } : {}) };
  return make({
    updatedAt,
    steps,
    journey,
    exportedAt: r() < 0.5 ? Math.floor(r() * 1000) + 1 : null,
    findings: pick(0.3).map((text) => ({ text: `f-${text}`, flag: false })),
    patientPage: r() < 0.5 ? PAGE(r() < 0.5 ? 'AAAAAAAAAAAAAAAA' : 'BBBBBBBBBBBBBBBB', r() < 0.5 ? 10 : 20) : undefined,
    teamCharge: r() < 0.5 ? { chargedAt: 5 + Math.floor(r() * 50) } : undefined,
  });
}

const chipSet = (tags: Tag[] | undefined) => [...new Set(texts(tags).map((t) => t.toLowerCase()))].sort();

/** What must be the same on every device whichever copy the merge started from: the sets of steps, the ticks, the photos linked, the export stamp. */
function actions(c: CaseRecord) {
  return {
    steps: Object.fromEntries(Object.entries(c.steps).map(([k, v]) => [k, chipSet(v)]).filter(([, v]) => (v as string[]).length)),
    added: Object.fromEntries((c.journey?.added ?? []).map((a) => [a.id, chipSet(a.steps)])),
    marks: c.journey?.marks ?? {},
    cleared: c.journey?.cleared ?? {},
    photoLinks: Object.keys(c.journey?.photos ?? {}).sort(),
    findings: chipSet(c.findings.map((f) => ({ text: f.text, hl: false }))),
    exportedAt: c.exportedAt,
    patientPage: c.patientPage?.id ?? null,
    teamCharge: c.teamCharge?.chargedAt ?? null,
  };
}

describe('property: merge(a, b) and merge(b, a) agree on the actions', () => {
  it('300 random pairs: same steps (as sets), added stages, ticks and un-ticks, step photo links, findings, export stamp, patient link, team charge', () => {
    const r = rng(20261013);
    for (let i = 0; i < 300; i++) {
      const a = randomCase(r, 2000);
      const b = randomCase(r, 1500);
      const ab = mergeCaseFields(a, b);
      const ba = mergeCaseFields(b, a);
      const x = actions(ab);
      const y = actions(ba);
      // The dated ticks must agree; photo links agree on which steps carry one (the photo chosen for a step is the winner's when both have the step).
      expect(x.marks, `marks, pair ${i}`).toEqual(y.marks);
      expect(x.cleared, `cleared, pair ${i}`).toEqual(y.cleared);
      expect(x.steps, `steps, pair ${i}`).toEqual(y.steps);
      expect(x.added, `added, pair ${i}`).toEqual(y.added);
      expect(x.photoLinks, `steps that carry photos, pair ${i}`).toEqual(y.photoLinks);
      expect(x.findings, `findings, pair ${i}`).toEqual(y.findings);
      expect(x.exportedAt, `exportedAt, pair ${i}`).toEqual(y.exportedAt);
      expect(x.patientPage, `link, pair ${i}`).toEqual(y.patientPage);
      expect(x.teamCharge, `team charge, pair ${i}`).toEqual(y.teamCharge);
      expect(ab.updatedAt).toBe(ba.updatedAt);
    }
  });

  it('a merge never loses a tick or a step either side added (unless an un-tick that is newer says so)', () => {
    const r = rng(7);
    for (let i = 0; i < 300; i++) {
      const a = randomCase(r, 2000);
      const b = randomCase(r, 1500);
      const m = mergeCaseFields(a, b);
      for (const src of [a, b]) {
        for (const slot of Object.keys(src.steps)) for (const t of texts(src.steps[slot])) expect(chipSet(m.steps[slot]), `step ${slot}/${t}`).toContain(t.toLowerCase());
        for (const [k, mark] of Object.entries(src.journey?.marks ?? {})) {
          const other = src === a ? b : a;
          const stillThere = k.split('|')[1] && Object.values(m.steps).some((tags) => chipSet(tags).includes(k.split('|')[1]!));
          if (!stillThere) continue;
          const newestClear = Math.max(src.journey?.cleared?.[k] ?? 0, other.journey?.cleared?.[k] ?? 0);
          const newestMark = Math.max(mark.at ?? 0, other.journey?.marks?.[k]?.at ?? 0);
          if (newestMark > newestClear) expect(m.journey?.marks?.[k], `tick ${k} (pair ${i})`).toBeDefined();
        }
      }
    }
  });
});
