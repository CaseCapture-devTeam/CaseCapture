// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dateInputToIso, egpToPiasters, formatEgp, initials, percentChange, phoneDigits, piastersToEgp, whatsappLink } from './format';

describe('money input: pounds and piasters', () => {
  it('turns typed pounds into whole piasters', () => {
    expect(egpToPiasters('250')).toBe(25000);
    expect(egpToPiasters('249.5')).toBe(24950);
    expect(egpToPiasters('249.50')).toBe(24950);
    expect(egpToPiasters('0.05')).toBe(5);
    expect(egpToPiasters('0')).toBe(0);
    expect(egpToPiasters(' 1,250 ')).toBe(125000);
  });
  it('understands Arabic digits and the Arabic decimal mark', () => {
    expect(egpToPiasters('٢٥٠')).toBe(25000);
    expect(egpToPiasters('٢٤٩٫٥٠')).toBe(24950);
  });
  it('refuses anything that is not a non-negative amount with at most two decimals', () => {
    for (const bad of ['', 'abc', '-5', '1.234', '1..2', '12 EGP', '.5', '1e3']) expect(egpToPiasters(bad)).toBeNull();
  });
  it('never loses a piaster to floating point', () => {
    expect(egpToPiasters('19.99')).toBe(1999);
    expect(egpToPiasters('1.1')).toBe(110);
    expect(egpToPiasters('0.29')).toBe(29);
  });
  it('shows piasters back as pounds, hiding ".00"', () => {
    expect(piastersToEgp(25000)).toBe('250');
    expect(piastersToEgp(24950)).toBe('249.50');
    expect(piastersToEgp(5)).toBe('0.05');
    expect(egpToPiasters(piastersToEgp(12345))).toBe(12345);
  });
  it('formats money for the screen', () => {
    expect(formatEgp(25000, 'en')).toMatch(/250/);
    expect(formatEgp(24950, 'en')).toMatch(/249\.50/);
  });
});

describe('percent change', () => {
  it('compares this month with last month', () => {
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(50, 100)).toBe(-50);
    expect(percentChange(100, 100)).toBe(0);
    expect(percentChange(1, 3)).toBe(-66.7);
  });
  it('says "no baseline" (null) when last month was zero but this month is not', () => {
    expect(percentChange(500, 0)).toBeNull();
    expect(percentChange(0, 0)).toBe(0);
  });
});

describe('contact and date helpers', () => {
  it('builds a WhatsApp link from a phone number', () => {
    expect(phoneDigits('+20 101 234 5678')).toBe('201012345678');
    expect(whatsappLink('+201012345678')).toBe('https://wa.me/201012345678');
    expect(whatsappLink('+201012345678', 'Hello Dr Mona & team')).toBe('https://wa.me/201012345678?text=Hello%20Dr%20Mona%20%26%20team');
  });
  it('makes initials for the avatar', () => {
    expect(initials('Mona Hassan')).toBe('MH');
    expect(initials('  ahmed ')).toBe('A');
    expect(initials('')).toBe('?');
  });
  it('turns a date input into the start or end of that day', () => {
    expect(dateInputToIso('2026-09-30', 'start')).toMatch(/^2026-09-(29|30)T/);
    expect(dateInputToIso('not a date', 'start')).toBeUndefined();
    expect(new Date(dateInputToIso('2026-09-30', 'end')!).getTime()).toBeGreaterThan(new Date(dateInputToIso('2026-09-30', 'start')!).getTime());
  });
});
