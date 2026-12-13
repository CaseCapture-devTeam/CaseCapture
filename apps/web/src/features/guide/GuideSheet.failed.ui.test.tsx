import { describe, expect, it, vi } from 'vitest';
import { GUIDES } from './guides';
import { clickEl, guideButton, mountGuide, q, qa, setupGuideTests, until } from './guide.testkit';

// The story's drawings cannot be loaded (the dentist is offline and the chunk was never cached).
vi.mock('@/features/howItWorks/Illustrations', () => {
  throw new Error('chunk failed');
});

setupGuideTests('guide-sheet-failed-test');

describe('when the drawing cannot load', () => {
  it('a quiet line takes its place, and the points and the link still work', async () => {
    await mountGuide('track');
    await clickEl(guideButton('track'));
    await until(() => q('[data-guide-scene-failed]') !== null);
    expect(q('[data-guide-scene-failed]')!.textContent).toContain('could not load');
    expect(qa('[data-guide-points] li')).toHaveLength(GUIDES.track.points.length);
    expect(q('[data-guide-more]')).not.toBeNull();
  });
});
