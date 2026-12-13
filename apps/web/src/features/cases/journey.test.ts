// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CaseJourney, CaseRecord } from '@/domain/types';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { CHIP_ALIASES } from '@/lib/chipAlias';
import {
  TITLE_MAX, addStage, carryRename, cycleMark, deriveJourney, fromDateInput, isEmptyJourney, journeyForCopy, journeyForNewSpecialty, lastAddedId, markKey, markSpecialistNotified, moveStage, parseJourney, putMark,
  addStepPhoto, hiddenStages, moveStepMarks, pruneMarks, removeStage, renamedChip, restoreSlots, restoreStage, setAddedSteps, setStepTeeth, setDoneDate, setNextVisit, setNote, setOwner, setSpecialist, setStageTitle, stageSettings, toDateInput, writeJourney,
} from './journey';

const sp = BUILT_IN_SPECIALTIES.ortho!;
const tag = (text: string, hl = false) => ({ text, hl });
const caseWith = (steps: CaseRecord['steps'], journey?: CaseJourney): CaseRecord => ({ specialty: 'ortho', steps, ...(journey ? { journey } : {}) }) as CaseRecord;
const base = caseWith({ '0': [tag('Extractions'), tag('Bond upper')], '1': [tag('Space closure')], '2': [tag('Debond'), tag('Deliver retainers', true)] });
/** A step an OLDER version of the app left as skipped: a tap can no longer make one, so the saved data is built by hand. */
const oldSkipped = (j: CaseJourney | undefined, stageId: string, text: string): CaseJourney => ({ ...(j ?? { v: 1 }), marks: { ...(j?.marks ?? {}), [markKey(stageId, text)]: { s: 'skipped' } } });

describe('deriveJourney: an old case (no journey) is every step planned', () => {
  const v = deriveJourney(base, sp);
  it('has the three phases of the specialty as the first stages, in order', () => {
    expect(v.stages.map((s) => s.id)).toEqual(['p:0', 'p:1', 'p:2']);
    expect(v.stages.map((s) => s.title)).toEqual(['Initial', 'In progress', 'Finishing']);
    expect(v.stages.every((s) => s.kind === 'phase' && s.specialty === 'ortho' && s.owner === null && s.note === '')).toBe(true);
  });
  it('plans every step, keeps the highlight, and starts at the first stage', () => {
    expect(v.stages[0]!.steps).toEqual([
      { key: 'extractions', text: 'Extractions', hl: false, status: 'planned', doneAt: null, photos: [], teeth: [] },
      { key: 'bond upper', text: 'Bond upper', hl: false, status: 'planned', doneAt: null, photos: [], teeth: [] },
    ]);
    expect(v.stages[2]!.steps[1]!.hl).toBe(true);
    expect(v.stages.map((s) => s.state)).toEqual(['current', 'todo', 'todo']);
    expect(v).toMatchObject({ done: 0, total: 3, stepsDone: 0, stepsSkipped: 0, stepsTotal: 5, complete: false, started: false, nextVisit: null });
    expect(v.next).toEqual({ stageId: 'p:0', stageTitle: 'Initial', owner: null, text: 'Extractions' });
  });
  it('a case with no chips at all has empty stages, nothing next, and is not complete', () => {
    const e = deriveJourney(caseWith({}), sp);
    expect(e.stages.map((s) => s.state)).toEqual(['empty', 'empty', 'empty']);
    expect(e).toMatchObject({ next: null, done: 0, total: 0, stepsTotal: 0, complete: false, started: false });
  });
  it('does not change the case it reads', () => {
    const before = JSON.stringify(base);
    deriveJourney(base, sp);
    expect(JSON.stringify(base)).toBe(before);
  });
});

describe('marks, cycling and dates', () => {
  it('a tap goes not done -> done (dated), and the next tap takes the tick off again (no skipped in between)', () => {
    let j: CaseJourney | undefined;
    j = cycleMark(j, 'p:0', 'Extractions', 1000);
    expect(j.marks).toEqual({ 'p:0|extractions': { s: 'done', at: 1000 } });
    j = cycleMark(j, 'p:0', 'Extractions', 2000);
    expect(j.marks).toBeUndefined();
    // The un-tick is remembered (so a second device that still holds the tick does not bring it back when the two copies meet).
    expect(j.cleared).toEqual({ 'p:0|extractions': 2000 });
    j = cycleMark(j, 'p:0', 'Extractions', 3000);
    expect(j.marks).toEqual({ 'p:0|extractions': { s: 'done', at: 3000 } });
    // ...and a new tick makes that memory unnecessary.
    expect(j.cleared).toBeUndefined();
  });
  it('putMark is the one writer of a status: a mark forgets the un-tick, taking it off remembers it at the given time (even for a step with no mark here)', () => {
    let j: CaseJourney | undefined = putMark(undefined, 'p:0|a', null, 500);
    expect(j).toEqual({ v: 1, cleared: { 'p:0|a': 500 } });
    j = putMark(j, 'p:0|a', { s: 'done', at: 900 }, 900);
    expect(j).toEqual({ v: 1, marks: { 'p:0|a': { s: 'done', at: 900 } } });
    j = putMark(j, 'p:0|a', null, 0); // (a time of 0 is stored as 1: zero would mean "no memory")
    expect(j.cleared).toEqual({ 'p:0|a': 1 });
  });
  it('a step an older version left as skipped is still read as skipped (and counted) until it is tapped; one tap makes it not done', () => {
    const old = oldSkipped(undefined, 'p:0', 'Bond upper');
    const v = deriveJourney(caseWith(base.steps, old), sp);
    expect(v.stages[0]!.steps.map((s) => [s.status, s.doneAt])).toEqual([['planned', null], ['skipped', null]]);
    expect(v.stages[0]).toMatchObject({ done: 1, total: 2, skipped: 1 });
    expect(v).toMatchObject({ stepsDone: 1, stepsSkipped: 1, stepsTotal: 5, started: true });
    const tapped = cycleMark(old, 'p:0', 'Bond upper', 9000);
    expect(tapped.marks).toBeUndefined();
    expect(tapped.cleared).toEqual({ 'p:0|bond upper': 9000 });
    const after = deriveJourney(caseWith(base.steps, tapped), sp);
    expect(after.stages[0]!.steps.map((s) => s.status)).toEqual(['planned', 'planned']);
    expect(after).toMatchObject({ stepsDone: 0, stepsSkipped: 0, started: false });
  });
  it('never changes the journey it was given', () => {
    const j: CaseJourney = { v: 1, marks: { 'p:0|extractions': { s: 'done', at: 5 } } };
    const copy = JSON.stringify(j);
    cycleMark(j, 'p:0', 'Extractions');
    setDoneDate(j, 'p:0', 'Extractions', 9);
    setOwner(j, 'p:0', 'Dr Sara');
    expect(JSON.stringify(j)).toBe(copy);
  });
  it('shows the status and the date of a step, and counts a skipped step as settled', () => {
    let j = cycleMark(undefined, 'p:0', 'Extractions', 111);
    j = oldSkipped(j, 'p:0', 'Bond upper'); // left skipped by an older version
    const v = deriveJourney(caseWith(base.steps, j), sp);
    expect(v.stages[0]!.steps.map((s) => [s.status, s.doneAt])).toEqual([['done', 111], ['skipped', null]]);
    expect(v.stages[0]).toMatchObject({ done: 2, total: 2, skipped: 1, state: 'done' });
    expect(v.stages.map((s) => s.state)).toEqual(['done', 'current', 'todo']);
    expect(v).toMatchObject({ done: 1, total: 3, stepsDone: 2, stepsSkipped: 1, stepsTotal: 5, started: true, complete: false });
    expect(v.next).toEqual({ stageId: 'p:1', stageTitle: 'In progress', owner: null, text: 'Space closure' });
  });
  it('the date of a done step can be changed, and only a done step has one', () => {
    let j = cycleMark(undefined, 'p:0', 'Extractions', 100);
    j = setDoneDate(j, 'p:0', 'Extractions', 777);
    expect(j.marks!['p:0|extractions']).toEqual({ s: 'done', at: 777 });
    const planned = setDoneDate(undefined, 'p:0', 'Extractions', 777);
    expect(planned.marks).toBeUndefined();
    const skipped = setDoneDate(oldSkipped(undefined, 'p:0', 'Debond'), 'p:0', 'Debond', 777);
    expect(skipped.marks!['p:0|debond']).toEqual({ s: 'skipped' });
  });
  it('identifies a step by its chip key: case does not matter', () => {
    const j = cycleMark(undefined, 'p:0', '  EXTRACTIONS ', 5);
    expect(deriveJourney(caseWith(base.steps, j), sp).stages[0]!.steps[0]!.status).toBe('done');
    expect(markKey('p:0', 'Extractions')).toBe('p:0|extractions');
  });
  it('the same step text in two stages has two statuses', () => {
    const c = caseWith({ '0': [tag('Review')], '1': [tag('Review')] }, cycleMark(undefined, 'p:1', 'Review', 5));
    expect(deriveJourney(c, sp).stages.map((s) => s.steps[0]?.status)).toEqual(['planned', 'done', undefined]);
  });
  it('reads a renamed chip (the alias table) as the same step', () => {
    const [old, now] = Object.entries(CHIP_ALIASES)[0]!;
    const j = cycleMark(undefined, 'p:0', now, 5);
    const v = deriveJourney(caseWith({ '0': [tag(old)] }, j), sp);
    expect(v.stages[0]!.steps[0]!.status).toBe('done');
  });
});

