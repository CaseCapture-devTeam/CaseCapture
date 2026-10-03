import { describe, expect, it, vi } from 'vitest';
import { scanImagesForPatient, type RegionRenderer, type ScanDeps } from './ocr';
import { pageFromTesseract, pageFromText, type OcrPage, type OcrSession } from './ocrSession';
import type { OcrRegion, RenderOptions } from './ocrImage';

const now = new Date('2026-10-03T00:00:00Z');

interface Call {
  image: number;
  region: OcrRegion;
  opts: RenderOptions;
  layout: string;
  langs: string;
}

/** A scripted reader: what it "sees" depends on image index, region and language set. */
function fakeDeps(script: (c: Call) => OcrPage | string | Error | null) {
  const calls: Call[] = [];
  let langs = 'eng';
  const session: OcrSession = {
    recognize: vi.fn(async (blob: Blob, layout = 'sparse') => {
      const meta = JSON.parse(await blob.text()) as Pick<Call, 'image' | 'region' | 'opts'>;
      const call: Call = { ...meta, layout, langs };
      calls.push(call);
      const out = script(call);
      if (out instanceof Error) throw out;
      if (!out) return pageFromText('');
      return typeof out === 'string' ? pageFromText(out, 90) : out;
    }),
    useLanguages: vi.fn(async (l: string) => {
      langs = l;
    }),
    close: vi.fn(async () => undefined),
  };
  const open = vi.fn(async (image: Blob): Promise<RegionRenderer> => {
    const idx = Number(await image.text());
    return {
      render: async (region, opts) => ({ blob: new Blob([JSON.stringify({ image: idx, region, opts })]), inverted: false }),
      close: () => undefined,
    };
  });
  const deps: ScanDeps = { session, open };
  return { deps, calls, session, open };
}
const imgs = (n: number) => Array.from({ length: n }, (_, i) => new Blob([String(i)]));

