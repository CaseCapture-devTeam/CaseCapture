import { describe, expect, it } from 'vitest';
import { suggestEmailDomain } from './emailHint';

describe('suggestEmailDomain', () => {
  it.each([
    ['mona@gmial.com', 'mona@gmail.com'],
    ['mona@gamil.com', 'mona@gmail.com'],
    ['mona@gmail.con', 'mona@gmail.com'],
    ['mona@gmai.com', 'mona@gmail.com'],
    ['mona@gmail.co', 'mona@gmail.com'],
    ['dr.ali@hotmial.com', 'dr.ali@hotmail.com'],
    ['dr.ali@hotnail.com', 'dr.ali@hotmail.com'],
    ['sara@yahooo.com', 'sara@yahoo.com'],
    ['sara@yaho.com', 'sara@yahoo.com'],
    ['omar@outlok.com', 'omar@outlook.com'],
    ['omar@outlook.con', 'omar@outlook.com'],
    ['lina@iclod.com', 'lina@icloud.com'],
    ['lina@icloud.cm', 'lina@icloud.com'],
  ])('%s -> %s', (typed, suggested) => {
    expect(suggestEmailDomain(typed)).toBe(suggested);
  });

  it.each(['mona@gmail.com', 'dr.ali@hotmail.com', 'sara@yahoo.co.uk', 'omar@gmx.com', 'lina@clinic-dental.org', 'nour@outlook.sa', 'a@icloud.com', 'x@hotmail.co.uk'])(
    'leaves the correct or unknown address %s alone',
    (email) => {
      expect(suggestEmailDomain(email)).toBeNull();
    },
  );

  it('keeps the name as typed, ignores the letter case of the domain and the spaces around the address', () => {
    expect(suggestEmailDomain('  Dr.Ali+Clinic@GMIAL.COM ')).toBe('Dr.Ali+Clinic@gmail.com');
  });

  it('says nothing while the address is still being typed or is not an address', () => {
    for (const text of ['', 'mona', 'mona@', '@gmial.com', 'mona@gmial', 'a@b@gmial.com', 'mona gmial.com', '   ']) expect(suggestEmailDomain(text), JSON.stringify(text)).toBeNull();
  });

  it('never suggests the address it was given (no recognised misspelling is also a correct domain)', () => {
    for (const domain of ['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'icloud.com']) expect(suggestEmailDomain(`x@${domain}`)).toBeNull();
  });
});
