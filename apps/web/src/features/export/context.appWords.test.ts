import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cycleMark, markKey, setStepTeeth } from '@/features/cases/journey';
import { buildContext, buildLivePreviewContext, buildPreviewContext } from './context';
import { fakeThumbs, fixtureCase } from './preview/fixtures';

vi.setConfig({ testTimeout: 60000 });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['asset']) })));
});
afterEach(() => vi.unstubAllGlobals());

/** A case whose names were written by the app while it was in Arabic: a ticked step with its teeth, a plan line, findings. */
function arabicCase(deckLang: 'en' | 'ar') {
  const f = fixtureCase('ortho', { lang: deckLang });
  f.c.steps = { '0': [{ text: 'خلع: 18', hl: false }, { text: 'Re-bonding of the bracket', hl: false }], '1': [{ text: 'تاج: الفم كامل', hl: false }] };
  let j = cycleMark(undefined, 'p:0', 'خلع: 18', 1_700_000_000_000);
  j = setStepTeeth(j, 'p:0', 'خلع: 18', ['18']);
  f.c.journey = j;
  f.c.findings = [{ text: 'مفقود: 16', flag: true }, { text: 'Midline shift', flag: false }];
  f.c.plan = [{ id: 'r1', label: 'Extractions', values: ['خلع: 18'] }];
  return f;
}
const phaseTexts = (ctx: ReturnType<typeof buildPreviewContext>) => ctx.phases.flatMap((p) => p.items.map((x) => x.text));
const journeyTexts = (ctx: ReturnType<typeof buildPreviewContext>) => ctx.journey.stages.flatMap((s) => s.steps.map((x) => x.text));

describe('the export prints the names the app wrote in the language of the deck', () => {
  it('the preview context of an English deck shows English names in the phases, the journey, the plan and the findings; the saved case is not touched', () => {
    const f = arabicCase('en');
    const before = JSON.stringify(f.c);
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect(phaseTexts(ctx)).toEqual(expect.arrayContaining(['Extraction: 18', 'Re-bonding of the bracket', 'Crown: full mouth']));
    expect(phaseTexts(ctx)).not.toContain('خلع: 18');
    expect(journeyTexts(ctx)).toContain('Extraction: 18');
    // the tick, its date and the teeth moved with the step
    const step = ctx.journey.stages.flatMap((s) => s.steps).find((x) => x.text === 'Extraction: 18')!;
    expect(step).toMatchObject({ status: 'done', doneAt: 1_700_000_000_000, teeth: ['18'] });
    expect(ctx.c.findings.map((x) => x.text)).toEqual(['Missing: 16', 'Midline shift']);
    expect(ctx.c.plan[0]!.values).toEqual(['Extraction: 18']);
    expect(ctx.c.journey!.marks![markKey('p:0', 'Extraction: 18')]).toMatchObject({ s: 'done' });
    expect(JSON.stringify(f.c)).toBe(before);
  });

  it('the same case in an Arabic deck keeps Arabic, and a name written in English becomes Arabic', () => {
    const f = arabicCase('ar');
    f.c.steps['1'] = [{ text: 'Crown: upper arch', hl: false }];
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect(phaseTexts(ctx)).toEqual(expect.arrayContaining(['خلع: 18', 'تاج: الفك العلوي']));
    expect(ctx.c.findings[0]!.text).toBe('مفقود: 16');
  });

  it('the real export context and the live preview print the same names', async () => {
    const f = arabicCase('en');
    const real = await buildContext(f.c, f.sp, f.photos);
    expect(phaseTexts(real)).toContain('Extraction: 18');
    expect(journeyTexts(real)).toContain('Extraction: 18');
    expect(real.journey.started).toBe(true);
    const live = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    expect(phaseTexts(live)).toContain('Extraction: 18');
  });

  it('a case with nothing the app wrote goes to the files as it is (no copy is made)', () => {
    const f = fixtureCase('ortho');
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect(ctx.c.steps).toBe(f.c.steps);
  });
});
