import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditor } from '@/app/stores';
import { closeUserDb, openUserDb } from '@/storage/db';
import { chartOf, current, findingTexts, openCase, problemTexts, writeTool } from './cycle.testkit';
import { useKeyTaught } from './keyTaught';
import { hasAutoMemory, readAuto, readyToSync, setKeyFinding, syncDiagnosis, contextOf, writeFromRecords, needsFirstWrite } from './sync';

vi.setConfig({ testTimeout: 20000 });

beforeAll(async () => {
  await openUserDb('cycle-sync-test');
});
afterAll(() => closeUserDb());

const memory = (tool = 'teeth') => readAuto(current().widgets[tool]);
const teethChart = (teeth: Record<string, string[]>) => chartOf(teeth);
/** The dentist deletes (or retypes) a problem chip by hand. */
const editProblem = (slot: string, fn: (texts: string[]) => string[]) =>
  useEditor.getState().update((d) => {
    d.problem[slot] = fn(d.problem[slot].map((t) => t.text)).map((text) => ({ text, hl: false }));
  });

describe('writing the diagnosis from the tooth chart', () => {
  beforeEach(() => void openCase('prostho'));

  it('a new record writes its problem chip in the right column and, when it matters, a key finding', () => {
    writeTool('teeth', teethChart({ '36': ['missing'], '16': ['caries.deep'] }));
    const c = current();
    expect(problemTexts(c)).toEqual({ '0': ['Missing: 36'], '2': ['Caries · deep: 16'] });
    expect(findingTexts(c)).toEqual(['Missing: 36', 'Caries · deep: 16']);
    expect(c.problem['0'][0]).toEqual({ text: 'Missing: 36', hl: false });
    expect(c.findings.map((f) => f.flag)).toEqual([false, false]);
    expect(memory()).toEqual({
      missing: { problem: { slot: '0', text: 'Missing: 36' }, finding: { text: 'Missing: 36' } },
      'caries.deep': { problem: { slot: '2', text: 'Caries · deep: 16' }, finding: { text: 'Caries · deep: 16' } },
    });
  });

  it('writes a record that is not important only in the problem list, and a severe one as a red key finding', () => {
    writeTool('teeth', teethChart({ '16': ['caries.initial'], '21': ['fractured.verticalRoot'] }));
    const c = current();
    expect(findingTexts(c)).toEqual(['Vertical root fracture: 21']);
    expect(c.findings[0].flag).toBe(true);
    expect(problemTexts(c)).toEqual({ '0': ['Vertical root fracture: 21'], '2': ['Caries · initial: 16'] });
  });

  it('groups the teeth of one option into one chip, and rewrites THAT chip (and its key finding) when the teeth change', () => {
    writeTool('teeth', teethChart({ '16': ['caries.deep'] }));
    useEditor.getState().update((d) => {
      d.problem['2'][0].hl = true; // the dentist highlighted it
      d.findings[0].flag = true; // and flagged the key finding
    });
    writeTool('teeth', { ...current().widgets.teeth as object, ...teethChart({ '16': ['caries.deep'], '26': ['caries.deep'] }) });
    const c = current();
    expect(problemTexts(c)).toEqual({ '2': ['Caries · deep: 16, 26'] });
    expect(c.problem['2'][0].hl).toBe(true);
    expect(c.findings).toEqual([{ text: 'Caries · deep: 16, 26', flag: true }]);
    expect(memory()['caries.deep']).toEqual({ problem: { slot: '2', text: 'Caries · deep: 16, 26' }, finding: { text: 'Caries · deep: 16, 26' } });
  });

  it('switches to the count form when an option reaches more than six teeth, and back', () => {
    writeTool('teeth', teethChart(Object.fromEntries(['18', '17', '16', '15', '14', '13', '12'].map((f) => [f, ['missing']]))));
    expect(problemTexts(current())['0']).toEqual(['Missing teeth: 7']);
    writeTool('teeth', teethChart(Object.fromEntries(['18', '17'].map((f) => [f, ['missing']]))));
    expect(problemTexts(current())['0']).toEqual(['Missing: 18, 17']);
  });

  it('leaves a chip the dentist edited by hand alone, forgets it, and does not write a second one', () => {
    writeTool('teeth', teethChart({ '16': ['caries.deep'] }));
    editProblem('2', () => ['Deep caries on the molar']);
    writeTool('teeth', teethChart({ '16': ['caries.deep'], '26': ['caries.deep'] }));
    expect(problemTexts(current())['2']).toEqual(['Deep caries on the molar']);
    expect(memory()['caries.deep'].problem).toBeUndefined();
    expect(memory()['caries.deep'].off).toBe(true);
  });

  it('removes the chips of a record that is gone (when unedited), and keeps a chip the dentist edited', () => {
    writeTool('teeth', teethChart({ '16': ['caries.deep'], '36': ['missing'] }));
    editProblem('0', () => ['Missing: 36 (planned implant)']);
    writeTool('teeth', teethChart({}));
    const c = current();
    expect(problemTexts(c)).toEqual({ '0': ['Missing: 36 (planned implant)'] });
    expect(findingTexts(c)).toEqual([]);
    expect(memory()).toEqual({});
  });

  it('never writes a chip the dentist already typed (any case), and leaves it his', () => {
    useEditor.getState().update((d) => {
      d.problem['0'] = [{ text: 'MISSING: 36', hl: false }];
      d.findings = [{ text: 'missing: 36', flag: false }];
    });
    writeTool('teeth', teethChart({ '36': ['missing'] }));
    const c = current();
    expect(c.problem['0']).toEqual([{ text: 'MISSING: 36', hl: false }]);
    expect(c.findings).toEqual([{ text: 'missing: 36', flag: false }]);
    expect(memory().missing).toEqual({});
  });

  it('a chip the dentist deletes stays deleted while the record stays, even when other records change', () => {
    writeTool('teeth', teethChart({ '16': ['caries.deep'] }));
    editProblem('2', () => []);
    writeTool('teeth', teethChart({ '16': ['caries.deep'], '36': ['missing'] }));
    expect(problemTexts(current())).toEqual({ '0': ['Missing: 36'] });
    expect(memory()['caries.deep'].off).toBe(true);
    // the key finding was written too and is still there
    expect(findingTexts(current())).toContain('Caries · deep: 16');
  });

  it('a key finding the dentist deletes is not written again either', () => {
    writeTool('teeth', teethChart({ '16': ['caries.deep'] }));
    useEditor.getState().update((d) => {
      d.findings = [];
    });
    writeTool('teeth', teethChart({ '16': ['caries.deep'], '36': ['missing'] }));
    expect(findingTexts(current())).toEqual(['Missing: 36']);
    expect(memory()['caries.deep'].key).toBe('off');
    expect(problemTexts(current())['2']).toEqual(['Caries · deep: 16']);
  });

  it('one change of a record is ONE undo step that takes the chart and the chips back together', () => {
    writeTool('teeth', teethChart({ '16': ['caries.deep'] }));
    const before = structuredClone(current());
    useEditor.getState().update((d) => void d); // a separate step, so the undo below is about the next change only
    useEditor.setState({ past: [], future: [] });
    writeTool('teeth', teethChart({ '16': ['caries.deep'], '36': ['missing'] }));
    expect(useEditor.getState().past).toHaveLength(1);
    useEditor.getState().undo();
    expect(current().widgets).toEqual(before.widgets);
    expect(current().problem).toEqual(before.problem);
    expect(current().findings).toEqual(before.findings);
    useEditor.getState().redo();
    expect(problemTexts(current())['0']).toEqual(['Missing: 36']);
  });

  it('typing into a tool coalesces into one undo step with its chips', () => {
    writeTool('teeth', teethChart({ '16': ['caries.deep'] }), true, 'widget.teeth');
    writeTool('teeth', teethChart({ '16': ['caries.deep'], '26': ['caries.deep'] }), true, 'widget.teeth');
    expect(useEditor.getState().past).toHaveLength(1);
    useEditor.getState().undo();
    expect(current().findings).toEqual([]);
    expect(current().widgets.teeth).toBeUndefined();
  });
});

