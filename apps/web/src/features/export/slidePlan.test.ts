import { describe, expect, it } from 'vitest';
import { orderIds } from './slidePlan';

describe('orderIds', () => {
  it('keeps the default order when the user has not reordered anything', () => {
    expect(orderIds(['cover', 'a', 'b', 'c'], [])).toEqual(['cover', 'a', 'b', 'c']);
  });

  it('respects the order the user chose', () => {
    expect(orderIds(['cover', 'a', 'b', 'c'], ['cover', 'c', 'a', 'b'])).toEqual(['cover', 'c', 'a', 'b']);
  });

  it('slots a new id in right after its default predecessor when the user order omits it', () => {
    // "b" never made it into the user's saved order (e.g. it appeared after the case gained a new
    // photo category) — it should reappear right after "a", its default predecessor.
    expect(orderIds(['cover', 'a', 'b', 'c'], ['cover', 'a', 'c'])).toEqual(['cover', 'a', 'b', 'c']);
  });

  it('always forces the cover slide back to the front', () => {
    expect(orderIds(['cover', 'a', 'b'], ['a', 'cover', 'b'])).toEqual(['cover', 'a', 'b']);
  });

  it('drops ids from the user order that are no longer valid', () => {
    expect(orderIds(['cover', 'a', 'b'], ['cover', 'ghost', 'b', 'a'])).toEqual(['cover', 'b', 'a']);
  });
});
