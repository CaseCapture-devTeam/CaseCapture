import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { DeckContext } from '@/features/export/context';
import { activeKeys, activeSetIds, interpret, parseWidgetData, suggestions, toTable } from '../schema';
import { widgetPages } from '../slides';
import { placementOf } from '../suggest';
import { ORTHO_SCHEMA, ORTHO_SETS } from './orthoAnalysis.tool';

const ALL = ORTHO_SETS.map((s) => s.id);
const read = (data: Record<string, unknown>, key: string) => interpret(ORTHO_SCHEMA, { _sets: ALL, ...data }).fields[key];

/** Four lower incisors of 5.5, 5.0, 5.0 and 5.5 mm: 21 mm. */
const INCISORS = { tjW42: 5.5, tjW41: 5, tjW31: 5, tjW32: 5.5 };

describe('Tanaka–Johnston: the predicted width of canine + two premolars of one side', () => {
  it('adds the four lower incisors unless the sum is typed, and needs all four', () => {
    expect(read(INCISORS, 'tjSum')).toMatchObject({ value: 21, derived: true });
    expect(read({ tjW42: 5.5, tjW41: 5, tjW31: 5 }, 'tjSum').filled).toBe(false);
    expect(read({ ...INCISORS, tjSum: 22.4 }, 'tjSum')).toMatchObject({ value: 22.4, derived: undefined });
  });

  it('is half that sum + 10.5 mm for the lower arch and + 11.0 mm for the upper', () => {
    expect(read(INCISORS, 'tjPredLower')).toMatchObject({ value: 21 });
    expect(read(INCISORS, 'tjPredUpper')).toMatchObject({ value: 21.5 });
    expect(read({ tjSum: 24 }, 'tjPredLower').value).toBe(22.5);
    expect(read({ tjSum: 24 }, 'tjPredUpper').value).toBe(23);
    expect(read({ tjSum: 18.2 }, 'tjPredUpper').value).toBe(20.1);
  });

  it('with no incisor widths it names what is missing and guesses nothing', () => {
    const r = read({ tjAvailLR: 22 }, 'tjBalLR');
    expect(r.filled).toBe(false);
    expect(r.missing?.map((m) => m.en)).toEqual(['Predicted width (lower)']);
  });

  it('the balance of one side is the space available minus the prediction (negative = shortage)', () => {
    const lowerRight = (avail: number) => read({ ...INCISORS, tjAvailLR: avail }, 'tjBalLR');
    expect(lowerRight(22)).toMatchObject({ value: 1, status: 'normal' });
    expect(lowerRight(22).interpretation?.en).toBe('Enough predicted space on this side');
    expect(lowerRight(21)).toMatchObject({ value: 0, status: 'normal' });
    expect(lowerRight(20.9)).toMatchObject({ value: -0.1, status: 'high' });
    expect(lowerRight(20.9).interpretation?.en).toBe('Predicted shortage of space on this side');
    // the upper arch uses its own prediction (21.5)
    expect(read({ ...INCISORS, tjAvailUR: 21.5 }, 'tjBalUR').value).toBe(0);
    expect(read({ ...INCISORS, tjAvailUL: 20 }, 'tjBalUL').value).toBe(-1.5);
  });

  it('a whole arch adds its two sides and is graded like the crowding entry (mild 1 to under 4, moderate 4 to under 8, severe 8 or more)', () => {
    const lower = (right: number, left: number) => read({ ...INCISORS, tjAvailLR: 21 + right, tjAvailLL: 21 + left }, 'tjArchLower');
    expect(lower(1, 1)).toMatchObject({ value: 2, status: 'low' });
    expect(lower(1, 1).interpretation?.en).toBe('Predicted spare space');
    expect(lower(0.5, 0.4)).toMatchObject({ value: 0.9, status: 'normal' });
    expect(lower(0.5, 0.4).interpretation?.en).toBe('Predicted space balanced');
    expect(lower(-0.5, -0.4)).toMatchObject({ value: -0.9, status: 'normal' });
    expect(lower(-0.5, -0.5)).toMatchObject({ value: -1, status: 'high' });
    expect(lower(-0.5, -0.5).interpretation?.en).toBe('Mild predicted shortage of space');
    expect(lower(-2, -1.9).interpretation?.en).toBe('Mild predicted shortage of space'); // -3.9
    expect(lower(-2, -2).interpretation?.en).toBe('Moderate predicted shortage of space'); // -4
    expect(lower(-4, -3.9).interpretation?.en).toBe('Moderate predicted shortage of space'); // -7.9
    expect(lower(-4, -4)).toMatchObject({ value: -8, status: 'flag' });
    expect(lower(-4, -4).interpretation?.en).toBe('Severe predicted shortage of space');
    const upper = read({ ...INCISORS, tjAvailUR: 20, tjAvailUL: 19 }, 'tjArchUpper');
    expect(upper.value).toBe(-4); // (20 - 21.5) + (19 - 21.5)
    expect(upper.interpretation?.en).toBe('Moderate predicted shortage of space');
  });

  it('needs both sides of the arch, and says which is missing', () => {
    const r = read({ ...INCISORS, tjAvailLR: 20 }, 'tjArchLower');
    expect(r.filled).toBe(false);
    expect(r.missing?.length).toBeGreaterThan(0);
  });

  it('suggests the crowding chip of the arch and never an extraction', () => {
    const chips = suggestions(ORTHO_SCHEMA, { _sets: ALL, ...INCISORS, tjAvailLR: 17, tjAvailLL: 17, tjAvailUR: 17, tjAvailUL: 17 }, 'ortho');
    expect(chips.map((c) => c.text).sort()).toEqual(['Lower crowding', 'Upper crowding']);
    expect(chips.some((c) => c.target === 'plan')).toBe(false);
    const ortho = getSpecialty('ortho');
    for (const c of chips) expect(placementOf(blankCase(ortho), ortho, c)?.where).toBe('Dental');
  });
});