describe('teeth that are a group: the older tooth-by-tooth line is replaced, not doubled', () => {
  const PERMANENT = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
  const missingOn = (teeth: string[]) => teethChart(Object.fromEntries(teeth.map((f) => [f, ['missing']])));
  /** A case as the older version left it: the chip, the key finding and the memory all say the old words. */
  const olderCase = (old: string, patch: { star?: 'on'; hl?: boolean; flag?: boolean } = {}) => {
    openCase('prostho');
    useEditor.setState((s) => ({
      c: {
        ...s.c!,
        problem: { '0': [{ text: old, hl: !!patch.hl }] },
        findings: [{ text: old, flag: !!patch.flag }],
        widgets: { teeth: { ...missingOn(PERMANENT), _auto: { missing: { problem: { slot: '0', text: old }, finding: { text: old }, ...(patch.star ? { key: patch.star } : {}) } } } },
      },
    }));
  };
  const again = (teeth: string[]) => writeTool('teeth', { ...(current().widgets.teeth as object), ...missingOn(teeth) });

  it('writes a new full mouth in words', () => {
    openCase('prostho');
    writeTool('teeth', missingOn(PERMANENT));
    expect(problemTexts(current())).toEqual({ '0': ['Missing: full mouth'] });
    expect(findingTexts(current())).toEqual(['Missing: full mouth']);
  });

  it('opening an older case writes nothing: its line keeps the old words until the records are written again', () => {
    olderCase('Missing teeth: 32');
    expect(problemTexts(current())).toEqual({ '0': ['Missing teeth: 32'] });
    expect(findingTexts(current())).toEqual(['Missing teeth: 32']);
  });

  it('the next write for that record REPLACES the old line (chip and key finding) in place: one line, its highlight and flag kept, never treated as deleted', () => {
    olderCase('Missing teeth: 32', { hl: true, flag: true });
    again(PERMANENT);
    const c = current();
    expect(problemTexts(c)).toEqual({ '0': ['Missing: full mouth'] });
    expect(c.problem['0'][0].hl).toBe(true);
    expect(c.findings).toEqual([{ text: 'Missing: full mouth', flag: true }]);
    const e = memory().missing!;
    expect(e).toEqual({ problem: { slot: '0', text: 'Missing: full mouth' }, finding: { text: 'Missing: full mouth' } });
    expect(e.off).toBeUndefined();
  });

  it('keeps the star the dentist put on it (his own word survives the new wording)', () => {
    olderCase('Missing teeth: 32', { star: 'on' });
    again(PERMANENT);
    expect(findingTexts(current())).toEqual(['Missing: full mouth']);
    expect(memory().missing).toMatchObject({ key: 'on', problem: { text: 'Missing: full mouth' }, finding: { text: 'Missing: full mouth' } });
  });

  it('a write about ANOTHER record also brings the older line up to date, from the long tooth-by-tooth form too', () => {
    olderCase(`Missing: ${PERMANENT.join(', ')}`);
    writeTool('teeth', { ...(current().widgets.teeth as object), teeth: Object.fromEntries(PERMANENT.map((f) => [f, { status: f === '36' ? ['missing', 'caries'] : ['missing'] }])) });
    const c = current();
    expect(c.problem['0'].map((t) => t.text)).toEqual(['Missing: full mouth']);
    expect(c.problem['2'].map((t) => t.text)).toEqual(['Caries: 36']);
    expect(c.findings.filter((f) => f.text.startsWith('Missing'))).toEqual([{ text: 'Missing: full mouth', flag: false }]);
  });

  it('a line the dentist edited by hand is still his: it is not replaced and not written a second time', () => {
    olderCase('Missing teeth: 32');
    editProblem('0', () => ['No teeth at all']);
    again(PERMANENT);
    expect(problemTexts(current())).toEqual({ '0': ['No teeth at all'] });
    expect(memory().missing!.off).toBe(true);
  });

  it('goes back to the count and then to numbers when the teeth stop being a group', () => {
    openCase('prostho');
    writeTool('teeth', missingOn(PERMANENT));
    again(PERMANENT.filter((f) => f !== '18'));
    expect(problemTexts(current())).toEqual({ '0': ['Missing teeth: 31'] });
    writeTool('teeth', missingOn(['18', '17']));
    expect(problemTexts(current())).toEqual({ '0': ['Missing: 18, 17'] });
  });
});

