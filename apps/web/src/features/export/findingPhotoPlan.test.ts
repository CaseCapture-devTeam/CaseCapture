import { describe, expect, it } from 'vitest';
import { buildPreviewContext, diagnosisBucketOf, galleryPhotos, type DeckContext } from './context';
import { FP_BOX, FP_CELL_W, FP_COLS, FP_MAX_ROWS, findingGroups, hasFindingPhotos, planFindingPhotos } from './findingPhotoPlan';
import { findingPhotoCase, fixtureCase, type FindingPhotoFixtureOptions } from './preview/fixtures';
import { diagnosisPoints } from '@/features/cases/diagnosisPoints';
import { addPointPhoto, unlinkPointPhoto } from '@/features/cases/pointPhotos';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';

const ctxOf = (o: FindingPhotoFixtureOptions = {}, mutate?: (f: ReturnType<typeof findingPhotoCase>) => void): DeckContext => {
  const f = findingPhotoCase('ortho', o);
  mutate?.(f);
  return buildPreviewContext(f.c, f.sp, f.photos);
};
const pics = (page: { blocks: { rows: unknown[][] }[] }) => page.blocks.reduce((n, b) => n + b.rows.reduce((m, r) => m + r.length, 0), 0);

describe('the findings that have pictures, as the context holds them', () => {
  it('lists only findings with a picture in the file, in the diagnosis words, key findings first', () => {
    // the diagnosis lists the tooth chart\'s findings first; "Deep bite" and "Crowding" are key findings, so they go first on the slide
    const f = findingPhotoCase('ortho');
    const pts = diagnosisPoints(f.c, f.sp, treeFor(f.c));
    const iDeep = pts.findIndex((p) => p.text === 'Deep bite');
    const iCaries = pts.findIndex((p) => p.text === 'Caries: 16');
    expect(iDeep).toBeGreaterThan(iCaries);
    const plan = pts.map((_p, i) => (i === iCaries || i === iDeep ? 1 : 0));
    const ctx = ctxOf({ plan });
    expect(ctx.findings!.map((x) => [x.text, x.isKey])).toEqual([['Deep bite', true], ['Caries: 16', false]]);
  });

  it('speaks the deck\'s language (the diagnosis writes its words in it) and names a tooth in the case\'s numbering', () => {
    const ar = ctxOf({ lang: 'ar', plan: [1], tooth: '18' });
    expect(ar.findings![0]!.text).toMatch(/[؀-ۿ]/);
    expect(ar.findings![0]!.photos[0]!.tooth).toBe('18');
    // a Universal-numbered chart says the tooth the way the chart does: FDI 18 is 1
    const uni = ctxOf({ plan: [1], tooth: '18' }, (f) => {
      f.c.widgets = { ...f.c.widgets, teeth: { ...(f.c.widgets.teeth as object), system: 'Universal' } };
    });
    expect(uni.findings![0]!.photos[0]!.tooth).toBe('1');
  });

  it('drops a dead link: a photo that is gone, or put in "Don\'t use", is not shown, and a finding left with none is not listed', () => {
    const gone = ctxOf({ plan: [2, 1] }, (f) => {
      f.photos = f.photos.filter((p) => p.id !== 'fp0' && p.id !== 'fp1');
    });
    expect(gone.findings!.map((x) => x.photos.map((p) => p.id))).toEqual([['fp2']]);
    const unused = ctxOf({ plan: [2] }, (f) => {
      f.photos.find((p) => p.id === 'fp1')!.category = 'unused';
    });
    expect(unused.findings![0]!.photos.map((p) => p.id)).toEqual(['fp0']);
    const none = ctxOf({ plan: [1] }, (f) => {
      f.photos = f.photos.filter((p) => p.id !== 'fp0');
    });
    expect(none.findings).toBeUndefined();
    expect(hasFindingPhotos(none)).toBe(false);
  });

  it('a case that links no picture has no findings field at all (its context is what it was)', () => {
    const f = fixtureCase('ortho');
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect('findings' in ctx).toBe(false);
    expect(planFindingPhotos(ctx)).toEqual([]);
    expect(hasFindingPhotos(ctx)).toBe(false);
  });

  it('never carries the patient\'s name or the picture\'s file name', () => {
    const ctx = ctxOf({ plan: [3, 2], tooth: '16' });
    const text = JSON.stringify(ctx.findings) + JSON.stringify(planFindingPhotos(ctx).map((p) => p.blocks.map((b) => [b.text, b.teeth, b.rows.map((r) => r.map((c) => c.caption))])));
    expect(text).not.toContain(ctx.c.patient.name);
    expect(text).not.toContain('finding-fp');
  });
});