describe('scanImagesForPatient', () => {
  it('stops at the first pass that gives a confident name and date, not after all regions', async () => {
    const { deps, calls } = fakeDeps((c) => (c.region === 'top' ? 'Name: John Smith\nDOB: 1985-03-12' : null));
    const r = await scanImagesForPatient(imgs(3), deps, { now });
    expect(r?.patient).toMatchObject({ name: 'John Smith', dob: '12-03-1985' });
    expect(calls).toHaveLength(1);
  });

  it('keeps reading further regions while fields are missing, and combines them', async () => {
    const { deps, calls } = fakeDeps((c) => {
      if (c.region === 'top') return 'Name: John Smith';
      if (c.region === 'corner-tr') return 'DOB: 1985-03-12\nSex: M';
      return null;
    });
    const r = await scanImagesForPatient(imgs(1), deps, { now, arabic: false });
    expect(r?.patient).toMatchObject({ name: 'John Smith', dob: '12-03-1985', gender: 'Male' });
    expect(calls.map((c) => c.region)).toEqual(['top', 'bottom', 'corner-tl', 'corner-tr']);
  });

  it('picks per field the most confident value across regions (first partial match does not win)', async () => {
    const lowName = pageFromTesseract({
      blocks: [{ paragraphs: [{ lines: [{ words: [{ text: 'Name:', confidence: 60 }, { text: 'Jhon', confidence: 35 }, { text: 'Smyth', confidence: 30 }] }] }] }],
    });
    const { deps } = fakeDeps((c) => {
      if (c.region === 'top') return lowName;
      if (c.region === 'bottom') return 'Name: John Smith\nAge: 40Y\nSex: M';
      return null;
    });
    const r = await scanImagesForPatient(imgs(1), deps, { now, arabic: false });
    expect(r?.patient.name).toBe('John Smith');
  });

  it('goes on to the next picture when the first has nothing', async () => {
    const { deps } = fakeDeps((c) => (c.image === 1 && c.region === 'top' ? 'Name: Sara Ali\nAge: 30Y' : null));
    const r = await scanImagesForPatient(imgs(2), deps, { now, arabic: false });
    expect(r?.patient).toMatchObject({ name: 'Sara Ali', age: '30 Y' });
  });

  it('loads Arabic only when English did not give a confident answer', async () => {
    const english = fakeDeps(() => 'Name: John Smith\nAge: 40Y');
    await scanImagesForPatient(imgs(1), english.deps, { now });
    expect(english.session.useLanguages).not.toHaveBeenCalled();

    const arabic = fakeDeps((c) => (c.langs === 'eng+ara' && c.region === 'top' ? 'الاسم: أحمد علي\nالعمر: 34 سنة' : 'garbage'));
    const r = await scanImagesForPatient(imgs(1), arabic.deps, { now });
    expect(arabic.session.useLanguages).toHaveBeenCalledWith('eng+ara');
    expect(r?.patient).toMatchObject({ name: 'أحمد علي', age: '34 Y' });
  });

  it('English only when asked, and survives the Arabic data not loading', async () => {
    const off = fakeDeps(() => null);
    await scanImagesForPatient(imgs(1), off.deps, { now, arabic: false });
    expect(off.session.useLanguages).not.toHaveBeenCalled();

    const offline = fakeDeps((c) => (c.region === 'top' && c.langs === 'eng' ? 'Name: John Smith' : null));
    (offline.session.useLanguages as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('offline'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = await scanImagesForPatient(imgs(1), offline.deps, { now });
    warn.mockRestore();
    expect(r?.patient.name).toBe('John Smith');
  });

  it('when nothing is found at all it retries with the opposite polarity and black-and-white', async () => {
    const { deps, calls } = fakeDeps((c) => (c.opts.binarize && c.opts.invert === 'opposite' ? 'Name: John Smith\nAge: 40Y' : null));
    const r = await scanImagesForPatient(imgs(1), deps, { now, arabic: false });
    expect(r?.patient.name).toBe('John Smith');
    expect(calls[calls.length - 1].opts).toMatchObject({ invert: 'opposite', binarize: true });
  });

  it('returns null when there is nothing, and respects the pass budget', async () => {
    const { deps, calls } = fakeDeps(() => null);
    const r = await scanImagesForPatient(imgs(5), deps, { now, maxPasses: 6 });
    expect(r).toBeNull();
    expect(calls.length).toBeLessThanOrEqual(6);
  });

  it('reports a broken reader instead of "nothing found"', async () => {
    const { deps } = fakeDeps(() => new Error('Failed to fetch'));
    await expect(scanImagesForPatient(imgs(2), deps, { now })).rejects.toThrow('Failed to fetch');
  });

  it('skips a picture that cannot be opened', async () => {
    const { deps, open } = fakeDeps((c) => (c.region === 'top' ? 'Name: Sara Ali\nAge: 30Y' : null));
    open.mockImplementationOnce(async () => {
      throw new Error('bad image');
    });
    const r = await scanImagesForPatient(imgs(2), deps, { now, arabic: false });
    expect(r?.patient.name).toBe('Sara Ali');
  });

  it('uses sparse-text layout for the main passes', async () => {
    const { deps, calls } = fakeDeps((c) => (c.region === 'top' ? 'Name: John Smith\nAge: 40Y' : null));
    await scanImagesForPatient(imgs(1), deps, { now });
    expect(calls[0].layout).toBe('sparse');
    expect(calls[0].opts).toMatchObject({ invert: 'auto' });
  });
});

describe('pageFromTesseract', () => {
  it('flattens blocks into lines with word confidences', () => {
    const p = pageFromTesseract({
      text: 'Name: A B',
      confidence: 80,
      blocks: [{ paragraphs: [{ lines: [{ text: 'Name: A B\n', words: [{ text: 'Name:', confidence: 90 }, { text: 'A', confidence: 50 }, { text: 'B', confidence: 70 }] }] }] }],
    });
    expect(p.lines).toHaveLength(1);
    expect(p.lines[0].text).toBe('Name: A B');
    expect(p.lines[0].confidence).toBeCloseTo(70);
    expect(p.lines[0].words).toHaveLength(3);
  });
  it('falls back to the plain text when there are no blocks', () => {
    const p = pageFromTesseract({ text: 'a\nb', confidence: 61, blocks: null });
    expect(p.lines.map((l) => l.text)).toEqual(['a', 'b']);
    expect(p.lines[0].confidence).toBe(61);
  });
});