describe('the cap of five key findings chosen by the rules', () => {
  beforeEach(() => void openCase('prostho'));
  const SIX = { '11': ['pulp.necrosis'], '12': ['fractured.verticalRoot'], '13': ['implant.failing'], '14': ['mobile.grade3'], '15': ['trauma.avulsion'], '16': ['caries.deep'] };

  it('keeps the best five (highest rank first) and writes the rest only in the problem list', () => {
    writeTool('teeth', teethChart(SIX));
    const keys = findingTexts(current());
    expect(keys).toHaveLength(5);
    expect(keys).not.toContain('Caries · deep: 16'); // the lowest rank of the six
    const problems = Object.values(problemTexts(current())).flat();
    expect(problems).toContain('Caries · deep: 16');
    expect(problems).toHaveLength(6); // everything recorded is in the problem list
  });

  it('a record the dentist starred by hand is never dropped, and does not count against the five', () => {
    writeTool('teeth', teethChart({ '16': ['caries.deep'] }));
    setKeyFinding('2', 'Caries · deep: 16', false);
    setKeyFinding('2', 'Caries · deep: 16', true);
    writeTool('teeth', teethChart(SIX));
    const keys = findingTexts(current());
    expect(keys).toContain('Caries · deep: 16');
    expect(keys).toHaveLength(6);
  });

  it('promotes the next one when a key finding is deleted', () => {
    writeTool('teeth', teethChart(SIX));
    useEditor.getState().update((d) => {
      d.findings = d.findings.filter((f) => !f.text.startsWith('Pulp'));
    });
    writeTool('teeth', teethChart({ ...SIX, '17': ['caries.initial'] }));
    const keys = findingTexts(current());
    expect(keys.some((k) => k.startsWith('Pulp'))).toBe(false);
    expect(keys).toContain('Caries · deep: 16');
    expect(keys).toHaveLength(5);
  });
});