describe('the planner of the findings slides', () => {
  it('makes no page for no picture, one page for one', () => {
    expect(planFindingPhotos(ctxOf({ plan: [] }))).toEqual([]);
    const one = planFindingPhotos(ctxOf({ plan: [1] }));
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ index: 1, count: 1, rowCount: 1, pictures: 1 });
    expect(one[0]!.rowH).toBeLessThanOrEqual(FP_BOX.rowMax);
  });

  it('puts up to three pictures in a row and a finding with more pictures takes more rows', () => {
    const [page] = planFindingPhotos(ctxOf({ plan: [7] }));
    expect(page!.blocks).toHaveLength(1);
    expect(page!.blocks[0]!.rows.map((r) => r.length)).toEqual([3, 3, 1]);
  });

  it('holds at most three rows a slide, keeps a finding whole, and fills the rows the slide has', () => {
    const pages = planFindingPhotos(ctxOf({ plan: [2, 4, 1, 5, 1] }));
    for (const p of pages) {
      expect(p.rowCount).toBeLessThanOrEqual(FP_MAX_ROWS);
      for (const b of p.blocks) for (const r of b.rows) expect(r.length).toBeLessThanOrEqual(FP_COLS);
      const avail = FP_BOX.bottom - FP_BOX.y;
      expect(p.rowCount * p.rowH + FP_BOX.gap * (p.blocks.length - 1)).toBeLessThanOrEqual(avail + 1e-9);
    }
    // 13 pictures of 5 findings: no finding of up to three rows is cut across two slides
    const seen = new Map<string, number>();
    for (const p of pages) for (const b of p.blocks) seen.set(b.key, (seen.get(b.key) ?? 0) + 1);
    expect([...seen.values()].every((n) => n === 1)).toBe(true);
    expect(pages.reduce((n, p) => n + pics(p), 0)).toBe(13);
    expect(pages.map((p) => p.count)).toEqual(pages.map(() => pages.length));
    expect(pages.map((p) => p.index)).toEqual(pages.map((_p, i) => i + 1));
  });

  it('thirteen pictures of one finding: five rows, shared evenly over two slides (3 + 2), the finding\'s words on both', () => {
    const pages = planFindingPhotos(ctxOf({ plan: [13] }));
    expect(pages.map((p) => p.rowCount)).toEqual([3, 2]);
    expect(pages.map(pics)).toEqual([9, 4]);
    expect(pages[1]!.blocks[0]!.text).toBe(pages[0]!.blocks[0]!.text);
  });

  it('six pictures spread over six findings: three rows of one a slide, two slides', () => {
    const pages = planFindingPhotos(ctxOf({ plan: [1, 1, 1, 1, 1, 1] }));
    expect(pages.map((p) => p.rowCount)).toEqual([3, 3]);
  });

  it('shares the findings evenly over the slides rather than leaving a nearly empty last one', () => {
    // 4 findings of one row: greedy packing would be 3 + 1; evenly it is 2 + 2
    const pages = planFindingPhotos(ctxOf({ plan: [1, 1, 1, 1] }));
    expect(pages.map((p) => p.rowCount)).toEqual([2, 2]);
  });

  it('puts key findings first and keeps the others in the diagnosis order', () => {
    const f = findingPhotoCase('ortho');
    const pts = diagnosisPoints(f.c, f.sp, treeFor(f.c));
    const idx = ['Deep bite', 'Caries: 16', 'Crowding', 'Root canal: 26'].map((t) => pts.findIndex((p) => p.text === t));
    const plan = pts.map((_p, i) => (idx.includes(i) ? 1 : 0));
    const groups = findingGroups(ctxOf({ plan }));
    // key: Deep bite, Crowding (diagnosis order) then the tooth chart\'s findings in theirs
    expect(groups.map((g) => g.text)).toEqual(['Deep bite', 'Crowding', 'Caries: 16', 'Root canal: 26']);
  });

  it('a picture linked to two findings is under each of them (and its bytes are one photo)', () => {
    const ctx = ctxOf({ plan: [1, 1], shared: true });
    const groups = findingGroups(ctx);
    expect(groups.map((g) => g.cells.map((c) => c.photo.id))).toEqual([['fp0'], ['fp0', 'fp1']]);
    const shown = planFindingPhotos(ctx).flatMap((p) => p.blocks.flatMap((b) => b.rows.flat().map((c) => c.photo.id)));
    expect(shown.filter((id) => id === 'fp0')).toHaveLength(2);
    // both cells hold the very same photo record, so a format that can share bytes can
    const cells = planFindingPhotos(ctx).flatMap((p) => p.blocks.flatMap((b) => b.rows.flat()));
    expect(cells.filter((c) => c.photo.id === 'fp0').every((c) => c.photo === ctx.photos.find((p) => p.id === 'fp0'))).toBe(true);
  });

  it('a caption names the tooth only when the dentist said which; a long finding is cut to the lines its card has', () => {
    const l = findingPhotoCase('ortho', { plan: [], long: true });
    const long = diagnosisPoints(l.c, l.sp, treeFor(l.c)).find((p) => p.text.startsWith('Generalised'))!;
    l.c.pointPhotos = addPointPhoto(addPointPhoto(undefined, long.key, 'fpx', '18'), long.key, 'fpy');
    for (const id of ['fpx', 'fpy']) l.photos.push({ ...l.photos[0]!, id, category: 'diagnosis', order: 99 });
    const [page] = planFindingPhotos(buildPreviewContext(l.c, l.sp, l.photos));
    const block = page!.blocks[0]!;
    expect(block.text.endsWith('…')).toBe(true);
    expect([...block.text].length).toBeLessThan([...long.text].length);
    expect(block.rows[0]!.map((c) => c.caption)).toEqual(['Tooth 18', '']);
    expect(FP_CELL_W).toBeGreaterThan(2);
  });

  it('the patient-friendly deck has none of it', () => {
    const ctx = ctxOf({ plan: [2] }, (f) => {
      f.c.output.style = 'patient' as never;
    });
    expect(planFindingPhotos(ctx)).toEqual([]);
    expect(hasFindingPhotos(ctx)).toBe(false);
  });
});