describe('rename carries the status, a removed chip loses it', () => {
  it('the mark and its date move to the new wording', () => {
    const j = carryRename(cycleMark(undefined, 'p:0', 'Extractions', 42), 'p:0', 'Extractions', 'Extract 14 and 24');
    expect(j.marks).toEqual({ 'p:0|extract 14 and 24': { s: 'done', at: 42 } });
  });
  it('a rename that only changes the case, or of a step with no mark, changes nothing', () => {
    const j = cycleMark(undefined, 'p:0', 'Extractions', 42);
    expect(carryRename(j, 'p:0', 'Extractions', 'EXTRACTIONS')).toEqual(j);
    expect(carryRename(j, 'p:0', 'Debond', 'Debond all')).toEqual(j);
  });
  it('a rename onto a wording that already has a status keeps that status', () => {
    let j = cycleMark(undefined, 'p:0', 'A', 1);
    j = oldSkipped(j, 'p:0', 'B'); // B left skipped by an older version
    expect(carryRename(j, 'p:0', 'A', 'B').marks).toEqual({ 'p:0|b': { s: 'skipped' } });
  });
  it('spots exactly one chip replaced by another as a rename, and nothing else', () => {
    expect(renamedChip(['a', 'b'], ['a', 'c'])).toEqual({ from: 'b', to: 'c' });
    expect(renamedChip(['a', 'b'], ['b', 'a'])).toBeNull(); // reorder
    expect(renamedChip(['a', 'b'], ['a'])).toBeNull(); // removed
    expect(renamedChip(['a'], ['a', 'b'])).toBeNull(); // added
    expect(renamedChip(['a', 'b'], ['A', 'b'])).toBeNull(); // only the case
    expect(renamedChip(['a', 'b'], ['c', 'd'])).toBeNull(); // two at once
  });
  it('pruneMarks drops the status of a chip that was removed, and only that', () => {
    let j = cycleMark(cycleMark(undefined, 'p:0', 'Extractions', 1), 'p:0', 'Bond upper', 2);
    j = setOwner(j, 'p:0', 'Dr Sara');
    const c = caseWith({ '0': [tag('Bond upper')] }, j);
    const pruned = pruneMarks(c, sp)!;
    expect(Object.keys(pruned.marks!)).toEqual(['p:0|bond upper']);
    expect(pruned.stages).toEqual({ 'p:0': { owner: 'Dr Sara' } });
  });
  it('pruneMarks returns undefined when nothing is left, and for a case with no journey', () => {
    const c = caseWith({ '0': [] }, cycleMark(undefined, 'p:0', 'Gone', 1));
    expect(pruneMarks(c, sp)).toBeUndefined();
    expect(pruneMarks(base, sp)).toBeUndefined();
  });
  it('pruneMarks keeps the status of a chip in a phase the template lost, and in an added stage', () => {
    let j = addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'abc' });
    j = setAddedSteps(j, 'x:abc', [tag('Place implant')]);
    j = cycleMark(cycleMark(j, 'x:abc', 'Place implant', 1), 'p:7', 'Old step', 2);
    const c = caseWith({ '7': [tag('Old step')] }, j);
    expect(Object.keys(pruneMarks(c, sp)!.marks!).sort()).toEqual(['p:7|old step', 'x:abc|place implant']);
  });
});

describe('a template that lost a column', () => {
  const lost = caseWith({ '0': [tag('A')], '5': [tag('Kept chip')], '9': [] });
  it('still shows the chips of a slot the template no longer has, after the known phases', () => {
    const v = deriveJourney(lost, sp, { untitled: (n) => `Stage ${n}` });
    expect(v.stages.map((s) => s.id)).toEqual(['p:0', 'p:1', 'p:2', 'p:5']);
    expect(v.stages[3]).toMatchObject({ title: 'Stage 4', kind: 'phase', state: 'todo' });
    expect(v.stages[3]!.steps[0]!.text).toBe('Kept chip');
  });
  it('a lost phase with no chips is not shown', () => {
    expect(deriveJourney(lost, sp).stages.some((s) => s.id === 'p:9')).toBe(false);
  });
  it('uses the slot of a template column, not its position', () => {
    const custom = { steps: [{ label: 'Second', presets: [], slot: 7 }, { label: 'First', presets: [], slot: 3 }] };
    const v = deriveJourney(caseWith({ '7': [tag('x')], '3': [tag('y')] }), custom);
    expect(v.stages.map((s) => [s.id, s.title])).toEqual([['p:7', 'Second'], ['p:3', 'First']]);
  });
});