describe('the star on a problem chip', () => {
  beforeEach(() => void openCase('prostho'));

  it('makes the problem a key finding and teaches the preference; a second tap takes it out and teaches the opposite', () => {
    writeTool('teeth', teethChart({ '16': ['caries.initial'] }));
    expect(findingTexts(current())).toEqual([]);
    setKeyFinding('2', 'Caries · initial: 16', true);
    expect(current().findings).toEqual([{ text: 'Caries · initial: 16', flag: false }]);
    expect(memory()['caries.initial'].key).toBe('on');
    expect(useKeyTaught.getState().taught['findings:caries.initial']).toBe('on');
    // it follows the teeth now
    writeTool('teeth', teethChart({ '16': ['caries.initial'], '26': ['caries.initial'] }));
    expect(findingTexts(current())).toEqual(['Caries · initial: 16, 26']);
    setKeyFinding('2', 'Caries · initial: 16, 26', false);
    expect(findingTexts(current())).toEqual([]);
    expect(memory()['caries.initial'].key).toBe('off');
    expect(useKeyTaught.getState().taught['findings:caries.initial']).toBe('off');
    // and the chip in the problem list is still there
    expect(problemTexts(current())['2']).toEqual(['Caries · initial: 16, 26']);
  });

  it('is one undo step', () => {
    writeTool('teeth', teethChart({ '16': ['caries.initial'] }));
    useEditor.setState({ past: [], future: [] });
    setKeyFinding('2', 'Caries · initial: 16', true);
    expect(useEditor.getState().past).toHaveLength(1);
    useEditor.getState().undo();
    expect(findingTexts(current())).toEqual([]);
    expect(memory()['caries.initial']).toEqual({ problem: { slot: '2', text: 'Caries · initial: 16' } });
  });

  it('a taught option starts as a key finding in the next case; a taught "off" never does', () => {
    useKeyTaught.setState({ taught: { 'findings:caries.initial': 'on', 'findings:caries.deep': 'off' } });
    writeTool('teeth', teethChart({ '16': ['caries.initial'], '26': ['caries.deep'] }));
    expect(findingTexts(current())).toEqual(['Caries · initial: 16']);
    expect(Object.values(problemTexts(current())).flat()).toContain('Caries · deep: 26');
  });

  it('on a chip the dentist typed himself it just adds or removes the finding with the same words', () => {
    useEditor.getState().update((d) => {
      d.problem['2'] = [{ text: 'Sensitive teeth', hl: false }];
    });
    setKeyFinding('2', 'Sensitive teeth', true);
    expect(current().findings).toEqual([{ text: 'Sensitive teeth', flag: false }]);
    setKeyFinding('2', 'Sensitive teeth', false);
    expect(current().findings).toEqual([]);
    expect(useKeyTaught.getState().taught).toEqual({});
  });
});

