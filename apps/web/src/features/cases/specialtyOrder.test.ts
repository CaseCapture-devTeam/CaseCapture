import { describe, expect, it } from 'vitest';
import { orderSpecialties } from './specialtyOrder';

const list = ['ortho', 'endo', 'prostho', 'implant', 'perio'].map((id) => ({ id }));

describe('new-case specialty order', () => {
  it('puts the dentist’s own specialty first without changing the rest', () => {
    expect(orderSpecialties(list, 'endo').map((s) => s.id)).toEqual(['endo', 'ortho', 'prostho', 'implant', 'perio']);
  });

  it('keeps the fixed order when nothing is known about the dentist', () => {
    expect(orderSpecialties(list, null).map((s) => s.id)).toEqual(['ortho', 'endo', 'prostho', 'implant', 'perio']);
  });

  it('does not move a recently used specialty ahead of the fixed order', () => {
    expect(orderSpecialties(list, 'ortho').map((s) => s.id)).toEqual(['ortho', 'endo', 'prostho', 'implant', 'perio']);
  });

  it('leaves the input list untouched', () => {
    const before = list.map((s) => s.id);
    orderSpecialties(list, 'endo');
    expect(list.map((s) => s.id)).toEqual(before);
  });
});
