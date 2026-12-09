import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext } from '../context';
import { fakeThumbs, fixtureCase, stepPhotoCase } from '../preview/fixtures';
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

describe('the case documentation of the web page is one small heading per photo category', () => {
  it('names each category once, in the order of the specialty, with its pictures under it, and every picture carries its place in the viewer', async () => {
    const f = fixtureCase('ortho');
    f.photos[2]!.category = f.photos[1]!.category; // two pictures in the second category
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    const page = await buildInteractiveHtml(ctx);
    const doc = new DOMParser().parseFromString(page, 'text/html');
    const grid = doc.querySelector('section.gal .grid')!;
    const rows = [...grid.children].map((c) => (c.tagName === 'H4' ? `# ${c.textContent}` : `${c.getAttribute('data-lbc')} ${c.getAttribute('data-lb')}`));
    expect(rows).toEqual([
      '# Extraoral (face)',
      'Extraoral (face) 0',
      '# Intraoral',
      'Intraoral 1',
      'Intraoral 2',
      '# Cephalometric (lateral)',
      'Cephalometric (lateral) 3',
      '# Tracing / superimposition',
      'Tracing / superimposition 4',
    ]);
    // the hero is the first picture's second place and the cover strip the second's: the same numbers
    expect(doc.querySelector('.hero-img img')!.getAttribute('data-lb')).toBe('0');
    expect(doc.querySelector('.hs')!.getAttribute('data-lb')).toBe('1');
    expect(doc.querySelector('.hs')!.getAttribute('data-lbc')).toBe('Intraoral');
    // a heading is a heading of the page's own kind, not a caption: the cards keep their captions
    expect(grid.querySelectorAll('h4.galcat').length).toBe(4);
    expect(grid.querySelectorAll('figcaption').length).toBe(5);
    // the other galleries (one category each, titled by it) have no heading of their own
    expect(doc.querySelectorAll('h4.galcat').length).toBe(4);
  });

  it('every picture is still written once, and the headings are in the Arabic page too', async () => {
    const f = fixtureCase('ortho', { lang: 'ar' });
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    const page = await buildInteractiveHtml(ctx);
    for (const p of f.photos) expect(page.split(`blob:thumb-${p.id}`).length - 1, p.id).toBe(1);
    const doc = new DOMParser().parseFromString(page, 'text/html');
    const heads = [...doc.querySelectorAll('section.gal .grid h4.galcat')].map((h) => h.textContent);
    expect(heads.length).toBe(5);
    expect(heads.every((h) => /[\u0600-\u06FF]/.test(h ?? ''))).toBe(true);
  });
});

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
