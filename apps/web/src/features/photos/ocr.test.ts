import { isBusy } from '@/app/busy';
import { describe, expect, it, vi } from 'vitest';
import { EngineError, type Engine, type EngineResult, type RecognizeOptions } from '../reader/engine';
import { clampRect, planRender, type RasterSource } from '../reader/raster';
import type { DicomPatientTags, DocPage, ReadDoc, Word } from '../reader/types';
import { isPreTickable, LIMITS, PatientReadError, photoSource, readPatient, type PatientReadResult, type ReadDeps, type ReadSource } from './ocr';
import { pageFromTesseract } from './ocrSession';

const now = new Date('2026-10-03T00:00:00Z');
const H = 28;

// ---- a scripted reader ----------------------------------------------------------------------------------------------------

function ltr(y: number, x: number, text: string, conf = 92): Word[] {
  const out: Word[] = [];
  let cx = x;
  for (const t of text.split(' ').filter(Boolean)) {
    const width = Math.max(8, t.length * H * 0.55);
    out.push({ text: t, conf, x0: cx, y0: y, x1: cx + width, y1: y + H });
    cx += width + H * 0.5;
  }
  return out;
}
const lines = (rows: string[], x = 40, y = 50): Word[] => rows.flatMap((r, i) => ltr(y + i * 44, x, r));

/** Right-to-left lines: the first word of each is the rightmost one, ending at xRight. */
function rtlLines(rows: string[], xRight = 1500, y = 50): Word[] {
  return rows.flatMap((r, i) => {
    let cx = xRight;
    return r.split(' ').map((t) => {
      const width = Math.max(8, t.length * H * 0.55);
      const w: Word = { text: t, conf: 92, x0: cx - width, y0: y + i * 44, x1: cx, y1: y + i * 44 + H };
      cx -= width + H * 0.5;
      return w;
    });
  });
}

interface Call {
  /** Index of the picture (from the blob's text). */
  picture: number;
  langs: string;
  rect: { x: number; y: number; w: number; h: number };
  opposite: boolean;
  bin?: unknown;
  layout?: string;
}
type Script = (c: Call) => Word[] | Error | 'hang';

const W = 1600;
const HGT = 800;

function setup(script: Script, o: { arabicWarm?: () => Promise<void> } = {}) {
  const calls: Call[] = [];
  const warms: string[] = [];
  const rasters: { picture: number; closed: boolean; strips: unknown[] }[] = [];
  const engine: Engine = {
    async recognize(langs, image, opts?: RecognizeOptions): Promise<EngineResult> {
      const meta = JSON.parse(new TextDecoder().decode(image as Uint8Array)) as { picture: number; rect: Call['rect']; scale: number; opposite: boolean; bin?: unknown };
      const call: Call = { picture: meta.picture, langs, rect: meta.rect, opposite: meta.opposite, bin: meta.bin, layout: opts?.layout };
      calls.push(call);
      const out = script(call);
      if (out === 'hang') {
        await new Promise<never>((_, reject) => {
          opts?.signal?.addEventListener('abort', () => reject(new EngineError('aborted')));
        });
      }
      if (out instanceof Error) throw out;
      const words = (out as Word[]).map((w) => ({ ...w, x0: (w.x0 - meta.rect.x) * meta.scale, x1: (w.x1 - meta.rect.x) * meta.scale, y0: (w.y0 - meta.rect.y) * meta.scale, y1: (w.y1 - meta.rect.y) * meta.scale }));
      return { words, lines: [], text: words.map((w) => w.text).join(' '), confidence: 90, ms: 5 };
    },
    async warm(langs) {
      warms.push(langs);
      if (langs.includes('ara') && o.arabicWarm) await o.arabicWarm();
    },
    shutdown: async () => undefined,
    size: () => 0,
  };
  const createRaster = vi.fn(async (blob: Blob): Promise<RasterSource> => {
    const picture = Number(await blob.text());
    const rec = { picture, closed: false, strips: [] as unknown[] };
    rasters.push(rec);
    return fakeRaster(picture, rec);
  });
  const deps: Partial<ReadDeps> = { engine, createRaster };
  return { deps, calls, warms, rasters, createRaster };
}