describe('added stages', () => {
  const implant = BUILT_IN_SPECIALTIES.implant!;
  it('starts empty, with the specialty name as title, an x: id that cannot be a slot, and the journey it was given untouched', () => {
    const j = addStage(undefined, implant);
    const added = j.added![0]!;
    expect(added).toMatchObject({ specialty: 'implant', title: implant.name, steps: [] });
    expect(added.id).toMatch(/^x:[a-z0-9]{12}$/);
    expect(lastAddedId(j)).toBe(added.id);
    expect(addStage(undefined, implant).added![0]!.id).not.toBe(added.id);
    expect(addStage(j, implant).added).toHaveLength(2);
    expect(j.added).toHaveLength(1);
  });
  it('can take a title in the language of the dentist', () => {
    expect(addStage(undefined, implant, { title: 'زراعة الأسنان' }).added![0]!.title).toBe('زراعة الأسنان');
  });
  it('appears after the phases, has its own steps and counts as started', () => {
    let j = addStage(undefined, implant, { newId: () => 'q1' });
    j = setAddedSteps(j, 'x:q1', [tag('Place implant'), tag('Healing', true)]);
    const v = deriveJourney(caseWith(base.steps, j), sp);
    expect(v.stages.map((s) => s.id)).toEqual(['p:0', 'p:1', 'p:2', 'x:q1']);
    expect(v.stages[3]).toMatchObject({ kind: 'added', specialty: 'implant', state: 'todo', total: 2 });
    expect(v).toMatchObject({ total: 4, stepsTotal: 7, started: true });
  });
  it('an added stage with no steps yet is "empty" and not counted in the totals', () => {
    const v = deriveJourney(caseWith(base.steps, addStage(undefined, implant)), sp);
    expect(v.stages[3]!.state).toBe('empty');
    expect(v.total).toBe(3);
    expect(v.started).toBe(true);
  });
  it('a case whose phases are all empty can still run on the added stage', () => {
    let j = addStage(undefined, implant, { newId: () => 'z' });
    j = setAddedSteps(j, 'x:z', [tag('Place implant')]);
    const v = deriveJourney(caseWith({}, j), sp);
    expect(v.stages.map((s) => s.state)).toEqual(['empty', 'empty', 'empty', 'current']);
    expect(v.next).toMatchObject({ stageId: 'x:z', text: 'Place implant' });
  });
  it('can be removed with its status, settings and place in the order', () => {
    let j = addStage(undefined, implant, { newId: () => 'k' });
    j = setAddedSteps(j, 'x:k', [tag('Place implant')]);
    j = setOwner(setNote(cycleMark(j, 'x:k', 'Place implant', 1), 'x:k', 'n'), 'x:k', 'Dr Omar');
    j = moveStage(j, ['p:0', 'p:1', 'p:2', 'x:k'], 'x:k', -1);
    const removed = removeStage(j, 'x:k');
    expect(removed.added).toBeUndefined();
    expect(removed.marks).toBeUndefined();
    expect(removed.stages).toBeUndefined();
    expect(removed.order).toEqual(['p:0', 'p:1', 'p:2']);
    expect(removed.hidden).toBeUndefined(); // an added stage is deleted outright, never "hidden"
  });
  it('something that is not a stage of the case changes nothing', () => {
    const j = setOwner(undefined, 'p:0', 'Dr Sara');
    expect(removeStage(j, 'x:nope')).toEqual(j);
    expect(removeStage(j, 'p:')).toEqual(j);
  });
});

describe('order and moving', () => {
  const ids = ['p:0', 'p:1', 'p:2'];
  it('moves a stage up or down and writes the whole order', () => {
    const j = moveStage(undefined, ids, 'p:2', -1);
    expect(j.order).toEqual(['p:0', 'p:2', 'p:1']);
    expect(deriveJourney(caseWith(base.steps, j), sp).stages.map((s) => s.id)).toEqual(['p:0', 'p:2', 'p:1']);
    expect(moveStage(j, ['p:0', 'p:2', 'p:1'], 'p:0', 1).order).toEqual(['p:2', 'p:0', 'p:1']);
  });
  it('does nothing at the ends or for an unknown stage', () => {
    expect(moveStage(undefined, ids, 'p:0', -1).order).toBeUndefined();
    expect(moveStage(undefined, ids, 'p:2', 1).order).toBeUndefined();
    expect(moveStage(undefined, ids, 'p:9', 1).order).toBeUndefined();
  });
  it('a stage missing from the order is appended in its natural order, and a stale id is ignored', () => {
    const j: CaseJourney = { v: 1, order: ['p:2', 'gone', 'p:0'] };
    expect(deriveJourney(caseWith(base.steps, j), sp).stages.map((s) => s.id)).toEqual(['p:2', 'p:0', 'p:1']);
  });
  it('the current stage and the next step follow the displayed order', () => {
    const v = deriveJourney(caseWith(base.steps, { v: 1, order: ['p:2', 'p:0', 'p:1'] }), sp);
    expect(v.stages.map((s) => s.state)).toEqual(['current', 'todo', 'todo']);
    expect(v.next).toMatchObject({ stageId: 'p:2', text: 'Debond' });
  });
});

describe('states, next and complete', () => {
  const done = (j: CaseJourney | undefined, stage: string, text: string) => cycleMark(j, stage, text, 1);
  it('an empty stage in the middle is skipped over: the next stage with steps is current', () => {
    const c = caseWith({ '0': [tag('A')], '2': [tag('C')] });
    expect(deriveJourney(c, sp).stages.map((s) => s.state)).toEqual(['current', 'empty', 'todo']);
    expect(deriveJourney(caseWith(c.steps, done(undefined, 'p:0', 'A')), sp).stages.map((s) => s.state)).toEqual(['done', 'empty', 'current']);
  });
  it('is complete only when every step is settled, and then has nothing next', () => {
    let j: CaseJourney | undefined;
    for (const [stage, texts] of [['p:0', ['Extractions', 'Bond upper']], ['p:1', ['Space closure']], ['p:2', ['Debond']]] as const) for (const t of texts) j = done(j, stage, t);
    const almost = deriveJourney(caseWith(base.steps, j), sp);
    expect(almost.complete).toBe(false);
    expect(almost.next).toMatchObject({ text: 'Deliver retainers' });
    const all = deriveJourney(caseWith(base.steps, done(j, 'p:2', 'Deliver retainers')), sp);
    expect(all).toMatchObject({ complete: true, next: null, done: 3, total: 3, stepsDone: 5 });
    expect(all.stages.map((s) => s.state)).toEqual(['done', 'done', 'done']);
  });
  it('adding a chip to a finished journey makes it unfinished again', () => {
    let j: CaseJourney | undefined;
    for (const t of ['Extractions', 'Bond upper']) j = done(j, 'p:0', t);
    const c = caseWith({ '0': [tag('Extractions'), tag('Bond upper')] }, j);
    expect(deriveJourney(c, sp).complete).toBe(true);
    const more = caseWith({ '0': [tag('Extractions'), tag('Bond upper'), tag('New')] }, j);
    expect(deriveJourney(more, sp)).toMatchObject({ complete: false, next: { text: 'New' } });
  });
  it('takes the owner of the current stage as the owner of the next step', () => {
    const j = setOwner(undefined, 'p:0', '  Dr Sara ');
    const v = deriveJourney(caseWith(base.steps, j), sp);
    expect(v.stages[0]!.owner).toBe('Dr Sara');
    expect(v.next!.owner).toBe('Dr Sara');
  });
});

describe('owner, note and next visit', () => {
  it('keeps the owner as typed (a trailing space is kept while typing), at most 60 characters, and clearing it removes it', () => {
    expect(stageSettings(setOwner(undefined, 'p:0', 'Dr '), 'p:0').owner).toBe('Dr ');
    expect(setOwner(undefined, 'p:0', 'x'.repeat(100)).stages!['p:0']!.owner).toHaveLength(60);
    expect(isEmptyJourney(setOwner(setOwner(undefined, 'p:0', 'Dr'), 'p:0', ''))).toBe(true);
    expect(isEmptyJourney(setOwner(undefined, 'p:0', '   '))).toBe(true);
  });
  it('keeps a one-line note of at most 140 characters', () => {
    expect(setNote(undefined, 'p:1', 'a\nb').stages!['p:1']!.note).toBe('a b');
    expect(setNote(undefined, 'p:1', 'x'.repeat(200)).stages!['p:1']!.note).toHaveLength(140);
    const v = deriveJourney(caseWith(base.steps, setNote(undefined, 'p:1', ' after 6 weeks ')), sp);
    expect(v.stages[1]!.note).toBe('after 6 weeks');
  });
  it('owner and note live side by side', () => {
    const j = setNote(setOwner(undefined, 'p:0', 'Dr A'), 'p:0', 'n');
    expect(j.stages).toEqual({ 'p:0': { owner: 'Dr A', note: 'n' } });
    expect(setOwner(j, 'p:0', '').stages).toEqual({ 'p:0': { note: 'n' } });
  });
  it('takes a next visit as YYYY-MM-DD only, and null clears it', () => {
    const j = setNextVisit(undefined, '2026-11-02');
    expect(deriveJourney(caseWith(base.steps, j), sp).nextVisit).toBe('2026-11-02');
    expect(setNextVisit(j, 'tomorrow').nextVisit).toBeUndefined();
    expect(setNextVisit(j, null).nextVisit).toBeUndefined();
    expect(setNextVisit(j, '').nextVisit).toBeUndefined();
  });
});

