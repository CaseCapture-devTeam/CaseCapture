// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { addProblemOnDraft, hasProblem, keepAsProblemOnDraft, listedPoints, renameProblemOnDraft, setUrgentOnDraft, slotOfText } from './problemList';
import type { DiagnosisPoint } from '../diagnosisPoints';
import { contextOf, hasAutoMemory, removeProblemOnDraft, syncDiagnosis } from './sync';
import { chartOf, openCase } from './cycle.testkit';

const sp = () => getSpecialty('prostho');
const point = (key: string, text: string, over: Partial<DiagnosisPoint> = {}): DiagnosisPoint => ({ key, text, teeth: [], isKey: false, kind: 'problem', kindBy: 'app', photos: [], ...over });

/** A prostho draft whose diagnosis was written from a chart of three teeth. */
function written(): CaseRecord {
  const d = structuredClone(openCase('prostho'));
  d.widgets = { teeth: chartOf({ '36': ['missing'], '16': ['caries.initial'], '21': ['pulp.necrosis'] }) };
  syncDiagnosis(d, contextOf(d));
  return d;
}

describe('listedPoints', () => {
  it('lists what the records wrote first, then the typed chips, then the typed key findings no chip says; unsaid points are left out', () => {
    const list = listedPoints([
      point('c:wear', 'Wear', { isKey: true }), // a typed key finding, no chip
      point('i:teeth|missing', 'Missing: 36', { column: 'Findings', isKey: true }),
      point('i:teeth|nothing', 'Not said anywhere'), // no chip, not a key finding: not part of the diagnosis
      point('c:bruxism', 'Bruxism', { column: 'Findings' }),
    ]);
    expect(list.map((p) => p.text)).toEqual(['Missing: 36', 'Bruxism', 'Wear']);
  });

  it('a case that was never written lists only what he typed', () => {
    const list = listedPoints([point('i:teeth|missing', 'Missing: 36', { column: 'Findings' }), point('c:bruxism', 'Bruxism', { column: 'Findings' })], true);
    expect(list.map((p) => p.text)).toEqual(['Bruxism']);
  });

  it('a point keeps its place when it is starred', () => {
    const before = [point('c:a', 'A', { column: 'Findings' }), point('c:b', 'B', { column: 'Findings' })];
    const after = [before[0]!, { ...before[1]!, isKey: true }];
    expect(listedPoints(after).map((p) => p.text)).toEqual(listedPoints(before).map((p) => p.text));
  });
});

describe('adding, renaming, urgent', () => {
  let d: CaseRecord;
  beforeEach(() => {
    d = structuredClone(openCase('prostho'));
  });

  it('adds a typed problem to a column the hints choose, once, and only stars it when asked', () => {
    expect(addProblemOnDraft(d, sp(), ' Bruxism ', false)).toBe(true);
    const slot = slotOfText(d, sp(), 'Bruxism');
    expect(d.problem[slot]).toEqual([{ text: 'Bruxism', hl: false }]);
    expect(d.findings).toEqual([]);
    expect(addProblemOnDraft(d, sp(), 'bruxism', false)).toBe(false);
    expect(addProblemOnDraft(d, sp(), 'Bruxism', true)).toBe(true); // already there: it is only starred
    expect(d.findings).toEqual([{ text: 'Bruxism', flag: false }]);
    expect(Object.values(d.problem).flat()).toHaveLength(1);
    expect(addProblemOnDraft(d, sp(), '   ', true)).toBe(false);
  });

  it('renames a problem in its column and in the key findings; refuses words another problem already has', () => {
    addProblemOnDraft(d, sp(), 'Bruxism', true);
    addProblemOnDraft(d, sp(), 'Clenching', false);
    expect(renameProblemOnDraft(d, 'Bruxism', 'clenching')).toBe(false);
    expect(renameProblemOnDraft(d, 'Bruxism', '  ')).toBe(false);
    expect(renameProblemOnDraft(d, 'Bruxism', 'Night bruxism')).toBe(true);
    expect(hasProblem(d, 'Night bruxism')).toBe(true);
    expect(hasProblem(d, 'Bruxism')).toBe(false);
    expect(d.findings).toEqual([{ text: 'Night bruxism', flag: false }]);
    // only the case of the letters: allowed
    expect(renameProblemOnDraft(d, 'Night bruxism', 'night Bruxism')).toBe(true);
  });

  it('marks a key finding urgent and back, without touching the others', () => {
    d.findings = [{ text: 'A', flag: false }, { text: 'B', flag: false }];
    setUrgentOnDraft(d, 'b', true);
    expect(d.findings).toEqual([{ text: 'A', flag: false }, { text: 'B', flag: true }]);
    setUrgentOnDraft(d, 'B', false);
    expect(d.findings.map((f) => f.flag)).toEqual([false, false]);
  });

  it('keeps a key finding that no chip says as a problem', () => {
    d.findings = [{ text: 'Generalised tooth wear', flag: false }];
    keepAsProblemOnDraft(d, sp(), 'Generalised tooth wear');
    expect(slotOfText(d, sp(), 'Generalised tooth wear')).not.toBe('');
    keepAsProblemOnDraft(d, sp(), 'Generalised tooth wear'); // never twice
    expect(Object.values(d.problem).flat()).toHaveLength(1);
  });
});

describe('removing a problem', () => {
  it('takes the chip and the key finding out and tells the record, so the sync does not write them again', () => {
    const d = written();
    expect(d.findings.map((f) => f.text)).toContain('Pulp necrosis: 21');
    removeProblemOnDraft(d, 'Pulp necrosis: 21', contextOf(d));
    expect(hasProblem(d, 'Pulp necrosis: 21')).toBe(false);
    syncDiagnosis(d, contextOf(d));
    syncDiagnosis(d, contextOf(d));
    expect(hasProblem(d, 'Pulp necrosis: 21')).toBe(false);
    expect(hasProblem(d, 'Missing: 36')).toBe(true);
  });

  it('removes a typed problem, and one that a typed chip already said for a record, for good', () => {
    const d = written();
    addProblemOnDraft(d, sp(), 'Bruxism', true);
    removeProblemOnDraft(d, 'Bruxism', contextOf(d));
    expect(hasProblem(d, 'Bruxism')).toBe(false);
    // the dentist typed "Caries · initial: 16" himself BEFORE the records could write it; removing it must not let the record write it back
    const e = structuredClone(openCase('prostho'));
    addProblemOnDraft(e, sp(), 'Caries · initial: 16', false);
    e.widgets = { teeth: chartOf({ '16': ['caries.initial'] }) };
    syncDiagnosis(e, contextOf(e));
    removeProblemOnDraft(e, 'Caries · initial: 16', contextOf(e));
    syncDiagnosis(e, contextOf(e));
    expect(hasProblem(e, 'Caries · initial: 16')).toBe(false);
  });

  it('leaves a case that was never written exactly that way: only the words go, no memory is invented', () => {
    const d = structuredClone(openCase('prostho'));
    d.widgets = { teeth: chartOf({ '36': ['missing'] }) };
    addProblemOnDraft(d, sp(), 'Bruxism', false);
    removeProblemOnDraft(d, 'Bruxism', contextOf(d));
    expect(hasProblem(d, 'Bruxism')).toBe(false);
    expect(hasAutoMemory(d.widgets)).toBe(false);
  });
});
