import { describe, expect, it, vi } from 'vitest';
import { WIDGET_DEFS } from '@/features/specialties/widgets/defs';
import { fakeThumbs, fixtureCase } from '../preview/fixtures';
import { buildLivePreviewContext } from '../context';
import { buildPreviewDeck } from '../preview/buildPreview';

/** A long record used to recompute every page of the widget for each page it drew (quadratic, and on every live-preview rebuild). */
describe('a widget works its pages out a fixed number of times, however many pages it has', () => {
  const callsFor = (teeth: number): { calls: number; slides: number } => {
    const f = fixtureCase('endo');
    const canals = f.c.widgets.canals as { teeth: Record<string, unknown>[] };
    canals.teeth = Array.from({ length: teeth }, (_, i) => ({ ...canals.teeth[0], id: `t${i}`, tooth: [['16', '26', '36', '46', '14', '24', '34', '44'][i % 8]] }));
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    const spy = vi.spyOn(WIDGET_DEFS.canals, 'pages');
    const deck = buildPreviewDeck(ctx);
    const calls = spy.mock.calls.length;
    spy.mockRestore();
    return { calls, slides: deck.sections.find((s) => s.entry.ref === 'canals')!.slides.length };
  };

  it('2 teeth or 8 teeth: the same number of calls', () => {
    const few = callsFor(2);
    const many = callsFor(8);
    expect(many.slides).toBeGreaterThan(few.slides);
    expect(many.calls).toBe(few.calls);
    expect(many.calls).toBeLessThanOrEqual(3);
  });
});