describe('an untouched case keeps no journey', () => {
  it('is empty for undefined, a bare v1 and a journey whose parts are all empty', () => {
    expect(isEmptyJourney(undefined)).toBe(true);
    expect(isEmptyJourney({ v: 1 })).toBe(true);
    expect(isEmptyJourney({ v: 1, order: [], marks: {}, stages: {}, added: [] })).toBe(true);
    expect(isEmptyJourney({ v: 1, nextVisit: '2026-01-01' })).toBe(false);
  });
  it('writeJourney sets the field, and removes it again when the journey becomes empty', () => {
    const d = {} as Pick<CaseRecord, 'journey'>;
    writeJourney(d, setNextVisit(undefined, '2026-01-01'));
    expect(d.journey).toBeDefined();
    writeJourney(d, setNextVisit(d.journey, null)); // cleared again: nothing left
    expect('journey' in d).toBe(false);
  });
  it('a tick taken off again leaves only the memory of the un-tick, which is kept (it is not "nothing")', () => {
    const d = {} as Pick<CaseRecord, 'journey'>;
    writeJourney(d, cycleMark(undefined, 'p:0', 'A', 1));
    writeJourney(d, cycleMark(d.journey, 'p:0', 'A', 2));
    expect(d.journey).toEqual({ v: 1, cleared: { 'p:0|a': 2 } });
    expect(isEmptyJourney(d.journey)).toBe(false);
  });
  it('the memory of an un-tick is read tolerantly (only positive times), cut to the newest 200, and dropped with its step by pruneMarks', () => {
    expect(parseJourney({ v: 1, cleared: { 'p:0|a': 5, 'p:0|b': 'x', 'p:0|c': -1, 'p:0|d': 0 } })).toEqual({ v: 1, cleared: { 'p:0|a': 5 } });
    expect(parseJourney({ v: 1, cleared: 'nope' })).toEqual({ v: 1 });
    const many = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`p:0|k${i}`, i + 1]));
    const kept = parseJourney({ v: 1, cleared: many })!.cleared!;
    expect(Object.keys(kept)).toHaveLength(200);
    expect(kept['p:0|k249']).toBe(250);
    expect(kept['p:0|k0']).toBeUndefined();
    const pruned = pruneMarks(caseWith(base.steps, { v: 1, cleared: { 'p:0|extractions': 4, 'p:0|gone': 5 } }), sp);
    expect(pruned?.cleared).toEqual({ 'p:0|extractions': 4 });
  });
});

describe('reading a damaged journey', () => {
  it('ignores anything that is not a v1 journey object', () => {
    for (const bad of [null, 'x', 5, [], { v: 2 }, {}, { v: '1' }]) {
      expect(parseJourney(bad)).toBeUndefined();
      expect(deriveJourney(caseWith(base.steps, bad as never), sp).started).toBe(false);
    }
  });
  it('keeps the usable parts and drops the rest', () => {
    const raw = {
      v: 1,
      order: ['p:1', 3, 'p:1', ''],
      stages: { 'p:0': { owner: 'Dr A', note: 5 }, 'p:1': 'nope', 'p:2': { owner: '   ' } },
      marks: { 'p:0|a': { s: 'done', at: 'soon' }, 'p:0|b': { s: 'maybe' }, 'p:0|c': { s: 'skipped' } },
      added: [{ id: 'x:1', specialty: 'implant', title: 'Implant', steps: [{ text: 'A', hl: 1 }, { text: '' }, 'x'] }, { id: 'p:1', specialty: 'x' }, { id: 'x:1', specialty: 'dup' }, null],
      nextVisit: '31/12/2026',
    };
    expect(parseJourney(raw)).toEqual({
      v: 1,
      order: ['p:1'],
      stages: { 'p:0': { owner: 'Dr A' } },
      marks: { 'p:0|a': { s: 'done' }, 'p:0|c': { s: 'skipped' } },
      added: [{ id: 'x:1', specialty: 'implant', title: 'Implant', steps: [{ text: 'A', hl: false }] }],
    });
  });
  it('a damaged journey cannot make deriveJourney throw', () => {
    const c = caseWith(base.steps, { v: 1, marks: 7, added: 'x', stages: [] } as never);
    expect(() => deriveJourney(c, sp)).not.toThrow();
    expect(deriveJourney({ ...c, steps: { '0': 'oops' } } as never, sp).stages[0]!.total).toBe(0);
  });
});

describe('the other doors', () => {
  const implant = BUILT_IN_SPECIALTIES.implant!;
  const rich = (() => {
    let j = addStage(undefined, implant, { newId: () => 'a1' });
    j = setAddedSteps(j, 'x:a1', [tag('Place implant')]);
    j = cycleMark(cycleMark(j, 'x:a1', 'Place implant', 5), 'p:0', 'Extractions', 6);
    j = setNextVisit(setNote(setOwner(setOwner(j, 'p:0', 'Dr Sara'), 'x:a1', 'Dr Omar'), 'p:0', 'note'), '2026-12-01');
    return moveStage(j, ['p:0', 'p:1', 'p:2', 'x:a1'], 'x:a1', -1);
  })();

  it('change specialty drops the phase status and settings, and keeps the added stages with theirs, and the next visit', () => {
    const j = journeyForNewSpecialty(rich)!;
    expect(j.marks).toEqual({ 'x:a1|place implant': { s: 'done', at: 5 } });
    expect(j.stages).toEqual({ 'x:a1': { owner: 'Dr Omar' } });
    expect(j.order).toBeUndefined();
    expect(j.added).toHaveLength(1);
    expect(j.nextVisit).toBe('2026-12-01');
  });
  it('change specialty of a case with only phase marks leaves no journey', () => {
    expect(journeyForNewSpecialty(cycleMark(undefined, 'p:0', 'A', 1))).toBeUndefined();
    expect(journeyForNewSpecialty(undefined)).toBeUndefined();
  });
  it('a copy keeps the plan (added stages, order, owners, notes) but no status, no dates and no next visit', () => {
    const j = journeyForCopy(rich)!;
    expect(j.marks).toBeUndefined();
    expect(j.nextVisit).toBeUndefined();
    expect(j.added![0]!.steps).toEqual([{ text: 'Place implant', hl: false }]);
    expect(j.stages).toEqual(rich.stages);
    expect(j.order).toEqual(rich.order);
    expect(journeyForCopy(cycleMark(setNextVisit(undefined, '2026-12-01'), 'p:0', 'A', 1))).toBeUndefined();
    expect(journeyForCopy(undefined)).toBeUndefined();
  });
});

describe('dates for the date input', () => {
  it('round-trips a day in the device calendar, and refuses what is not a date', () => {
    const ms = fromDateInput('2026-03-09')!;
    expect(toDateInput(ms)).toBe('2026-03-09');
    expect(new Date(ms).getHours()).toBe(12);
    expect(fromDateInput('2026-02-31')).toBeNull();
    expect(fromDateInput('09/03/2026')).toBeNull();
    expect(fromDateInput('')).toBeNull();
  });
});