function fakeRaster(picture: number, rec: { closed: boolean; strips: unknown[] }): RasterSource {
  return {
    width: W,
    height: HGT,
    async render(opts) {
      const plan = planRender(W, HGT, opts);
      const image = new TextEncoder().encode(JSON.stringify({ picture, rect: plan.rect, scale: plan.scale, opposite: opts.prep?.invert === 'opposite', bin: opts.prep?.binarize }));
      return { image, width: plan.width, height: plan.height, rect: plan.rect, scale: plan.scale, rotateDeg: 0 };
    },
    async strip(rect) {
      rec.strips.push(clampRect(rect, W, HGT));
      return new Blob(['strip']);
    },
    close() {
      rec.closed = true;
    },
  };
}

const pics = (n: number): ReadSource[] => Array.from({ length: n }, (_, i) => ({ kind: 'photo', blob: new Blob([String(i)]) }));
const run = (sources: ReadSource[], deps: Partial<ReadDeps>, extra: Parameters<typeof readPatient>[1] = {}) => readPatient(sources, { now, deps, ...extra });
const values = (r: PatientReadResult) => Object.fromEntries(Object.entries(r.fields).map(([k, f]) => [k, f.value]));

const dicomDoc = (tags: DicomPatientTags): ReadDoc => ({ kind: 'dicom', pages: [], tags });
const pdfDoc = (words: Word[]): ReadDoc => ({ kind: 'pdf', pages: [{ width: 1200, height: 1600, words, source: 'pdf-text' } satisfies DocPage] });

describe('readPatient: counts as a long job', () => {
  it('busy while reading, free afterwards, and free after a Cancel too', async () => {
    const s = setup(() => []);
    const pending = run(pics(1), s.deps);
    expect(isBusy()).toBe(true);
    await pending;
    expect(isBusy()).toBe(false);
    const ctl = new AbortController();
    ctl.abort();
    await expect(run(pics(1), s.deps, { signal: ctl.signal })).rejects.toBeInstanceOf(PatientReadError);
    expect(isBusy()).toBe(false);
  });
});

