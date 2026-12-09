import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findingPhotoCase, type FindingPhotoFixtureOptions } from '@/features/export/preview/fixtures';
import { buildContext } from '@/features/export/context';
import { buildShareHtml } from './build';

vi.setConfig({ testTimeout: 60000, hookTimeout: 60000 });

// the test environment has no canvas: the picture shrinker is not needed to see which section a page has
vi.mock('@/features/photos/shrink', async (orig) => ({ ...(await orig<typeof import('@/features/photos/shrink')>()), shrinkImage: async () => null }));

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['asset']) })));
});
afterEach(() => vi.unstubAllGlobals());

const ORIGIN = 'https://casecapture.test';
const caseOf = (o: FindingPhotoFixtureOptions, lang: 'en' | 'ar' = 'en') => findingPhotoCase('ortho', { ...o, lang });
const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('the shared page and the findings with pictures', () => {
  for (const lang of ['en', 'ar'] as const) {
    it(`(${lang}) the full page has "Findings in pictures"; the highlights page does not, and carries none of those pictures`, async () => {
      const f = caseOf({ plan: [2, 1] }, lang);
      const full = doc((await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN })).html);
      expect(full.querySelectorAll('section.fpics')).toHaveLength(1);
      expect(full.querySelectorAll('section.fpics figure.card')).toHaveLength(3);
      const hl = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'highlights', origin: ORIGIN });
      expect(doc(hl.html).querySelector('section.fpics')).toBeNull();
      expect(hl.html).not.toContain('fp-item');
    });
  }

  it('hiding the patient keeps the name out of the findings part too', async () => {
    const f = caseOf({ plan: [2, 1], tooth: '16' });
    const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'full', origin: ORIGIN });
    expect(html).toContain('fp-item');
    expect(html).not.toContain(f.c.patient.name);
  });

  it('a hidden slide is not on the shared page either', async () => {
    const f = caseOf({ plan: [2] });
    f.c.slides.hidden = ['findingPhotos'];
    const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN });
    expect(doc(html).querySelector('section.fpics')).toBeNull();
  });

  it('a linked picture that is in the part is not also in the gallery of the page (it is written once)', async () => {
    const f = caseOf({ plan: [2], loose: 1 });
    const ctx = await buildContext(f.c, f.sp, f.photos);
    const linked = ctx.photos.filter((p) => p.id.startsWith('fp'));
    const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN });
    const d = doc(html);
    expect(d.querySelectorAll('section.fpics figure.card')).toHaveLength(linked.length);
    const gallery = [...d.querySelectorAll('section.gal figcaption')].filter((c) => c.textContent === 'Diagnosis photos');
    expect(gallery).toHaveLength(1); // only the loose one
  });
});
