import { describe, expect, it } from 'vitest';
import { creditKey, hasColleague, initialsOf, teamCredit, type CreditMember } from './credit';

const stages = [
  { id: 'p:0', title: 'Diagnosis' },
  { id: 'p:1', title: 'Root canal' },
  { id: 'x:a', title: 'Crown' },
  { id: 'p:2', title: 'Review' },
];
const lead: CreditMember = { name: 'Sara Adel', role: 'lead', specialty: { en: 'Orthodontics', ar: 'تقويم الأسنان' } };
const mona: CreditMember = { name: 'Dr. Mona Hassan', role: 'contributor', specialty: { en: 'Endodontics', ar: 'علاج الجذور' }, stageIds: ['p:1'] };
const omar: CreditMember = { name: 'Omar Khaled', role: 'contributor', stageIds: ['x:a', 'gone'] };
const view: CreditMember = { name: 'Laila Nour', role: 'viewer', stageIds: ['p:2'] };

describe('teamCredit', () => {
  it('is empty when the case has no colleague (a lead alone has nobody to credit)', () => {
    expect(teamCredit([], stages, 'en')).toEqual([]);
    expect(teamCredit([lead], stages, 'en')).toEqual([]);
    expect(hasColleague(teamCredit([lead], stages, 'en'))).toBe(false);
  });

  it('puts the lead first, then the colleagues who edit in the order given, and viewers last', () => {
    const rows = teamCredit([view, omar, lead, mona], stages, 'en');
    expect(rows.map((r) => [r.name, r.role])).toEqual([
      ['Dr Sara Adel', 'lead'],
      ['Dr Omar Khaled', 'contributor'],
      ['Dr. Mona Hassan', 'contributor'],
      ['Dr Laila Nour', 'viewer'],
    ]);
  });

  it('gives the lead the stages nobody else edits, and each colleague the titles of their own stages in print order', () => {
    const rows = teamCredit([lead, mona, omar], stages, 'en');
    expect(rows[0]!.stages).toEqual(['Diagnosis', 'Review']);
    expect(rows[1]!.stages).toEqual(['Root canal']);
    // an id the case no longer has is simply not listed
    expect(rows[2]!.stages).toEqual(['Crown']);
  });

  it('gives the lead every stage when nobody else edits one (only viewers)', () => {
    const rows = teamCredit([lead, view], stages, 'en');
    expect(rows[0]!.stages).toEqual(['Diagnosis', 'Root canal', 'Crown', 'Review']);
  });

  it('lists a viewer by name only: no stages, even if the roster still keeps a list for them', () => {
    const rows = teamCredit([lead, mona, view], stages, 'en');
    expect(rows[2]).toEqual({ name: 'Dr Laila Nour', role: 'viewer', stages: [] });
    // and a viewer owns nothing, so their old list does not take Review away from the lead
    expect(rows[0]!.stages).toContain('Review');
  });

  it('says the specialty in the credit’s language, and leaves it out when the directory gave none', () => {
    const en = teamCredit([lead, mona, omar], stages, 'en');
    expect(en.map((r) => r.specialty)).toEqual(['Orthodontics', 'Endodontics', undefined]);
    expect('specialty' in en[2]!).toBe(false);
    const ar = teamCredit([lead, mona], stages, 'ar');
    expect(ar.map((r) => r.specialty)).toEqual(['تقويم الأسنان', 'علاج الجذور']);
  });

  it('prints Arabic names with the title said once', () => {
    const rows = teamCredit([{ name: 'سارة عادل', role: 'lead' }, { name: 'د. منى حسن', role: 'contributor' }, { name: 'عمر خالد', role: 'viewer' }], [], 'ar');
    expect(rows.map((r) => r.name)).toEqual(['د. سارة عادل', 'د. منى حسن', 'د. عمر خالد']);
  });

  it('skips a person without a name', () => {
    expect(teamCredit([lead, { name: '  ', role: 'contributor' }], stages, 'en')).toEqual([]);
  });
});

describe('initialsOf', () => {
  it('takes the first letters of the first two words and leaves the title out', () => {
    expect(initialsOf('Dr Sara Adel')).toBe('SA');
    expect(initialsOf('Dr. mona hassan')).toBe('MH');
    expect(initialsOf('Omar')).toBe('O');
    expect(initialsOf('د. سارة عادل')).toBe('سع');
    expect(initialsOf('')).toBe('');
  });
});

describe('creditKey', () => {
  it('is empty without a colleague and changes with a person, a role or a stage', () => {
    expect(creditKey(undefined)).toBe('');
    expect(creditKey(teamCredit([lead], stages, 'en'))).toBe('');
    const a = creditKey(teamCredit([lead, mona], stages, 'en'));
    expect(a).not.toBe('');
    expect(creditKey(teamCredit([lead, mona], stages, 'en'))).toBe(a);
    expect(creditKey(teamCredit([lead, { ...mona, stageIds: ['p:2'] }], stages, 'en'))).not.toBe(a);
    expect(creditKey(teamCredit([lead, { ...mona, role: 'viewer' }], stages, 'en'))).not.toBe(a);
    expect(creditKey(teamCredit([lead, mona, omar], stages, 'en'))).not.toBe(a);
  });
});