describe('readPatient: sources in order of trust', () => {
  it('a DICOM file answers from its tags and the engine is never started', async () => {
    const s = setup(() => []);
    const open = vi.fn(async () => dicomDoc({ name: 'JANE A DOE', nameRaw: 'DOE^JANE^A', id: 'P-2201', birthDate: '1985-03-12', sex: 'F', age: '039Y', ageYears: 39 }));
    const r = await run([{ kind: 'file', file: new Blob(['x']) }, ...pics(1)], { ...s.deps, open });
    expect(values(r)).toEqual({ name: 'Jane A Doe', dob: '12-03-1985', gender: 'Female', age: '39 Y', fileNo: 'P-2201' });
    expect(s.calls).toHaveLength(0);
    expect(s.createRaster).not.toHaveBeenCalled();
    expect(Object.values(r.fields).every((f) => f.source === 'dicom' && f.labelled && f.flags.length === 0)).toBe(true);
    expect(Object.values(r.fields).every(isPreTickable)).toBe(true);
  });

  it('an anonymised DICOM gives no name, and the picture is then read for the rest', async () => {
    const s = setup((c) => (c.rect.y === 0 ? lines(['Name: John Smith']) : []));
    const open = vi.fn(async () => dicomDoc({ nameRaw: 'ANONYMOUS', birthDate: '1985-03-12' }));
    const r = await run([{ kind: 'file', file: new Blob(['x']) }, ...pics(1)], { ...s.deps, open });
    expect(r.fields.name).toMatchObject({ value: 'John Smith', source: 'picture' });
    expect(r.fields.dob).toMatchObject({ value: '12-03-1985', source: 'dicom' });
  });

  it('a PDF text layer is read by position, with no engine', async () => {
    const s = setup(() => []);
    const open = vi.fn(async () => pdfDoc([...lines(['Patient Name: Omar Hassan', 'Date of Birth: 03/02/1990', 'Sex: Male', 'File No: A-77421'])]));
    const r = await run([{ kind: 'file', file: new Blob(['%PDF']) }], { ...s.deps, open });
    expect(values(r)).toMatchObject({ name: 'Omar Hassan', dob: '03-02-1990', gender: 'Male', fileNo: 'A-77421' });
    expect(r.fields.name?.source).toBe('pdf');
    expect(s.calls).toHaveLength(0);
  });

  it('pasted text: free lines, a table and a DICOM-style line', async () => {
    const s = setup(() => []);
    const a = await run([{ kind: 'text', text: 'Name: Sara Ali\nDOB: 1992-07-21\nSex: F' }], s.deps);
    expect(values(a)).toMatchObject({ name: 'Sara Ali', dob: '21-07-1992', gender: 'Female' });
    expect(a.fields.name?.source).toBe('text');
    const b = await run([{ kind: 'text', text: 'DOE^JOHN M 035Y 19900312' }], s.deps);
    expect(values(b)).toMatchObject({ name: 'John M Doe', age: '35 Y', dob: '12-03-1990' });
    expect(b.fields.name?.labelled).toBe(false);
    expect(isPreTickable(b.fields.name!)).toBe(false);
  });

  it('text sources come before pictures: when they are enough, no picture is read', async () => {
    const s = setup(() => lines(['Name: Someone Else']));
    const r = await run([...pics(1), { kind: 'text', text: 'Name: Sara Ali\nAge: 31Y' }], s.deps);
    expect(r.fields.name?.value).toBe('Sara Ali');
    expect(s.calls).toHaveLength(0);
  });

  it('nothing found is an empty result, not an error', async () => {
    const s = setup(() => []);
    const r = await run(pics(1), s.deps, { maxPassesPerPicture: 3 });
    expect(r.fields).toEqual({});
  });

  it('a file that cannot be opened is an error only when nothing else could be read', async () => {
    const s = setup(() => []);
    const open = vi.fn(async () => {
      throw new Error('bad file');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(run([{ kind: 'file', file: new Blob(['x']) }], { ...s.deps, open })).rejects.toMatchObject({ code: 'unreadable' });
    const ok = await run([{ kind: 'file', file: new Blob(['x']) }, { kind: 'text', text: 'Name: Sara Ali' }], { ...s.deps, open });
    warn.mockRestore();
    expect(ok.fields.name?.value).toBe('Sara Ali');
  });
});

describe('readPatient: pictures', () => {
  it('stops after the first pass that gives a name and a date of birth', async () => {
    const s = setup((c) => (c.rect.y === 0 ? lines(['Name: John A Smith', 'DOB: 12-03-1985', 'Sex: Male', 'ID: 55012']) : []));
    const r = await run(pics(2), s.deps);
    expect(values(r)).toEqual({ name: 'John A Smith', dob: '12-03-1985', gender: 'Male', fileNo: '55012', age: '41 Y' });
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].layout).toBe('sparse');
    expect(r.stats.passes).toBe(1);
    expect(r.fields.age?.flags).toContain('derived');
    expect(r.fields.name).toMatchObject({ source: 'picture', labelled: true });
  });

  it('reads the picture region by region: top band, bottom band, whole picture', async () => {
    const s = setup(() => []);
    await run(pics(1), s.deps, { maxPassesPerPicture: 3 });
    expect(s.calls.map((c) => [c.rect.y === 0, c.rect.h < HGT, c.rect.w === W].join())).toEqual(['true,true,true', 'false,true,true', 'true,false,true']);
  });

  it('puts what was found in different regions together', async () => {
    const s = setup((c) => (c.rect.y === 0 && c.rect.h < HGT ? lines(['Name: John Smith']) : c.rect.y > 0 ? lines(['DOB: 1985-03-12']) : []));
    const r = await run(pics(1), s.deps);
    expect(values(r)).toMatchObject({ name: 'John Smith', dob: '12-03-1985' });
    expect(s.calls.slice(0, 2).map((c) => c.rect.y === 0)).toEqual([true, false]);
  });

  it('good enough but the date of birth or the sex is missing: ONE more look at the same place with the adaptive threshold', async () => {
    const s = setup((c) => (c.rect.y === 0 && c.rect.h < HGT ? lines(['Name: John Smith', 'Age: 40Y']) : []));
    const r = await run(pics(1), s.deps, {});
    expect(r.fields.name?.value).toBe('John Smith');
    // top (good enough), then the same region once more
    expect(s.calls).toHaveLength(2);
    expect(s.calls[1].rect).toEqual(s.calls[0].rect);
    expect(s.calls[1].bin).toBe('adaptive');
    // nothing more when all four are there, or when the picture's passes are used up
    const full = setup((c) => (c.rect.y === 0 && c.rect.h < HGT ? lines(['Name: John Smith', 'Age: 40Y', 'DOB: 1985-03-12', 'Sex: M']) : []));
    await run(pics(1), full.deps);
    expect(full.calls).toHaveLength(1);
    const capped = setup((c) => (c.rect.y === 0 && c.rect.h < HGT ? lines(['Name: John Smith', 'Age: 40Y']) : []));
    await run(pics(1), capped.deps, { maxPassesPerPicture: 1 });
    expect(capped.calls).toHaveLength(1);
  });

  it('gives every picture its share of the passes: the third is not starved', async () => {
    const s = setup((c) => (c.picture === 2 ? lines(['Name: Third Picture', 'Age: 40Y']) : []));
    const r = await run(pics(4), s.deps);
    const per = (n: number) => s.calls.filter((c) => c.picture === n).length;
    expect(per(0)).toBeGreaterThanOrEqual(2);
    expect(per(1)).toBeGreaterThanOrEqual(2);
    expect(r.fields.name?.value).toBe('Third Picture');
    expect(s.calls.length).toBeLessThanOrEqual(LIMITS.overall);
  });

  it('keeps to the budgets: at most 5 passes per picture, 14 in all', async () => {
    const s = setup(() => []);
    await run(pics(1), s.deps);
    expect(s.calls.length).toBeLessThanOrEqual(5);
    const many = setup(() => []);
    await run(pics(9), many.deps);
    expect(many.calls.length).toBeLessThanOrEqual(14);
    const small = setup(() => []);
    await run(pics(3), small.deps, { maxPasses: 4 });
    expect(small.calls.length).toBeLessThanOrEqual(4);
  });

  it('a region that gave almost nothing is read again with the opposite polarity', async () => {
    const s = setup((c) => (c.opposite && c.rect.y === 0 && c.rect.h < HGT ? lines(['Name: John Smith', 'Age: 40Y']) : []));
    const r = await run(pics(1), s.deps);
    expect(r.fields.name?.value).toBe('John Smith');
    expect(s.calls.filter((c) => c.opposite).length).toBeGreaterThan(0);
  });

  it('reads the picture it is given: pass the un-edited copy (orig ?? blob)', async () => {
    const edited = new Blob(['7']);
    const original = new Blob(['3']);
    expect((photoSource({ id: 'p', name: 'x', blob: edited, orig: original }) as { blob: Blob }).blob).toBe(original);
    expect((photoSource({ id: 'p', name: 'x', blob: edited }) as { blob: Blob }).blob).toBe(edited);
    const s = setup((c) => (c.picture === 3 ? lines(['Name: From Original', 'Age: 30Y']) : lines(['Name: From Edited Crop', 'Age: 99Y'])));
    const r = await run([photoSource({ id: 'p', name: 'x', blob: edited, orig: original })], s.deps);
    expect(r.fields.name?.value).toBe('From Original');
    expect(s.createRaster).toHaveBeenCalledTimes(1);
    expect(s.createRaster.mock.calls[0][0]).toBe(original);
  });

  it('hands back the strip of the picture each value was read from, and frees the pixels', async () => {
    const s = setup((c) => (c.rect.y === 0 ? lines(['Name: John Smith', 'Age: 40Y'], 100, 60) : []));
    const r = await run(pics(1), s.deps);
    const where = r.fields.name!.where!;
    expect(where.index).toBe(0);
    expect(where.rect.x).toBeLessThanOrEqual(100);
    expect(where.rect.y).toBeLessThanOrEqual(60);
    expect(where.rect.w).toBeGreaterThan(200);
    expect(where.strip).toBeInstanceOf(Blob);
    expect(s.rasters[0].closed).toBe(true);
  });

  it('unlabelled finds are shown with a flag and never ticked for the dentist', async () => {
    const s = setup((c) => (c.rect.y === 0 ? lines(['DOE^JOHN M 035Y 19900312']) : []));
    const r = await run(pics(1), s.deps);
    expect(values(r)).toMatchObject({ name: 'John M Doe', age: '35 Y', dob: '12-03-1990' });
    for (const f of Object.values(r.fields)) {
      expect(f.flags).toContain('unlabelled');
      expect(isPreTickable(f)).toBe(false);
    }
  });

  it('an ambiguous date is flagged, keeps the other reading, and is learned from another date on the page', async () => {
    const amb = await run(pics(1), setup((c) => (c.rect.y === 0 ? lines(['Name: John Smith', 'DOB: 03/04/1990']) : [])).deps);
    expect(amb.fields.dob).toMatchObject({ value: '03-04-1990', flags: ['ambiguous-date'] });
    expect(amb.fields.dob!.alternatives.map((a) => a.value)).toContain('04-03-1990');
    expect(isPreTickable(amb.fields.dob!)).toBe(false);
    // the second region shows an exam date that can only be month-first
    const s = setup((c) => (c.rect.h < HGT ? (c.rect.y === 0 ? lines(['Name: John Smith', 'DOB: 03/04/1990']) : lines(['Study Date: 03/25/2024'])) : []));
    const learned = await run(pics(1), s.deps, { maxPassesPerPicture: 2 });
    // (the first pass already had name + date: a good answer, so the second region is not read)
    expect(learned.fields.dob?.flags).toContain('ambiguous-date');
    const both = setup((c) => (c.rect.y === 0 && c.rect.h < HGT ? lines(['Name: John Smith', 'DOB: 03/04/1990', 'Study Date: 03/25/2024']) : []));
    const l2 = await run(pics(1), both.deps);
    expect(l2.fields.dob).toMatchObject({ value: '04-03-1990', flags: [] });
  });

  it('an age that cannot go with the date of birth is flagged on both', async () => {
    const s = setup((c) => (c.rect.y === 0 ? lines(['Name: John Smith', 'DOB: 1990-03-12', 'Age: 50Y']) : []));
    const r = await run(pics(1), s.deps);
    expect(r.fields.age?.flags).toContain('conflict');
    expect(r.fields.dob?.flags).toContain('conflict');
    // a picture a year or two old explains an age that is a little lower
    const ok = await run(pics(1), setup((c) => (c.rect.y === 0 ? lines(['Name: John Smith', 'DOB: 1990-03-12', 'Age: 34Y']) : [])).deps);
    expect(ok.fields.age?.flags).toEqual([]);
  });

  it('two different names read equally well are flagged, not decided', async () => {
    const s = setup((c) => (c.rect.y === 0 ? lines(['Name: John Smith', 'Age: 40Y', 'Patient Name: Peter Jones']) : []));
    const r = await run(pics(1), s.deps);
    expect(r.fields.name?.flags).toContain('conflict');
    expect(r.fields.name?.alternatives.length).toBeGreaterThan(0);
  });

  it('the Arabic reader is added when the app language is Arabic', async () => {
    const s = setup(() => rtlLines(['الاسم: أحمد علي', 'العمر: 34 سنة']));
    const r = await run(pics(1), s.deps, { lang: 'ar' });
    expect(s.warms).toContain('eng+ara');
    expect(s.calls[0].langs).toBe('eng+ara');
    expect(r.fields.name?.value).toBeTruthy();
  });
});

