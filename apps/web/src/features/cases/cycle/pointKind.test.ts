import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import type { Specialty } from '@/features/specialties/catalog';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { closeUserDb, openUserDb } from '@/storage/db';
import { diagnosisPoints, type DiagnosisPoint } from '../diagnosisPoints';
import { setPointKind } from '../pointKinds';
import { chartOf, current, openCase, writeTool } from './cycle.testkit';
import { defaultKind, neutralWords } from './pointKind';

vi.setConfig({ testTimeout: 20000 });
beforeAll(async () => {
  await openUserDb('point-kind-test');
});
afterAll(() => closeUserDb());

const sp = { problem: [{ label: 'Soft tissue', presets: ['Straight profile', 'Convex profile', 'Competent lips'], neutral: ['Straight profile', 'Competent lips'] }, { label: 'Dental', presets: ['Spacing'] }] } as Pick<Specialty, 'problem'>;
const pt = (key: string, text: string, column?: string): Pick<DiagnosisPoint, 'key' | 'text' | 'column'> => ({ key, text, ...(column ? { column } : {}) });

describe('defaultKind: the app\'s guess', () => {
  it('1. a clinical tool\'s item whose reading was normal is a finding; an abnormal one is a problem', () => {
    expect(defaultKind(pt('i:ceph|problem|skeletal|class i skeletal', 'Class I skeletal', 'Skeletal'), { sp, item: { kind: 'tool', neutral: true } })).toBe('finding');
    expect(defaultKind(pt('i:ceph|problem|skeletal|class ii skeletal', 'Class II skeletal', 'Skeletal'), { sp, item: { kind: 'tool' } })).toBe('problem');
  });
  it('1b. a tool item stays a problem when its words are in a neutral list but the reading was not normal (the reading decides, not the words)', () => {
    expect(defaultKind(pt('i:orthoAnalysis|x', 'Straight profile', 'Soft tissue'), { sp, item: { kind: 'tool' } })).toBe('problem');
  });
  it('2. a typed or preset chip in its column\'s neutral list is a finding (any case, an old wording counts)', () => {
    expect(defaultKind(pt('c:straight profile', 'Straight profile', 'Soft tissue'), { sp })).toBe('finding');
    expect(defaultKind(pt('c:competent lips', 'COMPETENT LIPS', 'Soft tissue'), { sp })).toBe('finding');
    expect(defaultKind(pt('c:convex profile', 'Convex profile', 'Soft tissue'), { sp })).toBe('problem');
  });
  it('2b. the words count only in the column that lists them; a point with no column looks in every column\'s list', () => {
    expect(defaultKind(pt('c:straight profile', 'Straight profile', 'Dental'), { sp })).toBe('problem');
    expect(defaultKind(pt('c:straight profile', 'Straight profile'), { sp })).toBe('finding');
    expect(defaultKind(pt('c:spacing', 'Spacing'), { sp })).toBe('problem');
  });
  it('3. a tooth-chart item is a problem (also with no item at hand)', () => {
    expect(defaultKind(pt('i:teeth|caries.deep', 'Caries · deep: 16'), { sp, item: { kind: 'tooth' } })).toBe('problem');
    expect(defaultKind(pt('i:teeth|caries.deep', 'Caries · deep: 16'), { sp })).toBe('problem');
  });
  it('4. everything else is a problem; a specialty with no neutral list guesses problem for all', () => {
    expect(defaultKind(pt('c:crowding', 'Crowding', 'Dental'), { sp })).toBe('problem');
    expect(defaultKind(pt('c:straight profile', 'Straight profile', 'Soft tissue'), { sp: { problem: [{ label: 'Soft tissue', presets: ['Straight profile'] }] } })).toBe('problem');
  });
  it('neutralWords is alias-aware, lower case, and per column when asked', () => {
    expect([...neutralWords(sp)].sort()).toEqual(['competent lips', 'straight profile']);
    expect([...neutralWords(sp, 'dental')]).toEqual([]);
  });
});

describe('diagnosisPoints carry kind and kindBy', () => {
  beforeEach(() => void openCase('ortho'));
  const points = () => diagnosisPoints(current(), getSpecialty('ortho'), treeFor(current()), 'en');

  it('a typed "Straight profile" is a finding by the app\'s guess; a typed abnormal chip and a tooth item are problems', () => {
    useEditor.getState().update((d) => {
      d.problem['3'] = [{ text: 'Straight profile', hl: false }, { text: 'Convex profile', hl: false }];
    });
    writeTool('teeth', chartOf({ '36': ['missing'] }));
    const by = Object.fromEntries(points().map((p) => [p.text, [p.kind, p.kindBy]]));
    expect(by['Straight profile']).toEqual(['finding', 'app']);
    expect(by['Convex profile']).toEqual(['problem', 'app']);
    expect(by['Missing: 36']).toEqual(['problem', 'app']);
  });

  it('a normal ceph reading writes a finding; an abnormal one writes a problem', () => {
    writeTool('ceph', { formatVersion: 1, sna: 82, snb: 80 });
    expect(points().find((p) => p.text === 'Class I skeletal')).toMatchObject({ kind: 'finding', kindBy: 'app' });
    writeTool('ceph', { formatVersion: 1, sna: 86, snb: 79 });
    expect(points().find((p) => p.text === 'Class II skeletal')).toMatchObject({ kind: 'problem', kindBy: 'app' });
  });

  it('the dentist\'s flip wins over the guess and says so, in both directions', () => {
    useEditor.getState().update((d) => {
      d.problem['3'] = [{ text: 'Straight profile', hl: false }, { text: 'Convex profile', hl: false }];
    });
    useEditor.getState().update((d) => {
      d.pointKinds = setPointKind(setPointKind(d.pointKinds, 'c:straight profile', 'p'), 'c:convex profile', 'f');
    });
    const by = Object.fromEntries(points().map((p) => [p.text, [p.kind, p.kindBy]]));
    expect(by['Straight profile']).toEqual(['problem', 'you']);
    expect(by['Convex profile']).toEqual(['finding', 'you']);
  });

  it('a tooth item the dentist flipped is a finding', () => {
    writeTool('teeth', chartOf({ '36': ['missing'] }));
    useEditor.getState().update((d) => {
      d.pointKinds = setPointKind(d.pointKinds, 'i:teeth|missing', 'f');
    });
    expect(points().find((p) => p.key === 'i:teeth|missing')).toMatchObject({ kind: 'finding', kindBy: 'you' });
  });
});