describe('the specialist of a stage (a colleague picked from CaseCapture)', () => {
  const sara = { userId: 'u-sara', name: 'Dr Sara Hassan', specialty: 'endo' };

  it('setSpecialist prints the colleague\'s name as the owner and remembers who they are', () => {
    const j = setSpecialist(undefined, 'p:0', sara);
    expect(j.stages).toEqual({ 'p:0': { owner: 'Dr Sara Hassan', specialist: sara } });
    expect(stageSettings(j, 'p:0')).toEqual({ owner: 'Dr Sara Hassan', note: '', specialist: sara });
    // what every export and the patient page read: the printed name
    expect(deriveJourney(caseWith(base.steps, j), sp).stages[0]!.owner).toBe('Dr Sara Hassan');
  });

  it('a specialty is optional, and an empty id or name is refused (nothing changes)', () => {
    expect(setSpecialist(undefined, 'p:0', { userId: 'u1', name: 'Dr Omar' }).stages).toEqual({ 'p:0': { owner: 'Dr Omar', specialist: { userId: 'u1', name: 'Dr Omar' } } });
    expect(isEmptyJourney(setSpecialist(undefined, 'p:0', { userId: '', name: 'Dr Omar' }))).toBe(true);
    expect(isEmptyJourney(setSpecialist(undefined, 'p:0', { userId: 'u1', name: '   ' }))).toBe(true);
  });

  it('the printed name is cut to 60 characters like a typed one', () => {
    const j = setSpecialist(undefined, 'p:0', { userId: 'u1', name: 'x'.repeat(90) });
    expect(j.stages!['p:0']!.owner).toHaveLength(60);
    expect(j.stages!['p:0']!.specialist!.name).toHaveLength(60);
  });

  it('typing free text ends the pick: only the typed name stays', () => {
    const picked = setNote(setSpecialist(undefined, 'p:0', sara), 'p:0', 'n');
    const typed = setOwner(picked, 'p:0', 'Dr Sara Hassa');
    expect(typed.stages).toEqual({ 'p:0': { owner: 'Dr Sara Hassa', note: 'n' } });
    expect(stageSettings(typed, 'p:0').specialist).toBeNull();
  });

  it('clearing (null) removes the pick AND the printed name, keeps the note, and an unused stage leaves nothing behind', () => {
    const picked = setNote(setSpecialist(undefined, 'p:0', sara), 'p:0', 'n');
    expect(setSpecialist(picked, 'p:0', null).stages).toEqual({ 'p:0': { note: 'n' } });
    expect(isEmptyJourney(setSpecialist(setSpecialist(undefined, 'p:0', sara), 'p:0', null))).toBe(true);
  });

  it('a note typed afterwards keeps the pick; another stage is untouched', () => {
    const j = setNote(setSpecialist(setOwner(undefined, 'p:1', 'Dr Omar'), 'p:0', sara), 'p:0', 'later');
    expect(j.stages).toEqual({ 'p:0': { owner: 'Dr Sara Hassan', specialist: sara, note: 'later' }, 'p:1': { owner: 'Dr Omar' } });
  });

  it('parseJourney reads it, tolerantly: a good pick is kept, a damaged one is dropped but the printed name stays', () => {
    const good = parseJourney({ v: 1, stages: { 'p:0': { owner: 'Dr Sara Hassan', specialist: { ...sara, phone: '+2010', email: 'a@b.co' } } } })!;
    // only the three known fields are read: nothing else is carried
    expect(good.stages).toEqual({ 'p:0': { owner: 'Dr Sara Hassan', specialist: sara } });
    for (const bad of [null, 'x', 5, [], {}, { userId: 5, name: 'A' }, { userId: 'u', name: '' }, { userId: '', name: 'A' }, { userId: 'x'.repeat(65), name: 'A' }]) {
      expect(parseJourney({ v: 1, stages: { 'p:0': { owner: 'Dr Sara', specialist: bad } } })!.stages).toEqual({ 'p:0': { owner: 'Dr Sara' } });
    }
    // a specialty that is not text, or far too long, is dropped from the pick
    expect(parseJourney({ v: 1, stages: { 'p:0': { owner: 'A', specialist: { userId: 'u', name: 'A', specialty: 5 } } } })!.stages!['p:0']!.specialist).toEqual({ userId: 'u', name: 'A' });
    expect(parseJourney({ v: 1, stages: { 'p:0': { owner: 'A', specialist: { userId: 'u', name: 'A', specialty: 'x'.repeat(61) } } } })!.stages!['p:0']!.specialist).toEqual({ userId: 'u', name: 'A' });
  });

  it('a hand-edited file that lost the printed name gets it back from the pick; one with no pick and no text is dropped', () => {
    expect(parseJourney({ v: 1, stages: { 'p:0': { specialist: sara } } })!.stages).toEqual({ 'p:0': { owner: 'Dr Sara Hassan', specialist: sara } });
    expect(parseJourney({ v: 1, stages: { 'p:0': { owner: '  ', specialist: 'x' } } })!.stages).toBeUndefined();
  });

  it('a case from before this field (owner only) reads exactly as it did', () => {
    const j = parseJourney({ v: 1, stages: { 'p:0': { owner: 'Dr Sara', note: 'n' } } })!;
    expect(j.stages).toEqual({ 'p:0': { owner: 'Dr Sara', note: 'n' } });
    expect(stageSettings(j, 'p:0').specialist).toBeNull();
  });

  it('a copy and a change of specialty treat it like the owner: it stays with the stage', () => {
    const j = setSpecialist(addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'a1' }), 'x:a1', sara);
    expect(journeyForCopy(j)!.stages).toEqual({ 'x:a1': { owner: 'Dr Sara Hassan', specialist: sara } });
    expect(journeyForNewSpecialty(j)!.stages).toEqual({ 'x:a1': { owner: 'Dr Sara Hassan', specialist: sara } });
    // a phase stage's pick goes with the phase when the specialty changes, like its owner
    const phase = setSpecialist(addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'a1' }), 'p:0', sara);
    expect(journeyForNewSpecialty(phase)!.stages).toBeUndefined();
    expect(journeyForCopy(phase)!.stages).toEqual({ 'p:0': { owner: 'Dr Sara Hassan', specialist: sara } });
  });

  it('markSpecialistNotified remembers WHEN the colleague was told, only for the colleague who is the stage\'s specialist', () => {
    const picked = setSpecialist(undefined, 'p:0', sara);
    const j = markSpecialistNotified(picked, 'p:0', 'u-sara', 1_700_000_000_000.9);
    expect(j.stages).toEqual({ 'p:0': { owner: 'Dr Sara Hassan', specialist: { ...sara, notifiedAt: 1_700_000_000_000 } } });
    expect(stageSettings(j, 'p:0').specialist).toEqual({ ...sara, notifiedAt: 1_700_000_000_000 });
    // somebody else, a stage with nobody picked, a typed name, or a bad time: nothing changes
    expect(markSpecialistNotified(picked, 'p:0', 'u-omar', 5).stages).toEqual(picked.stages);
    expect(markSpecialistNotified(picked, 'p:1', 'u-sara', 5).stages).toEqual(picked.stages);
    expect(markSpecialistNotified(setOwner(undefined, 'p:0', 'Dr Karim'), 'p:0', 'u-sara', 5).stages).toEqual({ 'p:0': { owner: 'Dr Karim' } });
    expect(markSpecialistNotified(picked, 'p:0', 'u-sara', 0).stages).toEqual(picked.stages);
    expect(markSpecialistNotified(picked, 'p:0', 'u-sara', Number.NaN).stages).toEqual(picked.stages);
  });

  it('"notified" belongs to one colleague: picking the same one again keeps it, picking anybody else, clearing or typing drops it; what a caller passes is not trusted', () => {
    const omar = { userId: 'u-omar', name: 'Dr Omar Saad' };
    const notified = markSpecialistNotified(setSpecialist(undefined, 'p:0', sara), 'p:0', 'u-sara', 1000);
    expect(setSpecialist(notified, 'p:0', sara).stages!['p:0']!.specialist!.notifiedAt).toBe(1000);
    expect(setSpecialist(notified, 'p:0', { ...sara, specialty: 'ortho' }).stages!['p:0']!.specialist).toEqual({ ...sara, specialty: 'ortho', notifiedAt: 1000 });
    expect(setSpecialist(notified, 'p:0', omar).stages!['p:0']!.specialist).toEqual(omar);
    expect(setSpecialist(notified, 'p:0', { ...omar, notifiedAt: 5000 }).stages!['p:0']!.specialist).toEqual(omar);
    expect(setSpecialist(setSpecialist(notified, 'p:0', omar), 'p:0', sara).stages!['p:0']!.specialist).toEqual(sara);
    expect(setSpecialist(notified, 'p:0', null).stages).toBeUndefined();
    expect(setSpecialist(setSpecialist(notified, 'p:0', null), 'p:0', sara).stages!['p:0']!.specialist).toEqual(sara);
    expect(setOwner(notified, 'p:0', 'Dr Karim').stages).toEqual({ 'p:0': { owner: 'Dr Karim' } });
    // a different stage's notice is not touched
    const two = markSpecialistNotified(setSpecialist(notified, 'p:1', sara), 'p:1', 'u-sara', 2000);
    expect(setSpecialist(two, 'p:1', omar).stages!['p:0']!.specialist!.notifiedAt).toBe(1000);
  });

  it('notifiedAt is read tolerantly: a positive number is kept (whole milliseconds), anything else is dropped without losing the specialist', () => {
    const read = (notifiedAt: unknown) => parseJourney({ v: 1, stages: { 'p:0': { owner: 'Dr Sara Hassan', specialist: { ...sara, notifiedAt } } } })!.stages!['p:0']!.specialist;
    expect(read(1_700_000_000_000)).toEqual({ ...sara, notifiedAt: 1_700_000_000_000 });
    expect(read(1_700_000_000_000.7)).toEqual({ ...sara, notifiedAt: 1_700_000_000_000 });
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, '1700000000000', null, true, {}, []]) expect(read(bad)).toEqual(sara);
    // survives a round trip through the case file
    const j = markSpecialistNotified(setSpecialist(undefined, 'p:0', sara), 'p:0', 'u-sara', 1234);
    expect(parseJourney(JSON.parse(JSON.stringify(j)))).toEqual(j);
  });

  it('a copy of the case is a new case: the colleague stays on the stage but has not been told about it; a change of specialty keeps what was sent', () => {
    const j = markSpecialistNotified(setSpecialist(addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'a1' }), 'x:a1', sara), 'x:a1', 'u-sara', 777);
    expect(journeyForCopy(j)!.stages).toEqual({ 'x:a1': { owner: 'Dr Sara Hassan', specialist: sara } });
    expect(journeyForNewSpecialty(j)!.stages).toEqual({ 'x:a1': { owner: 'Dr Sara Hassan', specialist: { ...sara, notifiedAt: 777 } } });
    // the original is untouched by making the copy
    expect(j.stages!['x:a1']!.specialist!.notifiedAt).toBe(777);
  });

  it('removing an added stage takes its specialist with it', () => {
    const j = removeStage(setSpecialist(addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'a1' }), 'x:a1', sara), 'x:a1');
    expect(j.stages).toBeUndefined();
  });
});

