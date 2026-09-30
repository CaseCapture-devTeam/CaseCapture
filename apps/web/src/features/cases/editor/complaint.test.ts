import { describe, expect, it } from 'vitest';
import { ccHas, ccToggle } from './complaint';

describe('chief complaint chips', () => {
  it('adds a phrase to an empty complaint', () => {
    expect(ccToggle('', 'Pain')).toEqual({ text: 'Pain', added: true });
  });

  it('appends after what the patient already said, joined with a comma', () => {
    expect(ccToggle('Swelling', 'Pain')).toEqual({ text: 'Swelling, Pain', added: true });
    expect(ccToggle('Swelling,  ', 'Pain').text).toBe('Swelling, Pain');
  });

  it('joins with the Arabic comma in Arabic', () => {
    expect(ccToggle('ألم', 'تورم', true).text).toBe('ألم، تورم');
  });

  it('removes a phrase that is already there, case-insensitively, and keeps the rest', () => {
    expect(ccToggle('Swelling, pain , Bleeding', 'Pain')).toEqual({ text: 'Swelling, Bleeding', added: false });
    expect(ccToggle('Pain', 'pain')).toEqual({ text: '', added: false });
  });

  it('is a round trip: add then remove gives the original text back', () => {
    const on = ccToggle('Swelling', 'Pain');
    expect(ccToggle(on.text, 'Pain').text).toBe('Swelling');
  });

  it('only matches whole parts, so free typing that merely contains the word is not "selected"', () => {
    expect(ccHas('Painful swelling', 'Pain')).toBe(false);
    expect(ccHas('Painful swelling, Pain', 'Pain')).toBe(true);
    expect(ccHas('', 'Pain')).toBe(false);
  });
});