describe('older cases: nothing is written by opening, one tap writes it', () => {
  beforeEach(() => {
    openCase('prostho');
    // an older case: records, no memory, chips typed or not
    useEditor.setState((s) => ({ c: { ...s.c!, widgets: { teeth: teethChart({ '16': ['caries.deep'], '36': ['missing'] }) } } }));
  });

  it('knows the case waits for its first write, and writes nothing on its own', () => {
    const c = current();
    expect(hasAutoMemory(c.widgets)).toBe(false);
    expect(needsFirstWrite(c)).toBe(true);
    expect(readyToSync(c)).toBe(false);
    expect(c.problem).toEqual({});
    expect(c.findings).toEqual([]);
  });

  it('keeps waiting when the dentist edits a record (the button stays), instead of silently rewriting the case', () => {
    writeTool('teeth', teethChart({ '16': ['caries.deep'], '36': ['missing'], '46': ['missing'] }));
    expect(problemTexts(current())).toEqual({});
    expect(needsFirstWrite(current())).toBe(true);
  });

  it('"Write it from my records" writes everything in one undo step, and the case syncs normally afterwards', () => {
    useEditor.setState({ past: [], future: [] });
    writeFromRecords();
    expect(useEditor.getState().past).toHaveLength(1);
    expect(problemTexts(current())).toEqual({ '0': ['Missing: 36'], '2': ['Caries · deep: 16'] });
    expect(needsFirstWrite(current())).toBe(false);
    writeTool('teeth', teethChart({ '16': ['caries.deep'], '36': ['missing'], '46': ['missing'] }));
    expect(problemTexts(current())['0']).toEqual(['Missing: 46, 36']);
    useEditor.getState().undo();
    useEditor.getState().undo();
    expect(current().problem).toEqual({});
  });

  it('a hand-typed chip that says the same is not doubled by the first write', () => {
    useEditor.getState().update((d) => {
      d.problem['0'] = [{ text: 'missing: 36', hl: false }];
    });
    writeFromRecords();
    expect(current().problem['0']).toEqual([{ text: 'missing: 36', hl: false }]);
  });

  it('a fresh case with a first record counts as ready (so the very first record writes its chip)', () => {
    openCase('prostho');
    expect(readyToSync(current())).toBe(true);
  });
});

