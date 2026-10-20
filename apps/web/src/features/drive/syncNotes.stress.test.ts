// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { buildSampleCase } from '@/features/sample/build';
import { loadRecipe } from '@/features/sample/recipes';
import { World, defaultOptions } from '@/features/syncnotes/rig';

vi.setConfig({ testTimeout: 600_000 });

describe('scratch stress', () => {
  it('runs', async () => {
    const recipe = (await loadRecipe('ortho'))!;
    const base = (await buildSampleCase(recipe, { lang: 'en', now: Date.UTC(2026, 9, 14), untitled: (n) => `Stage ${n}` })) as unknown as Record<string, unknown>;
    const w = new World(base, defaultOptions({ seed: 1, edits: 300, lose: 0.15, dup: 0.2, maxLatencyMs: 20000 }));
    const res = w.run();
    console.log(JSON.stringify(res.stats), res.problems.slice(0, 5));
    expect(res.problems).toEqual([]);
  });
});