describe('readPatient: the Arabic stage', () => {
  const arabic = (c: Call) => (c.langs === 'eng+ara' && c.rect.y === 0 && c.rect.h < HGT ? rtlLines(['الاسم: سارة خالد', 'العمر: 34 سنة']) : []);

  it('is tried when English finds no name, after the first passes, with the Arabic data', async () => {
    const s = setup(arabic);
    const r = await run(pics(1), s.deps);
    expect(s.warms).toContain('eng+ara');
    expect(s.calls.slice(0, 3).every((c) => c.langs === 'eng')).toBe(true);
    expect(s.calls.some((c) => c.langs === 'eng+ara')).toBe(true);
    expect(s.calls.length).toBeLessThanOrEqual(5);
    expect(r.fields.name?.value).toBeTruthy();
  });

  it('is not loaded when English already found the name', async () => {
    const s = setup((c) => (c.rect.y === 0 ? lines(['Name: John Smith']) : []));
    await run(pics(1), s.deps);
    expect(s.warms).not.toContain('eng+ara');
  });

  it('English results stand when the Arabic data cannot be loaded (offline)', async () => {
    const s = setup(() => [], {
      arabicWarm: async () => {
        throw new Error('offline');
      },
    });
    const r = await run(pics(1), s.deps);
    expect(r.stats.arabicUnavailable).toBe(true);
    expect(r.fields).toEqual({});
  });
});