describe('the sync is a pure function of the draft', () => {
  it('does nothing to a case without records', () => {
    const c = openCase('prostho');
    const copy = structuredClone(c);
    expect(syncDiagnosis(copy, contextOf(copy))).toBe(0);
    expect(copy.problem).toEqual({});
    expect(copy.widgets).toEqual({});
  });
});

describe('an older case written with the path wording', () => {
  beforeEach(() => void openCase('perio'));
  const OLD = 'Pocket · calculus: 16';

  /** A case as it was saved before the plain names: the chip, the key finding and the memory all carry the path wording. */
  function olderCase() {
    writeTool('teeth', chartOf({ '16': ['periodontal.calculus'] })); // only to learn which column this specialty puts it in
    const slot = Object.keys(problemTexts(current()))[0]!;
    useEditor.setState((s) => ({
      c: {
        ...s.c!,
        widgets: { teeth: { ...chartOf({ '16': ['periodontal.calculus'] }), _auto: { 'periodontal.calculus': { problem: { slot, text: OLD }, finding: { text: OLD } } } } },
        problem: { [slot]: [{ text: OLD, hl: true }] },
        findings: [{ text: OLD, flag: false }],
      },
      past: [],
      future: [],
    }));
  }

  it('rewrites its own chip in place (keeping the highlight) when the record changes, with no second chip', () => {
    olderCase();
    writeTool('teeth', { ...(current().widgets.teeth as object), ...chartOf({ '16': ['periodontal.calculus'], '26': ['periodontal.calculus'] }) });
    const c = current();
    const slot = Object.keys(problemTexts(c))[0]!;
    expect(problemTexts(c)).toEqual({ [slot]: ['Calculus: 16, 26'] });
    expect(c.problem[slot]![0]!.hl).toBe(true);
    expect(findingTexts(c)).toEqual(['Calculus: 16, 26']);
    expect(memory()['periodontal.calculus']).toEqual({ problem: { slot, text: 'Calculus: 16, 26' }, finding: { text: 'Calculus: 16, 26' } });
  });

  it('does not write a second chip when the dentist had typed the older wording himself', () => {
    writeTool('teeth', chartOf({ '16': ['periodontal.calculus'] }));
    const slot = Object.keys(problemTexts(current()))[0]!;
    // the dentist's own words, no memory of the app writing them
    useEditor.setState((s) => ({ c: { ...s.c!, widgets: { teeth: chartOf({ '16': ['periodontal.calculus'] }) }, problem: { [slot]: [{ text: OLD, hl: false }] }, findings: [{ text: OLD, flag: false }] }, past: [], future: [] }));
    writeTool('teeth', chartOf({ '16': ['periodontal.calculus'], '26': ['caries'] }));
    const c = current();
    expect(problemTexts(c)[slot]).toEqual([OLD]);
    expect(findingTexts(c)).toContain(OLD);
    expect(findingTexts(c)).not.toContain('Calculus: 16');
  });

  it('is not counted as a second problem in the plan (the older chip and the record are one)', async () => {
    const { coverageOf } = await import('./coverage');
    const { BUILTIN_TREE } = await import('@/features/specialties/widgets/teeth/builtinTree');
    const { getSpecialty } = await import('@/app/stores');
    writeTool('teeth', chartOf({ '16': ['periodontal.calculus'] }));
    const slot = Object.keys(problemTexts(current()))[0]!;
    useEditor.setState((s) => ({ c: { ...s.c!, widgets: { teeth: chartOf({ '16': ['periodontal.calculus'] }) }, problem: { [slot]: [{ text: OLD, hl: false }] }, findings: [] }, past: [], future: [] }));
    const cov = coverageOf(current(), getSpecialty('perio'), BUILTIN_TREE);
    expect(cov.rows.map((r) => r.text)).toEqual(['Calculus: 16']);
  });
});
