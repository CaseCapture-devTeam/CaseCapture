import { describe, expect, it } from 'vitest';
import { buildPreviewContext } from './context';
import { findingPhotoCase, type Fixture } from './preview/fixtures';

const K = (id: string) => `i:teeth|${id}`;

/** The ortho fixture with caries on 16 and 26 chosen one by one (no groups), and three pictures in the case. */
function perTooth(points: Record<string, Array<{ id: string; t?: string }>>): Fixture {
  const f = findingPhotoCase('ortho', { plan: [] });
  f.c.widgets = { ...f.c.widgets, teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries'] }, '26': { status: ['caries'] } } } };
  for (const id of ['fp0', 'fp1', 'fp2']) {
    f.photos.push({ id, caseId: f.c.id, name: `${id}.jpg`, category: 'diagnosis', order: f.photos.length, cover: false, w: 1200, h: 1600, blob: new Blob(['full']), thumb: new Blob(['thumb']), mime: 'image/jpeg', createdAt: 1 });
  }
  f.c.pointPhotos = { v: 1, points };
  return f;
}
const findings = (f: Fixture) => buildPreviewContext(f.c, f.sp, f.photos).findings?.map((x) => [x.text, x.photos.map((p) => p.id + (p.tooth ? `@${p.tooth}` : ''))]);

describe('"Findings in pictures" for teeth chosen one by one', () => {
  it('each tooth is a finding of its own with its own pictures', () => {
    const f = perTooth({ [K('caries@16')]: [{ id: 'fp0' }], [K('caries@26')]: [{ id: 'fp1' }, { id: 'fp2' }] });
    expect(findings(f)).toEqual([
      ['Caries: 16', ['fp0']],
      ['Caries: 26', ['fp1', 'fp2']],
    ]);
  });

  it('an older case (its pictures on the option\'s one row) is read row by row: a picture of a tooth under that tooth, a picture of none under the first', () => {
    const f = perTooth({ [K('caries')]: [{ id: 'fp0', t: '26' }, { id: 'fp1' }] });
    expect(findings(f)).toEqual([
      ['Caries: 16', ['fp1']],
      ['Caries: 26', ['fp0@26']],
    ]);
  });
});