describe('Little’s irregularity index', () => {
  const lower = (parts: number[]) => ({ litL1: parts[0], litL2: parts[1], litL3: parts[2], litL4: parts[3], litL5: parts[4] });
  const upper = (parts: number[]) => ({ litU1: parts[0], litU2: parts[1], litU3: parts[2], litU4: parts[3], litU5: parts[4] });
  const total = (sum: number) => read({ littleL: sum }, 'littleL');

  it('is the sum of the five displacements, unless the total is typed, and needs all five', () => {
    expect(read(lower([1, 0.5, 0, 1, 1.5]), 'littleL')).toMatchObject({ value: 4, derived: true });
    expect(read(upper([2, 2, 2, 2, 2]), 'littleU')).toMatchObject({ value: 10, derived: true });
    expect(read(lower([1, 0.5, 0, 1]), 'littleL').filled).toBe(false);
    expect(read({ ...lower([1, 1, 1, 1, 1]), littleL: 3 }, 'littleL')).toMatchObject({ value: 3, derived: undefined });
  });

  it('bands: 0 perfect, up to 3 minimal, 4 to 6 moderate, 7 to 9 severe, 10 or more very severe', () => {
    const rows: [number, string, string][] = [
      [0, 'Perfect alignment', 'normal'],
      [0.1, 'Minimal irregularity', 'none'],
      [3, 'Minimal irregularity', 'none'],
      [3.9, 'Minimal irregularity', 'none'],
      [4, 'Moderate irregularity', 'high'],
      [6.9, 'Moderate irregularity', 'high'],
      [7, 'Severe irregularity', 'high'],
      [9.9, 'Severe irregularity', 'high'],
      [10, 'Very severe irregularity', 'flag'],
      [25, 'Very severe irregularity', 'flag'],
    ];
    for (const [v, label, status] of rows) {
      const r = total(v);
      expect(r.interpretation?.en, `${v}`).toBe(label);
      expect(r.status, `${v}`).toBe(status);
    }
  });

  it('the upper arch uses the same scale', () => {
    expect(read({ littleU: 8 }, 'littleU').interpretation?.en).toBe('Severe irregularity');
  });

  it('chips: the crowding chip of the arch from moderate on, none for minimal or perfect', () => {
    const texts = (data: Record<string, unknown>) => suggestions(ORTHO_SCHEMA, { _sets: ALL, ...data }, 'ortho').map((s) => s.text);
    expect(texts({ littleL: 5 })).toEqual(['Lower crowding']);
    expect(texts({ littleU: 12 })).toEqual(['Upper crowding']);
    expect(texts({ littleL: 3 })).toEqual([]);
    expect(texts({ littleL: 0 })).toEqual([]);
  });
});

