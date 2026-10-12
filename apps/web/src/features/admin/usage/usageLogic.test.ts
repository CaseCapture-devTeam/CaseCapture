// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEFAULT_HOSTING_PRICES } from '@casecapture/shared';
import { CSV_BOM, csvCell, dentistViews, dentistsCsv, draftToPrices, heavyDentists, median, parsePrice, pricesToDraft, toCsv, topCost } from './usageLogic';
import { makeDentists } from './fixture';

const views = () => dentistViews(makeDentists().dentists, 1, DEFAULT_HOSTING_PRICES);

describe('the dentists table data', () => {
  it("works out each dentist's monthly cost and sorts the heaviest first", () => {
    const top = topCost(views(), 3);
    expect(top.map((v) => v.name)).toEqual(['Dr Ahmed Samir', 'Dr Mona Fathy', 'Dr Karim Zaher']);
    expect(top[0]!.cost).toBeCloseTo(2.82 + 0.31 * 0.015, 6);
  });

  it('finds the median and the dentists far above it (20 x the typical, at least 500 requests)', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBe(0);
    const { heavy, typical } = heavyDentists(views());
    expect(typical).toBe(60_000);
    expect(heavy.map((v) => v.name)).toEqual(['Dr Ahmed Samir', 'Dr Mona Fathy', 'Dr Karim Zaher']);
  });

  it('says nothing about "typical" with fewer than five active dentists', () => {
    expect(heavyDentists(views().slice(0, 4)).heavy).toEqual([]);
  });
});

describe('the CSV file', () => {
  it('starts with a byte-order mark, uses CRLF and quotes what needs quoting', () => {
    const text = toCsv(['a', 'b'], [['x,y', 'say "hi"'], [1.5, null]]);
    expect(text.startsWith(CSV_BOM)).toBe(true);
    expect(text).toBe(`${CSV_BOM}a,b\r\n"x,y","say ""hi"""\r\n1.5,\r\n`);
  });

  it('keeps a name from running as a spreadsheet formula', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('Dr Mona')).toBe('Dr Mona');
  });

  it('writes one line per dentist with plain numbers', () => {
    const csv = dentistsCsv(views().slice(0, 2), {
      header: ['Dentist', 'Specialty', 'Governorate', 'Requests', 'Rows read', 'Files (GB)', 'Cost (USD a month)', 'Last seen'],
      removed: 'Account removed',
      specialty: (id) => id.toUpperCase(),
      governorate: (code) => code,
    });
    const lines = csv.slice(1).trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('Dr Ahmed Samir,ORTHODONTICS,cairo,2000000,20000000,0.31,2.8247,2026-10-12');
  });

  it('names an account that no longer exists', () => {
    const v = { ...views()[0]!, name: null };
    expect(dentistsCsv([v], { header: ['n'], removed: 'Account removed', specialty: (s) => s, governorate: (g) => g })).toContain('Account removed,');
  });
});

describe('the price boxes', () => {
  it('reads plain, comma and Arabic numbers from 0 to 1,000,000 with at most 4 decimals', () => {
    expect(parsePrice('0.3')).toBe(0.3);
    expect(parsePrice('1,000')).toBe(1000);
    expect(parsePrice('٠٫٣')).toBe(0.3);
    expect(parsePrice('0.0001')).toBe(0.0001);
    expect(parsePrice('1000000')).toBe(1_000_000);
  });

  it('refuses text, negatives, too many decimals and too big numbers', () => {
    for (const bad of ['', 'abc', '-1', '1.23456', '1000000.01', '1e3', '1.']) expect(parsePrice(bad), bad).toBeNull();
  });

  it('turns the whole list into boxes and back, stamping the check day', () => {
    const draft = pricesToDraft(DEFAULT_HOSTING_PRICES);
    expect(Object.keys(draft)).toHaveLength(10);
    const { prices, invalid } = draftToPrices(draft, '2026-10-12');
    expect(invalid).toEqual({});
    expect(prices).toEqual({ ...DEFAULT_HOSTING_PRICES, checkedAt: '2026-10-12' });
  });

  it('names every box that is not a number and gives no list', () => {
    const draft = { ...pricesToDraft(DEFAULT_HOSTING_PRICES), 'cloudflare.requestsPerM': 'x', 'managed.monthlyUsd': '-3' };
    const { prices, invalid } = draftToPrices(draft, '2026-10-12');
    expect(prices).toBeNull();
    expect(Object.keys(invalid).sort()).toEqual(['cloudflare.requestsPerM', 'managed.monthlyUsd']);
  });
});