describe('own stages: a stage the dentist writes themself', () => {
  const general = { id: 'general', name: 'General dentistry' };
  it('with "No suggestions" is marked so, and keeps the typed title, an x: id and no steps', () => {
    const j = addStage(undefined, general, { title: 'Bone graft review', suggest: false, newId: () => 'o1' });
    expect(j.added).toEqual([{ id: 'x:o1', specialty: 'general', title: 'Bone graft review', steps: [], suggest: false }]);
    const v = deriveJourney(caseWith({}, j), sp).stages.find((s) => s.id === 'x:o1')!;
    expect(v).toMatchObject({ kind: 'added', title: 'Bone graft review', specialty: 'general', noSuggest: true });
  });
  it('with a specialty to suggest from keeps that specialty and does not carry the marker', () => {
    const j = addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { title: 'My implant plan', newId: () => 'o2' });
    expect(j.added![0]).toEqual({ id: 'x:o2', specialty: 'implant', title: 'My implant plan', steps: [] });
    expect('suggest' in j.added![0]!).toBe(false);
    expect(deriveJourney(caseWith({}, j), sp).stages.find((s) => s.id === 'x:o2')!.noSuggest).toBeUndefined();
  });
  it('a title is cut to 80 characters', () => {
    expect(addStage(undefined, general, { title: 'x'.repeat(120) }).added![0]!.title).toHaveLength(TITLE_MAX);
  });
  it('the marker is read tolerantly: only the boolean false counts, and it survives a round trip and a copy', () => {
    const raw = { v: 1, added: [{ id: 'x:a', specialty: 'general', title: 'A', steps: [], suggest: false }, { id: 'x:b', specialty: 'general', title: 'B', steps: [], suggest: 'no' }, { id: 'x:c', specialty: 'general', title: 'C', steps: [], suggest: true }] };
    expect(parseJourney(raw)!.added!.map((a) => a.suggest)).toEqual([false, undefined, undefined]);
    expect(parseJourney(parseJourney(raw))!.added![0]!.suggest).toBe(false);
    expect(journeyForCopy(raw as unknown as CaseJourney)!.added![0]!.suggest).toBe(false);
    expect(journeyForNewSpecialty(raw as unknown as CaseJourney)!.added![0]!.suggest).toBe(false);
  });
});

