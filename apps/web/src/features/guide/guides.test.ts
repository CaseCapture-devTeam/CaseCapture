import { describe, expect, it } from 'vitest';
import en from '@/i18n/en';
import ar from '@/i18n/ar';
import { GUIDES, GUIDE_IDS, moreAddress } from './guides';
import { STORY_PARTS, partOfScene } from '@/features/howItWorks/logic';

const get = (tree: unknown, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), tree);

describe('the guide registry', () => {
  it('registers a guide for every step of the case editor', () => {
    expect([...GUIDE_IDS].sort()).toEqual(['diagnose', 'export', 'notes', 'patient', 'photos', 'plan', 'track']);
  });

  it.each(GUIDE_IDS)('%s: 3 to 5 short points, and every word exists in English and Arabic', (id) => {
    const def = GUIDES[id];
    expect(def.points.length).toBeGreaterThanOrEqual(3);
    expect(def.points.length).toBeLessThanOrEqual(5);
    for (const key of [def.titleKey, ...def.points, 'guide.button', 'guide.buttonLabel', 'guide.watchFull', 'guide.sceneFailed', 'guide.sceneLabel']) {
      expect(typeof get(en, key), `en ${key}`).toBe('string');
      expect(typeof get(ar, key), `ar ${key}`).toBe('string');
    }
    for (const key of def.points) {
      // an instruction, not a paragraph
      expect((get(en, key) as string).split(/\s+/).length, key).toBeLessThanOrEqual(12);
      expect((get(en, key) as string).length, key).toBeLessThanOrEqual(64);
    }
  });

  it('a guide that shows a scene names a scene that exists in the story part it points to', () => {
    for (const id of GUIDE_IDS) {
      const def = GUIDES[id] as { scene?: { part: 1 | 2 | 3; scene?: number }; more?: { part: 1 | 2 | 3 } };
      if (def.scene?.scene) {
        expect(partOfScene(def.scene.scene), id).toBe(def.scene.part);
        expect(STORY_PARTS[def.scene.part]).toContain(def.scene.scene);
      }
      if (def.more) expect(moreAddress(def as never)).toBe(`/how-it-works?part=${def.more.part}`);
    }
  });
});
