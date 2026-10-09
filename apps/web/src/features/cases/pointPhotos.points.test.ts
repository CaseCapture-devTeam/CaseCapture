import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { closeUserDb, openUserDb } from '@/storage/db';
import { chartOf, current, openCase, writeTool } from './cycle/cycle.testkit';
import { diagnosisPoints, pointOfText } from './diagnosisPoints';
import { addPointPhoto, pointKeyOfChip } from './pointPhotos';

vi.setConfig({ testTimeout: 20000 });

beforeAll(async () => {
  await openUserDb('point-photos-points-test');
});
afterAll(() => closeUserDb());

const pointsOf = (opts: Parameters<typeof diagnosisPoints>[4] = {}) => {
  const c = current();
  return diagnosisPoints(c, getSpecialty(c.specialty), treeFor(c), 'en', opts);
};
const link = (key: string, id: string, t?: string) =>
  useEditor.getState().update((d) => {
    d.pointPhotos = addPointPhoto(d.pointPhotos, key, id, t);
  });

describe('diagnosisPoints', () => {
  beforeEach(() => void openCase('prostho'));

  it('is empty for a case with nothing in its diagnosis', () => {
    expect(pointsOf()).toEqual([]);
  });

  it('lists the record items in the order the records give them, with their teeth, key star and column', () => {
    writeTool('teeth', chartOf({ '36': ['missing'], '16': ['caries.deep'] }));
    const pts = pointsOf();
    expect(pts.map((p) => p.key)).toEqual(['i:teeth|missing', 'i:teeth|caries.deep']);
    expect(pts.map((p) => p.text)).toEqual(['Missing: 36', 'Caries · deep: 16']);
    expect(pts.map((p) => p.teeth)).toEqual([['36'], ['16']]);
    expect(pts.map((p) => p.isKey)).toEqual([true, true]);
    expect(pts.map((p) => p.column)).toEqual(['Missing / failing teeth', 'Findings']);
  });

  it('a record keeps its point when its chip is rewritten for new teeth', () => {
    writeTool('teeth', chartOf({ '16': ['caries.deep'] }));
    link('i:teeth|caries.deep', 'a1', '16');
    writeTool('teeth', { ...(current().widgets.teeth as object), ...chartOf({ '16': ['caries.deep'], '26': ['caries.deep'] }) });
    const pt = pointsOf()[0]!;
    expect(pt.text).toBe('Caries · deep: 16, 26');
    expect(pt.teeth).toEqual(['16', '26']);
    expect(pt.photos).toEqual([{ id: 'a1', t: '16' }]);
  });

  it('then lists what the dentist typed: key findings first, then problem chips, the same words once', () => {
    writeTool('teeth', chartOf({ '36': ['missing'] }));
    useEditor.getState().update((d) => {
      d.findings = [...d.findings, { text: 'Bruxism', flag: false }];
      d.problem['1'] = [{ text: 'Bruxism', hl: false }, { text: 'Poor hygiene', hl: false }];
    });
    const pts = pointsOf();
    expect(pts.map((p) => p.key)).toEqual(['i:teeth|missing', pointKeyOfChip('Bruxism'), pointKeyOfChip('Poor hygiene')]);
    expect(pts[1]).toMatchObject({ text: 'Bruxism', isKey: true, column: 'Occlusion & function', teeth: [] });
    expect(pts[2]).toMatchObject({ isKey: false, column: 'Occlusion & function' });
  });

  it('the same point shown in both lists has the same photos', () => {
    useEditor.getState().update((d) => {
      d.findings = [{ text: 'Bruxism', flag: false }];
      d.problem['1'] = [{ text: 'bruxism', hl: false }];
    });
    link(pointKeyOfChip('Bruxism'), 'a1');
    const pts = pointsOf();
    expect(pts).toHaveLength(1);
    expect(pts[0]!.photos).toEqual([{ id: 'a1' }]);
    expect(pointOfText(pts, 'BRUXISM')).toBe(pts[0]);
  });

  it('respects the memory of what the dentist took out: a deleted chip is not a point any more', () => {
    writeTool('teeth', chartOf({ '36': ['missing'], '16': ['caries.deep'] }));
    useEditor.getState().update((d) => {
      d.problem['0'] = [];
      d.findings = d.findings.filter((f) => f.text !== 'Missing: 36');
    });
    writeTool('teeth', { ...(current().widgets.teeth as object), ...chartOf({ '36': ['missing'], '16': ['caries.deep'] }) });
    expect(pointsOf().map((p) => p.key)).toEqual(['i:teeth|caries.deep']);
  });

  it('keeps the links of a point that is gone, and the point (and its photos) returns with it', () => {
    writeTool('teeth', chartOf({ '36': ['missing'] }));
    link('i:teeth|missing', 'a1');
    writeTool('teeth', chartOf({}));
    expect(pointsOf()).toEqual([]);
    expect(current().pointPhotos!.points['i:teeth|missing']).toEqual([{ id: 'a1' }]);
    writeTool('teeth', chartOf({ '36': ['missing'] }));
    expect(pointsOf()[0]!.photos).toEqual([{ id: 'a1' }]);
  });

  it('does not return a link to a photo that is gone when it is told which photos exist, and keeps the link stored', () => {
    writeTool('teeth', chartOf({ '36': ['missing'] }));
    link('i:teeth|missing', 'a1');
    link('i:teeth|missing', 'gone');
    expect(pointsOf({ photoIds: new Set(['a1']) })[0]!.photos).toEqual([{ id: 'a1' }]);
    expect(pointsOf()[0]!.photos).toEqual([{ id: 'a1' }, { id: 'gone' }]);
    expect(current().pointPhotos!.points['i:teeth|missing']).toHaveLength(2);
  });

  it('reads a damaged stored value as no photos', () => {
    writeTool('teeth', chartOf({ '36': ['missing'] }));
    useEditor.getState().update((d) => {
      (d as unknown as { pointPhotos: unknown }).pointPhotos = { v: 3, points: 'x' };
    });
    expect(pointsOf()[0]!.photos).toEqual([]);
  });

  it('uses the items it is given instead of working them out again', () => {
    writeTool('teeth', chartOf({ '36': ['missing'] }));
    // with no items the chips are plain typed words (a point each)
    expect(pointsOf({ items: [] }).map((p) => p.key)).toEqual([pointKeyOfChip('Missing: 36')]);
  });
});