describe('own stage names: renaming a stage in one case', () => {
  const implant = BUILT_IN_SPECIALTIES.implant!;
  const added = addStage(undefined, implant, { newId: () => 'r1' });

  it('a case with no name set reads exactly as before', () => {
    const v = deriveJourney(base, sp);
    expect(v.stages.map((s) => s.title)).toEqual(['Initial', 'In progress', 'Finishing']);
    expect(v.stages.some((s) => s.renamed)).toBe(false);
  });

  it('a phase takes the new name, and the "Next:" line follows it', () => {
    const j = setStageTitle(undefined, 'p:0', 'Preparation');
    expect(j.stages).toEqual({ 'p:0': { title: 'Preparation' } });
    const v = deriveJourney(caseWith(base.steps, j), sp);
    expect(v.stages.map((s) => s.title)).toEqual(['Preparation', 'In progress', 'Finishing']);
    expect(v.stages[0]!.renamed).toBe(true);
    expect(v.stages[1]!.renamed).toBeUndefined();
    expect(v.next!.stageTitle).toBe('Preparation');
  });

  it('an added stage takes the new name too, and keeps its own title underneath', () => {
    const j = setStageTitle(added, 'x:r1', 'Surgery day');
    expect(j.added![0]!.title).toBe(implant.name);
    const s = deriveJourney(caseWith(base.steps, j), sp).stages.find((x) => x.id === 'x:r1')!;
    expect(s.title).toBe('Surgery day');
    expect(s.renamed).toBe(true);
    // clearing it brings the title the stage was added with back
    const back = deriveJourney(caseWith(base.steps, setStageTitle(j, 'x:r1', '')), sp).stages.find((x) => x.id === 'x:r1')!;
    expect(back).toMatchObject({ title: implant.name });
    expect(back.renamed).toBeUndefined();
  });

  it('is typed as one trimmed line of at most 80 characters; an empty or blank name clears it', () => {
    expect(setStageTitle(undefined, 'p:0', '  Pre   op \n phase  ').stages!['p:0']!.title).toBe('Pre op phase');
    expect(setStageTitle(undefined, 'p:0', 'y'.repeat(200)).stages!['p:0']!.title).toHaveLength(TITLE_MAX);
    expect(setStageTitle(undefined, 'p:0', '   ')).toEqual({ v: 1 });
    const cleared = setStageTitle(setStageTitle(undefined, 'p:0', 'Prep'), 'p:0', '');
    expect(cleared.stages).toBeUndefined();
    expect(isEmptyJourney(cleared)).toBe(true);
  });

  it('lives beside the owner and the note, and typing those does not lose it (and the other way round)', () => {
    let j = setStageTitle(undefined, 'p:1', 'Active phase');
    j = setNote(setOwner(j, 'p:1', 'Dr Ali'), 'p:1', 'wait 6 weeks');
    expect(j.stages!['p:1']).toEqual({ owner: 'Dr Ali', note: 'wait 6 weeks', title: 'Active phase' });
    j = setOwner(j, 'p:1', '');
    expect(j.stages!['p:1']).toEqual({ note: 'wait 6 weeks', title: 'Active phase' });
    expect(setStageTitle(j, 'p:1', '').stages!['p:1']).toEqual({ note: 'wait 6 weeks' });
  });

  it('never changes the journey it was given, and a name alone is a journey the case keeps', () => {
    const before = JSON.stringify(added);
    setStageTitle(added, 'x:r1', 'Other');
    expect(JSON.stringify(added)).toBe(before);
    expect(isEmptyJourney(setStageTitle(undefined, 'p:0', 'Prep'))).toBe(false);
    const d: Pick<CaseRecord, 'journey'> = {};
    writeJourney(d, setStageTitle(undefined, 'p:0', 'Prep'));
    expect(d.journey).toEqual({ v: 1, stages: { 'p:0': { title: 'Prep' } } });
  });

  it('is read tolerantly: a wrong type, a blank or a very long name', () => {
    const raw = { v: 1, stages: { 'p:0': { title: 42, note: 'n' }, 'p:1': { title: '   ' }, 'p:2': { title: ` ${'z'.repeat(100)} ` }, 'p:3': { title: ' Fine\n name ' }, 'p:4': { title: null } } };
    expect(parseJourney(raw)!.stages).toEqual({ 'p:0': { note: 'n' }, 'p:2': { title: 'z'.repeat(TITLE_MAX) }, 'p:3': { title: 'Fine name' } });
  });

  it('a name for a stage that does not exist is ignored when the journey is shown', () => {
    const damaged = { v: 1, stages: { 'p:9': { title: 'Ghost' } } } as unknown as CaseJourney;
    expect(deriveJourney(caseWith(base.steps, damaged), sp).stages.map((s) => s.title)).toEqual(['Initial', 'In progress', 'Finishing']);
  });

  it('a copy ("Duplicate" and "Use as template") keeps the names', () => {
    const j = setStageTitle(setStageTitle(added, 'p:0', 'Preparation'), 'x:r1', 'Surgery day');
    expect(journeyForCopy(j)!.stages).toEqual({ 'p:0': { title: 'Preparation' }, 'x:r1': { title: 'Surgery day' } });
  });

  it('a change of specialty drops the names of the phases (they are gone) and keeps the names of the added stages', () => {
    const j = setStageTitle(setStageTitle(added, 'p:0', 'Preparation'), 'x:r1', 'Surgery day');
    expect(journeyForNewSpecialty(j)!.stages).toEqual({ 'x:r1': { title: 'Surgery day' } });
    // a case that only renamed a phase has no journey left
    expect(journeyForNewSpecialty(setStageTitle(undefined, 'p:0', 'Preparation'))).toBeUndefined();
  });

  it('removing an added stage takes its name with it', () => {
    const j = removeStage(setStageTitle(setStageTitle(added, 'p:0', 'Preparation'), 'x:r1', 'Surgery day'), 'x:r1');
    expect(j.stages).toEqual({ 'p:0': { title: 'Preparation' } });
    expect(removeStage(setStageTitle(added, 'x:r1', 'Surgery day'), 'x:r1').stages).toBeUndefined();
  });

  it('removing a phase takes its name with it (a stage brought back is called what it always was)', () => {
    const j = setStageTitle(setStageTitle(undefined, 'p:0', 'Preparation'), 'p:1', 'Treatment');
    const gone = removeStage(j, 'p:0');
    expect(gone.stages).toEqual({ 'p:1': { title: 'Treatment' } });
    expect(gone.hidden).toEqual(['p:0']);
    expect(deriveJourney(caseWith(base.steps, restoreStage(gone, 'p:0')), sp).stages[0]!.title).toBe('Initial');
  });

  it('moving uses ids, not names', () => {
    const j = setStageTitle(added, 'x:r1', 'Surgery day');
    const ids = deriveJourney(caseWith(base.steps, j), sp).stages.map((s) => s.id);
    expect(moveStage(j, ids, 'x:r1', -1).order).toEqual(['p:0', 'p:1', 'x:r1', 'p:2']);
  });

  it('an empty phase with a name is still an empty stage', () => {
    const e = deriveJourney(caseWith({}, setStageTitle(undefined, 'p:0', 'Preparation')), sp);
    expect(e.stages[0]).toMatchObject({ title: 'Preparation', state: 'empty' });
  });
});