describe('the "Diagnosis photos" bucket and the findings part never show a picture twice or drop one', () => {
  const idsOf = (list: { id: string }[]) => list.map((p) => p.id).sort();

  it('a bucket picture that is linked to a finding is shown with the finding, not in the plain gallery', () => {
    const ctx = ctxOf({ plan: [2], loose: 0 });
    expect(diagnosisBucketOf(ctx)).toEqual([]);
    expect(galleryPhotos(ctx, 'diagnosis')).toEqual([]);
  });

  it('a bucket picture whose link was taken off goes to the "Diagnosis photos" gallery; nothing is dropped', () => {
    const ctx = ctxOf({ plan: [2], loose: 2 }, (f) => {
      f.c.pointPhotos = unlinkPointPhoto(f.c.pointPhotos, 'fp1');
    });
    expect(idsOf(diagnosisBucketOf(ctx))).toEqual(['fl0', 'fl1', 'fp1']);
    const shown = [...planFindingPhotos(ctx).flatMap((p) => p.blocks.flatMap((b) => b.rows.flat().map((c) => c.photo.id))), ...galleryPhotos(ctx, 'diagnosis').map((p) => p.id)];
    expect(idsOf(shown.map((id) => ({ id })))).toEqual(['fl0', 'fl1', 'fp0', 'fp1']);
    expect(new Set(shown).size).toBe(shown.length);
  });

  it('a link to a finding that no longer exists leaves the picture in the gallery', () => {
    const ctx = ctxOf({ plan: [1] }, (f) => {
      f.c.pointPhotos = addPointPhoto(unlinkPointPhoto(f.c.pointPhotos, 'fp0'), 'c:no longer written', 'fp0');
    });
    expect(ctx.findings).toBeUndefined();
    expect(idsOf(diagnosisBucketOf(ctx))).toEqual(['fp0']);
  });

  it('a picture of another category that is linked stays in its own gallery and is also under its finding', () => {
    const ctx = ctxOf({ plan: [2], category: 'own' });
    const own = ctx.photos.find((p) => p.id === 'fp0')!.category;
    expect(own).not.toBe('diagnosis');
    expect(galleryPhotos(ctx, own).map((p) => p.id)).toEqual(expect.arrayContaining(['fp0', 'fp1']));
    expect(planFindingPhotos(ctx).flatMap((p) => p.blocks.flatMap((b) => b.rows.flat().map((c) => c.photo.id)))).toEqual(['fp0', 'fp1']);
  });

  it('a context that knows no findings (an old one) shows the whole bucket, as it did', () => {
    const f = findingPhotoCase('ortho', { plan: [2], loose: 1 });
    const ctx = buildPreviewContext({ ...f.c, pointPhotos: undefined }, f.sp, f.photos);
    expect(idsOf(galleryPhotos(ctx, 'diagnosis'))).toEqual(['fl0', 'fp0', 'fp1']);
  });
});
