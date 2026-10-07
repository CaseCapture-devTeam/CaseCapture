import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext } from '../context';
import { fakeThumbs, stepPhotoCase } from '../preview/fixtures';
import { buildInteractiveHtml } from './index';

const namesOf = async (specialty: string, o: { highlights?: boolean; hidden?: string[] } = {}) => {
  const f = stepPhotoCase(specialty, { plan: ['ba', 'd'], stages: 3, steps: 3, loose: 2 });
  // pictures in the "during" and the "final" categories of the specialty, so both records print
  const during = f.sp.photoCats.find((x) => x.kind === 'during')!.id;
  const final = f.sp.photoCats.find((x) => x.kind === 'final')!.id;
  f.photos.push(
    ...['d1', 'f1'].map((id, i) => ({ ...f.photos[0]!, id, name: `${id}.jpg`, category: i ? final : during, order: 90 + i })),
  );
  f.c.slides.hidden = o.hidden ?? [];
  const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
  const page = await buildInteractiveHtml(ctx, { highlights: o.highlights });
  return { page, names: [...page.matchAll(/<section class="sec [^"]*" data-name="([^"]*)"/g)].map((m) => m[1]!), ctx };
};
const treatmentPart = (names: string[], labels: string[]) => names.filter((n) => labels.includes(n));

describe('the web page prints the photos in the order the treatment happened', () => {
  it('a cosmetic case: Before, the treatment with its photos by step, the other treatment photos, After', async () => {
    const { names } = await namesOf('cosmetic');
    const part = treatmentPart(names, ['Before', 'Treatment journey', 'Treatment photos by step', 'Treatment photos', 'After']);
    expect(part[0]).toBe('Before');
    expect(part.at(-1)).toBe('After');
    expect(part).toContain('Treatment photos');
    expect(names.indexOf('Before')).toBeLessThan(names.indexOf('Treatment photos'));
    expect(names.indexOf('Treatment photos')).toBeLessThan(names.indexOf('After'));
    // the step galleries sit between the two records, the records are still distinct sections
    const stepAt = names.findIndex((n) => n === 'Treatment journey' || n === 'Treatment steps');
    expect(names.indexOf('Before')).toBeLessThan(stepAt);
    expect(stepAt).toBeLessThan(names.indexOf('Treatment photos'));
  });

  it('the two photo records are titled by their own names, with no lead-in word ("Before", not "During Before")', async () => {
    const { page } = await namesOf('cosmetic');
    const titles = [...page.matchAll(/<h2 class="stitle[^"]*">([\s\S]*?)<\/h2>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    expect(titles).toContain('Before');
    expect(titles).toContain('After');
    expect(titles.some((t) => /^During\s+Before/.test(t) || /^The\s+After/.test(t))).toBe(false);
    // a specialty that names them otherwise keeps its names too
    const perio = await namesOf('perio');
    const perioTitles = [...perio.page.matchAll(/<h2 class="stitle[^"]*">([\s\S]*?)<\/h2>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    expect(perioTitles).toContain('During therapy');
    expect(perioTitles.some((t) => /^During\s+During/.test(t))).toBe(false);
  });

  it('every picture is still printed once, behind the lightbox (the single copy of its data)', async () => {
    const { page } = await namesOf('cosmetic');
    for (const id of ['blob:thumb-loose0', 'blob:thumb-loose1', 'blob:thumb-d1', 'blob:thumb-f1']) {
      expect(page.split(id).length - 1, id).toBe(1);
    }
  });

  it('hidden slides stay hidden, and the shared highlights page keeps no gallery', async () => {
    const hidden = await namesOf('cosmetic', { hidden: ['record:during'] });
    expect(hidden.names).not.toContain('Before');
    const hl = await namesOf('cosmetic', { highlights: true });
    expect(hl.names).not.toContain('Treatment photos');
    expect(hl.names).not.toContain('After');
  });
});