describe('removing a stage of the specialty from this case', () => {
  const rich = (): CaseJourney => {
    let j = cycleMark(undefined, 'p:1', 'Space closure', 5);
    j = cycleMark(j, 'p:0', 'Extractions', 6);
    j = setOwner(setNote(j, 'p:1', 'wait'), 'p:1', 'Dr Sara');
    j = setStageTitle(j, 'p:1', 'Closing');
    j = addStepPhoto(j, 'p:1', 'Space closure', 'ph1', 'during');
    j = addStepPhoto(j, 'p:0', 'Extractions', 'ph2', 'before');
    j = setStepTeeth(j, 'p:1', 'Space closure', ['11', '21']);
    j = setStepTeeth(j, 'p:0', 'Extractions', ['14']);
    return moveStage(j, ['p:0', 'p:1', 'p:2'], 'p:2', -1);
  };

  it('puts the phase on the hidden list and strips its order, settings, status, photo links and teeth (other stages keep theirs)', () => {
    const j = removeStage(rich(), 'p:1');
    expect(j.hidden).toEqual(['p:1']);
    expect(j.order).toEqual(['p:0', 'p:2']);
    expect(j.stages).toBeUndefined();
    expect(Object.keys(j.marks!)).toEqual(['p:0|extractions']);
    expect(Object.keys(j.photos!)).toEqual(['p:0|extractions']);
    expect(Object.keys(j.teeth!)).toEqual(['p:0|extractions']);
  });
  it('removing the same phase twice changes nothing more, and the input is not touched', () => {
    const before = rich();
    const copy = JSON.stringify(before);
    const once = removeStage(before, 'p:1');
    expect(removeStage(once, 'p:1')).toEqual(once);
    expect(JSON.stringify(before)).toBe(copy);
  });
  it('the stage and its steps are gone from the view, and the totals ignore it', () => {
    const c = caseWith({ ...base.steps, '1': [] }, removeStage(rich(), 'p:1'));
    const v = deriveJourney(c, sp);
    expect(v.stages.map((s) => s.id)).toEqual(['p:0', 'p:2']);
    expect(v).toMatchObject({ total: 2, stepsTotal: 4 });
    expect(JSON.stringify(v)).not.toContain('Space closure');
  });
  it('a hidden phase stays gone even when an older device still wrote chips into its slot', () => {
    const v = deriveJourney(caseWith(base.steps, removeStage(undefined, 'p:1')), sp);
    expect(v.stages.map((s) => s.id)).toEqual(['p:0', 'p:2']);
    expect(JSON.stringify(v)).not.toContain('Space closure');
  });
  it('a lost phase (the template no longer has the slot) that is hidden is skipped too', () => {
    const c = caseWith({ ...base.steps, '9': [tag('Old step')] });
    expect(deriveJourney(c, sp).stages.map((s) => s.id)).toContain('p:9');
    const gone = deriveJourney({ ...c, journey: removeStage(undefined, 'p:9') }, sp);
    expect(gone.stages.map((s) => s.id)).not.toContain('p:9');
  });
  it('a journey holding only the hidden list is not empty, and writeJourney keeps it', () => {
    const j = removeStage(undefined, 'p:1');
    expect(isEmptyJourney(j)).toBe(false);
    const d: Pick<CaseRecord, 'journey'> = {};
    writeJourney(d, j);
    expect(d.journey).toEqual({ v: 1, hidden: ['p:1'] });
  });
  it('pruneMarks drops marks, photo links and teeth that point at a hidden phase (an older device may have written them back)', () => {
    const pruned = pruneMarks(caseWith(base.steps, { ...rich(), hidden: ['p:1'] }), sp)!;
    expect(pruned.hidden).toEqual(['p:1']);
    expect(Object.keys(pruned.marks!)).toEqual(['p:0|extractions']);
    expect(Object.keys(pruned.photos!)).toEqual(['p:0|extractions']);
    expect(Object.keys(pruned.teeth!)).toEqual(['p:0|extractions']);
  });
  it('an added stage that is removed is deleted, not hidden', () => {
    const j = addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'q' });
    expect(removeStage(j, 'x:q').hidden).toBeUndefined();
  });

  describe('restoreStage and hiddenStages', () => {
    it('brings the phase back, and drops the list when it is empty', () => {
      const j = removeStage(removeStage(undefined, 'p:0'), 'p:2');
      const one = restoreStage(j, 'p:0');
      expect(one.hidden).toEqual(['p:2']);
      expect(restoreStage(one, 'p:2').hidden).toBeUndefined();
      expect(isEmptyJourney(restoreStage(one, 'p:2'))).toBe(true);
      expect(restoreStage(j, 'p:1')).toEqual(j); // not hidden: nothing changes
    });
    it('the phase comes back empty with its standard name: its status and settings went with it', () => {
      const back = restoreStage(removeStage(rich(), 'p:1'), 'p:1');
      const v = deriveJourney(caseWith({ ...base.steps, '1': [] }, back), sp);
      expect(v.stages.find((s) => s.id === 'p:1')).toMatchObject({ state: 'empty', total: 0, title: 'In progress', owner: null, note: '' });
    });
    it('restoreSlots restores by slot, only the ones that are hidden', () => {
      const j = removeStage(removeStage(undefined, 'p:0'), 'p:1');
      expect(restoreSlots(j, ['1', '2'])!.hidden).toEqual(['p:0']);
      expect(restoreSlots(undefined, ['1'])).toBeUndefined();
    });
    it('lists the hidden phases by their template names, in template order, only those the specialty still has', () => {
      let j = removeStage(undefined, 'p:2');
      j = removeStage(j, 'p:0');
      j = removeStage(j, 'p:9'); // a slot the template does not have
      expect(hiddenStages({ journey: j }, sp)).toEqual([
        { id: 'p:0', title: 'Initial' },
        { id: 'p:2', title: 'Finishing' },
      ]);
      expect(hiddenStages({ journey: undefined }, sp)).toEqual([]);
      expect(hiddenStages({ journey: setStageTitle(undefined, 'p:0', 'Mine') }, sp)).toEqual([]);
    });
  });

  describe('reading a stored journey', () => {
    it('round-trips', () => {
      const j = removeStage(rich(), 'p:1');
      expect(parseJourney(JSON.parse(JSON.stringify(j)))).toEqual(j);
    });
    it('keeps only phase ids, each once, at most 12; garbage is dropped', () => {
      expect(parseJourney({ v: 1, hidden: ['p:0', 'p:0', 'x:a', 5, null, '', 'p:', 'p:2'] })!.hidden).toEqual(['p:0', 'p:2']);
      const many = Array.from({ length: 20 }, (_, i) => `p:${i}`);
      expect(parseJourney({ v: 1, hidden: many })!.hidden).toEqual(many.slice(0, 12));
      expect(parseJourney({ v: 1, hidden: 'p:0' })!.hidden).toBeUndefined();
      expect(parseJourney({ v: 1, hidden: [] })!.hidden).toBeUndefined();
      expect(parseJourney({ v: 1, hidden: { 0: 'p:0' } })!.hidden).toBeUndefined();
    });
  });

  describe('the other doors', () => {
    it('changing the specialty drops the hidden list (the new specialty brings its own phases)', () => {
      expect(journeyForNewSpecialty(removeStage(undefined, 'p:1'))).toBeUndefined();
      const j = journeyForNewSpecialty(removeStage(addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'q' }), 'p:1'))!;
      expect(j.hidden).toBeUndefined();
      expect(j.added).toHaveLength(1);
    });
    it('a copy of the case (duplicate, template) keeps it: the same stages are removed from the plan', () => {
      expect(journeyForCopy(removeStage(rich(), 'p:1'))!.hidden).toEqual(['p:1']);
    });
  });
});

describe('moveStepMarks: the marks of a step that changes stage', () => {
  const j: CaseJourney = {
    v: 1,
    marks: { 'p:0|scale': { s: 'done', at: 1_700_000_000_000 }, 'p:0|polish': { s: 'skipped' } },
    photos: { 'p:0|scale': [{ id: 'ph1', r: 'd' }] },
    teeth: { 'p:0|scale': ['16'] },
  };

  it('carries photos and teeth, and leaves the status behind unless it is asked to carry it (the callers that move open steps only)', () => {
    const moved = moveStepMarks(j, 'p:0', 'Scale', 'p:1', 'Scale');
    expect(moved.photos).toEqual({ 'p:1|scale': [{ id: 'ph1', r: 'd' }] });
    expect(moved.teeth).toEqual({ 'p:1|scale': ['16'] });
    expect(moved.marks).toEqual(j.marks);
  });

  it('with the mark: the tick and its date (or the skip) go to the new key, and nothing stays under the old one', () => {
    const done = moveStepMarks(j, 'p:0', 'Scale', 'p:1', 'Scale (2)', true);
    expect(done.marks).toEqual({ 'p:0|polish': { s: 'skipped' }, 'p:1|scale (2)': { s: 'done', at: 1_700_000_000_000 } });
    expect(done.photos).toEqual({ 'p:1|scale (2)': [{ id: 'ph1', r: 'd' }] });
    expect(moveStepMarks(j, 'p:0', 'Polish', 'p:2', 'Polish', true).marks).toEqual({ 'p:0|scale': { s: 'done', at: 1_700_000_000_000 }, 'p:2|polish': { s: 'skipped' } });
  });

  it('a mark the new key already has gives way to the one of the moved step; a step with no mark leaves the marks alone', () => {
    const taken: CaseJourney = { ...j, marks: { ...j.marks, 'p:1|scale': { s: 'skipped' } } };
    expect(moveStepMarks(taken, 'p:0', 'Scale', 'p:1', 'Scale', true).marks?.['p:1|scale']).toEqual({ s: 'done', at: 1_700_000_000_000 });
    expect(moveStepMarks(j, 'p:0', 'Bond', 'p:1', 'Bond', true).marks).toEqual(j.marks);
  });

  it('is a copy: the journey it was given is not changed', () => {
    const before = JSON.stringify(j);
    moveStepMarks(j, 'p:0', 'Scale', 'p:1', 'Scale', true);
    expect(JSON.stringify(j)).toBe(before);
  });
});
