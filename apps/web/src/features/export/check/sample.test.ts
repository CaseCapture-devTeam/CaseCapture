import { describe, expect, it, vi } from 'vitest';
import { detectPlatform } from '@/features/export/deliver';
import { buildSample, drawSamplePicture, sampleLookFromQuery } from './sample';
import { buildReport } from './report';
import { deriveJourney } from '@/features/cases/journey';

const draw = vi.fn(async (_i: number, _w: number, _h: number) => new Blob(['jpeg'], { type: 'image/jpeg' }));

describe('the sample case of the export check', () => {
  it('is made up, in memory, with four pictures and a tooth chart', async () => {
    const s = await buildSample('en', draw);
    expect(s.c.patient.name).toBe('Sample Patient');
    expect(s.c.id).toBe('export-check');
    expect(s.photos).toHaveLength(4);
    expect(draw).toHaveBeenCalledTimes(4);
    expect(new Set(s.photos.map((p) => p.id)).size).toBe(4);
    expect(s.photos.filter((p) => p.cover)).toHaveLength(1);
    expect(s.c.heroId).toBe(s.photos[0]!.id);
    expect(s.c.output.formats).toEqual(['pptx', 'pdf', 'html']);
    expect((s.c.widgets.teeth as { teeth: object }).teeth).toBeTruthy();
    expect(s.c.notes.include).toBe(true);
    expect(s.c.plan.some((r) => r.values.length > 0)).toBe(true);
  });

  it('has an Arabic variant', async () => {
    const s = await buildSample('ar', draw);
    expect(s.c.output.lang).toBe('ar');
    expect(s.c.patient.name).toBe('مريض تجريبي');
    expect(s.c.findings[0]!.text).toMatch(/[؀-ۿ]/);
  });

  it('has no journey unless asked, and a started one (dated steps, a skipped one, a stage with an owner) when asked, in both languages', async () => {
    expect((await buildSample('en', draw)).c.journey).toBeUndefined();
    expect(sampleLookFromQuery('?journey=1')).toEqual({ journey: true });
    expect(sampleLookFromQuery('?journey=0')).toEqual({});
    for (const lang of ['en', 'ar'] as const) {
      const s = await buildSample(lang, draw, { journey: true });
      const view = deriveJourney(s.c, s.sp);
      expect(view.started).toBe(true);
      const steps = view.stages.flatMap((st) => st.steps);
      expect(steps.some((x) => x.status === 'done' && x.doneAt !== null)).toBe(true);
      expect(steps.some((x) => x.status === 'skipped')).toBe(true);
      const added = view.stages.find((st) => st.kind === 'added')!;
      expect(added.owner).toBeTruthy();
      expect(added.steps.length).toBeGreaterThan(0);
      if (lang === 'ar') expect(added.owner).toMatch(/[؀-ۿ]/);
    }
  });

  it('puts pictures on two steps only when asked: a before / after pair and a during picture, in the step-photo category', async () => {
    expect((await buildSample('en', draw)).photos.some((p) => p.category === 'steps')).toBe(false);
    expect(sampleLookFromQuery('?stepphotos=1')).toEqual({ stepPhotos: true });
    for (const lang of ['en', 'ar'] as const) {
      const s = await buildSample(lang, draw, { stepPhotos: true });
      expect(s.photos.filter((p) => p.category === 'steps')).toHaveLength(3);
      const photos = deriveJourney(s.c, s.sp).stages.flatMap((st) => st.steps.flatMap((x) => x.photos));
      expect(photos.map((x) => x.role).sort()).toEqual(['after', 'before', 'during']);
    }
  });

  it('links pictures to two findings only when asked, in the Diagnosis photos bucket', async () => {
    expect((await buildSample('en', draw)).c.pointPhotos).toBeUndefined();
    expect(sampleLookFromQuery('?findingphotos=1')).toEqual({ findingPhotos: true });
    for (const lang of ['en', 'ar'] as const) {
      const s = await buildSample(lang, draw, { findingPhotos: true });
      expect(s.photos.filter((p) => p.category === 'diagnosis')).toHaveLength(3);
      expect(Object.values(s.c.pointPhotos!.points).map((l) => l.length).sort()).toEqual([1, 2]);
    }
  });

  it('falls back to a tiny picture when the browser cannot draw', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const blob = await drawSamplePicture(0, 100, 100);
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBeGreaterThan(0);
  });
});

describe('the report', () => {
  const env = { navigator: { userAgent: 'UA-TEXT', maxTouchPoints: 0 }, matchMedia: () => ({ matches: false }) } as never;
  it('lists every row, honestly', () => {
    const text = buildReport({
      platform: detectPlatform(env),
      userAgent: 'UA-TEXT',
      appVersion: '9.9.9',
      now: new Date('2026-10-03T10:00:00Z'),
      lang: 'ar',
      rows: [
        { id: 'pptx', label: 'PowerPoint', status: 'pass', ms: 1500, size: 2 * 1024 * 1024 },
        { id: 'pdf', label: 'PDF', status: 'fail', ms: 200, error: 'boom' },
        { id: 'html', label: 'Web page', status: 'waiting' },
      ],
      answers: { pptx: 'no' },
    });
    expect(text).toContain('App version: 9.9.9');
    expect(text).toContain('Date: 2026-10-03T10:00:00.000Z');
    expect(text).toContain('Sample language: Arabic');
    expect(text).toContain('- PowerPoint: OK, 1.5 s, 2.0 MB');
    expect(text).toContain('- PDF: FAILED, 0.2 s (boom)');
    expect(text).toContain('- Web page: not run');
    expect(text).toContain('- PowerPoint: NO');
    expect(text.split('\n').length).toBeLessThan(40);
  });
});

describe('the optional look read from the address (for the browser tests)', () => {
  it('changes nothing without a query', async () => {
    expect(sampleLookFromQuery('')).toEqual({});
    const plain = await buildSample('en', draw);
    const same = await buildSample('en', draw, sampleLookFromQuery(''));
    expect(same.c.output).toEqual(plain.c.output);
    expect(same.c.beforeIds).toEqual([]);
  });

  it('takes only names the app knows and ignores the rest', () => {
    expect(sampleLookFromQuery('?motion=slides&istyle=ivory&arrange=wide&bgfx=mesh&style=dark&ba=1')).toEqual({ motion: 'slides', istyle: 'ivory', arrange: 'wide', bgfx: 'mesh', style: 'dark', beforeAfter: true });
    expect(sampleLookFromQuery('?motion=nope&istyle=__proto__&arrange=constructor&style=evil&ba=0&lang=ar')).toEqual({});
  });

  it('puts the look on the sample case and picks a before and an after picture when asked', async () => {
    const s = await buildSample('ar', draw, { motion: 'cinematic', istyle: 'onyx', beforeAfter: true });
    expect(s.c.output.motion).toBe('cinematic');
    expect(s.c.output.istyle).toBe('onyx');
    expect(s.c.output.lang).toBe('ar');
    expect(s.c.beforeIds).toEqual([s.photos[1]!.id]);
    expect(s.c.afterIds).toEqual([s.photos[2]!.id]);
  });
});