describe('readPatient: cancel, time limit and a broken engine', () => {
  it('Cancel stops at once and says so', async () => {
    const ctl = new AbortController();
    const s = setup((c) => (c.rect.h < HGT && c.rect.y === 0 ? 'hang' : []));
    const p = run(pics(2), s.deps, { signal: ctl.signal });
    await new Promise((r) => setTimeout(r, 20));
    ctl.abort();
    await expect(p).rejects.toMatchObject({ code: 'aborted' });
    expect(s.calls).toHaveLength(1);
  });

  it('an already cancelled call does nothing', async () => {
    const ctl = new AbortController();
    ctl.abort();
    const s = setup(() => []);
    await expect(run(pics(1), s.deps, { signal: ctl.signal })).rejects.toBeInstanceOf(PatientReadError);
    expect(s.calls).toHaveLength(0);
  });

  it('the time limit ends a reading that found nothing with a timeout error', async () => {
    const s = setup(() => 'hang');
    await expect(run(pics(1), s.deps, { timeoutMs: 40 })).rejects.toMatchObject({ code: 'timeout' });
  });

  it('the time limit hands back what was found so far', async () => {
    let n = 0;
    const s = setup((c) => {
      n++;
      return n === 1 ? lines(['Name: John Smith']) : c.rect.y >= 0 ? 'hang' : [];
    });
    const r = await run(pics(1), s.deps, { timeoutMs: 80 });
    expect(r.fields.name?.value).toBe('John Smith');
    expect(r.stats.timedOut).toBe(true);
  });

  it('an engine that cannot start is reported as such (and the opened picture is freed)', async () => {
    const s = setup(() => new EngineError('load-failed', 'Failed to fetch'));
    await expect(run(pics(1), s.deps)).rejects.toMatchObject({ code: 'engine' });
    expect(s.rasters.every((r) => r.closed)).toBe(true);
  });

  it('a picture that cannot be decoded is skipped', async () => {
    const s = setup((c) => (c.picture === 1 ? lines(['Name: Sara Ali', 'Age: 30Y']) : []));
    s.createRaster.mockImplementationOnce(async () => {
      throw new Error('bad image');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = await run(pics(2), s.deps);
    warn.mockRestore();
    expect(r.fields.name?.value).toBe('Sara Ali');
  });

  it('reports its progress in plain steps', async () => {
    const steps: string[] = [];
    const s = setup((c) => (c.rect.y === 0 ? lines(['Name: John Smith', 'Age: 40Y']) : []));
    await run(pics(1), s.deps, { onStatus: (st) => steps.push(st.step) });
    expect(steps[0]).toBe('opening');
    expect(steps).toContain('reading');
    expect(steps[steps.length - 1]).toBe('finishing');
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