describe('the new analyses are sets of the orthodontic record', () => {
  it('only the bite and alignment entries and the rows filled in from the cephalogram are on by default; the space analyses are off', () => {
    expect(activeSetIds(ORTHO_SCHEMA, {})).toEqual(['fromCeph', 'core']);
    const on = activeKeys(ORTHO_SCHEMA, {})!;
    for (const k of ['molarR', 'overjet', 'overbite', 'crowdingU', 'crossbite', 'boltonAnterior', 'habits', 'skeletalClass', 'lips']) expect(on.has(k), k).toBe(true);
    for (const k of ['tjSum', 'tjArchLower', 'littleL', 'litU3']) expect(on.has(k), k).toBe(false);
  });

  it('every entry the record had before is in the core set', () => {
    const core = ORTHO_SETS.find((s) => s.id === 'core')!.fields;
    const before = ['molarR', 'molarL', 'canineR', 'canineL', 'overjet', 'overbite', 'overbitePct', 'openBite', 'spee', 'crowdingU', 'crowdingL', 'midlineU', 'midlineUSide', 'midlineL', 'midlineLSide', 'crossbite', 'boltonAnterior', 'boltonOverall', 'habits'];
    expect([...core].sort()).toEqual([...before].sort());
  });

  it('values of a set that is off are kept but hidden, and printed once the set is on', () => {
    const data = { overjet: 4, tjSum: 21, tjAvailLR: 20, _sets: ['core'] };
    expect(parseWidgetData(ORTHO_SCHEMA, data).tjAvailLR).toBe(20);
    expect(toTable(ORTHO_SCHEMA, data, 'en').rows.map((r) => r[0]).join('|')).not.toContain('Space available');
    expect(toTable(ORTHO_SCHEMA, { ...data, _sets: ['core', 'mixed'] }, 'en').rows.map((r) => r[0]).join('|')).toContain('Space available, lower right');
  });

  it('suggestions of a set that is off are not offered', () => {
    expect(suggestions(ORTHO_SCHEMA, { littleL: 8, _sets: ['core'] }, 'ortho')).toEqual([]);
    expect(suggestions(ORTHO_SCHEMA, { littleL: 8, _sets: ['core', 'little'] }, 'ortho').map((s) => s.text)).toEqual(['Lower crowding']);
  });
});

describe('slides', () => {
  const ctx = (data: Record<string, unknown>, lang: 'en' | 'ar' = 'en'): DeckContext => ({ c: { patient: { name: '', cc: '', fileNo: '', dob: '', gender: '', age: '', }, widgets: { orthoAnalysis: data }, output: { lang } } }) as unknown as DeckContext;

  it('a case of today: one slide with the same rows', () => {
    const pages = widgetPages(ctx({ overjet: 7, crowdingU: 9 }), 'orthoAnalysis');
    expect(pages).toHaveLength(1);
    expect(pages[0].suffix).toBeUndefined();
  });

  it('the mixed-dentition prediction and Little’s index each get their own slide when in use', () => {
    const data = { overjet: 4, ...INCISORS, tjAvailUR: 20, tjAvailUL: 19, tjAvailLR: 20, tjAvailLL: 20, ...{ litL1: 1, litL2: 1, litL3: 1, litL4: 1, litL5: 1 }, _sets: ['core', 'mixed', 'little'] };
    const pages = widgetPages(ctx(data), 'orthoAnalysis');
    // the prediction is longer than a slide, so it continues on a second slide
    const base = (suffix?: string) => suffix?.replace(/ \(\d of \d\)$/, '');
    expect(pages.map((p) => base(p.suffix))).toEqual([undefined, 'Mixed-dentition space (Tanaka–Johnston)', 'Mixed-dentition space (Tanaka–Johnston)', 'Little’s irregularity index']);
    const mixed = [pages[1], pages[2]].flatMap((pg) => pg.table.rows.map((r) => r[0] as string));
    expect(mixed).toContain('Upper arch: predicted space balance (both sides)');
    expect(mixed).toContain('Lower arch: predicted space balance (both sides)');
    const little = pages[3].table.rows.map((r) => r[0] as string);
    expect(little).toHaveLength(6); // the five displacements and their total
    expect(little[5]).toBe("Lower arch: Little's irregularity index (calculated)");
    const ar = widgetPages(ctx(data, 'ar'), 'orthoAnalysis');
    expect(ar.map((p) => p.suffix?.replace(/ \(\d من \d\)$/, ''))).toEqual([undefined, 'مسافة الأسنان المختلطة (Tanaka–Johnston)', 'مسافة الأسنان المختلطة (Tanaka–Johnston)', 'مؤشر Little لعدم الانتظام']);
  });
});
