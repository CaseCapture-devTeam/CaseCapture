import { beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { colleagueGovernorateName, colleagueSpecialtyName, initialsOf, plainName } from './names';

beforeEach(async () => {
  await i18n.changeLanguage('en');
});

describe('names of a colleague', () => {
  it('turns the specialty and governorate codes into names in the app language', async () => {
    expect(colleagueSpecialtyName('endo', 'en')).toBe('Endodontics');
    expect(colleagueSpecialtyName('endo', 'ar')).toBeTruthy();
    expect(colleagueSpecialtyName('endo', 'ar')).not.toBe('Endodontics');
    expect(colleagueGovernorateName('cairo')).toBe('Cairo');
    await i18n.changeLanguage('ar');
    expect(colleagueGovernorateName('cairo')).toBe('القاهرة');
  });

  it('leaves out a code it does not know, or no code, instead of showing it raw', () => {
    expect(colleagueSpecialtyName('made_up_code', 'en')).toBeNull();
    expect(colleagueSpecialtyName(null, 'en')).toBeNull();
    expect(colleagueSpecialtyName('', 'en')).toBeNull();
    expect(colleagueGovernorateName('atlantis')).toBeNull();
    expect(colleagueGovernorateName(undefined)).toBeNull();
  });

  it('plainName drops a leading title (English and Arabic), so "Dr {{name}}" never says "Dr Dr"', () => {
    expect(plainName('Dr Sara Hassan')).toBe('Sara Hassan');
    expect(plainName('Dr. Sara')).toBe('Sara');
    expect(plainName('د. سارة حسن')).toBe('سارة حسن');
    expect(plainName('دكتورة منى')).toBe('منى');
    expect(plainName('Sara Hassan')).toBe('Sara Hassan');
    expect(plainName('Dr')).toBe('Dr');
    expect(plainName('  ')).toBe('');
  });

  it('initials are the first letters of the first two words of the plain name', () => {
    expect(initialsOf('Dr Sara Hassan')).toBe('SH');
    expect(initialsOf('omar')).toBe('O');
    expect(initialsOf('د. سارة حسن')).toBe('سح');
    expect(initialsOf('Ana Maria Costa')).toBe('AM');
  });
});
