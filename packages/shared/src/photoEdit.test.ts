import { describe, expect, it } from 'vitest';
import { FULL_CROP, MAX_ANNOTATIONS, identityRecipe, parseCompositeInfo, parseEditRecipe } from './photoEdit.js';

const arrow = { type: 'arrow', id: 'a1', from: { x: 0.1, y: 0.2 }, to: { x: 0.8, y: 0.7 }, color: '#E53935', width: 0.008 };

describe('parseEditRecipe', () => {
  it('reads a complete recipe back unchanged', () => {
    const r = { v: 1, rotate90: 1, flipH: true, straighten: 3.5, crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.6 }, brightness: 20, contrast: -10, annotations: [arrow] };
    expect(parseEditRecipe(r)).toEqual(r);
  });

  it('is not a recipe: null, text, arrays, no version', () => {
    for (const bad of [null, undefined, 5, 'x', [], {}, { v: 0 }, { v: 'one' }, { rotate90: 1 }]) expect(parseEditRecipe(bad)).toBeNull();
  });

  it('repairs a recipe with missing and out-of-range values instead of refusing it', () => {
    const r = parseEditRecipe({ v: 1, rotate90: 7, straighten: 99, brightness: -500, contrast: 'lots', crop: { x: -3, y: 0.9, w: 5, h: 0.5 } })!;
    expect(r.rotate90).toBe(3);
    expect(r.straighten).toBe(15);
    expect(r.brightness).toBe(-100);
    expect(r.contrast).toBe(0);
    expect(r.flipH).toBe(false);
    expect(r.crop).toEqual({ x: 0, y: 0.5, w: 1, h: 0.5 });
    expect(r.annotations).toEqual([]);
  });

  it('falls back to the whole picture for a damaged crop', () => {
    expect(parseEditRecipe({ v: 1, crop: 'nope' })!.crop).toEqual(FULL_CROP);
    expect(parseEditRecipe({ v: 1, crop: { x: NaN, y: 0, w: 1, h: 1 } })!.crop).toEqual(FULL_CROP);
  });

  it('drops annotations it does not understand and keeps the rest', () => {
    const r = parseEditRecipe({ v: 1, annotations: [arrow, { type: 'hologram', x: 1 }, { type: 'arrow', from: 1 }, { type: 'text', x: 0.1, y: 0.1, text: '', color: '#111111', size: 0.04 }, { ...arrow, color: 'red' }, 7, null] })!;
    expect(r.annotations).toHaveLength(1);
    expect(r.annotations[0]!.type).toBe('arrow');
  });

  it('gives annotations without an id one, clamps sizes, and caps the count', () => {
    const { id: _id, ...noId } = arrow;
    const r = parseEditRecipe({ v: 1, annotations: [{ ...noId, width: 5 }] })!;
    expect(r.annotations[0]!.id).toBe('a1');
    expect((r.annotations[0] as { width: number }).width).toBe(0.05);
    const many = parseEditRecipe({ v: 1, annotations: Array.from({ length: MAX_ANNOTATIONS + 50 }, () => arrow) })!;
    expect(many.annotations).toHaveLength(MAX_ANNOTATIONS);
  });

  it('reads a recipe from a NEWER version as far as it is understood, ignoring what is new', () => {
    const r = parseEditRecipe({ v: 2, rotate90: 2, vignette: 0.4, hdr: { on: true }, annotations: [{ type: 'laser', x: 1 }, arrow] })!;
    expect(r.v).toBe(1);
    expect(r.rotate90).toBe(2);
    expect(r.annotations).toHaveLength(1);
    expect('vignette' in r).toBe(false);
  });

  it('survives a JSON round trip of the identity recipe', () => {
    expect(parseEditRecipe(JSON.parse(JSON.stringify(identityRecipe())))).toEqual(identityRecipe());
  });
});

describe('parseCompositeInfo', () => {
  it('reads the details of a before/after picture and repairs the layout', () => {
    const c = parseCompositeInfo({ kind: 'beforeAfter', leftId: 'a', rightId: 'b', layout: { orientation: 'stacked', left: { zoom: 9, panX: 3 } } })!;
    expect(c.leftId).toBe('a');
    expect(c.layout.orientation).toBe('stacked');
    expect(c.layout.left).toEqual({ zoom: 4, panX: 1, panY: 0 });
    expect(c.layout.divider).toBe(true);
  });

  it('is null when it names no photos or another kind', () => {
    expect(parseCompositeInfo({ kind: 'beforeAfter', leftId: 'a' })).toBeNull();
    expect(parseCompositeInfo({ kind: 'collage', leftId: 'a', rightId: 'b' })).toBeNull();
    expect(parseCompositeInfo(null)).toBeNull();
    expect(parseCompositeInfo({ kind: 'beforeAfter', leftId: 'a', rightId: 'b' })!.layout.orientation).toBe('side');
  });
});
