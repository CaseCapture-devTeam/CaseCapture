import { describe, expect, it } from 'vitest';
import { metricsOf, rowRects } from './layout';

describe('the rows of a list scene', () => {
  it('sit in the middle of the body of a tall frame, not in its top half', () => {
    const m = metricsOf(1080, 1920, 28);
    for (const kind of ['plan', 'findings', 'steps'] as const) {
      const rows = rowRects(m, kind, 1, kind === 'steps' ? 96 : 0);
      const above = rows[0]!.y - m.body.y;
      const below = m.body.y + m.body.h - (rows[0]!.y + rows[0]!.h);
      expect(Math.abs(above - below), `${kind}: space above ${above}, below ${below}`).toBeLessThan(1);
    }
  });

  it('are as tall as the body allows when there are many', () => {
    const m = metricsOf(1080, 1920, 28);
    const rows = rowRects(m, 'plan', 12);
    expect(rows[0]!.y).toBeGreaterThanOrEqual(m.body.y - 0.5);
    expect(rows[11]!.y + rows[11]!.h).toBeLessThanOrEqual(m.body.y + m.body.h + 0.5);
  });
});
