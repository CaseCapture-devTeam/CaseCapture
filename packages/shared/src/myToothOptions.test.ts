import { describe, expect, it } from 'vitest';
import {
  MY_TOOTH_OPTIONS_KEY,
  MY_TOOTH_OPTION_LIMITS,
  emptyMyToothOptions,
  isMyToothOptionsEmpty,
  isOwnOptionId,
  myToothOptionsFits,
  myToothOptionsSchema,
  parseMyToothOptions,
  type MyToothOptions,
} from './myToothOptions.js';
import { librarySchema } from './library.js';

const l = (x: string) => ({ en: x, ar: x });
const own = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: l(id), ...extra });
const mine = (over: Partial<MyToothOptions> = {}): MyToothOptions => ({ ...emptyMyToothOptions(), updatedAt: 1_790_000_000_000, ...over });
const word = (n: number) => `u_${n.toString(36).padStart(8, '0')}`;

describe("MyToothOptions (a dentist's own tooth-chart options)", () => {
  it('uses a kv key that is a plain library setting', () => {
    expect(MY_TOOTH_OPTIONS_KEY).toBe('toothOptions.mine');
  });

  it('knows an own id: dotted, at most three words, the last one `u_` + 8 base36 characters', () => {
    expect(isOwnOptionId('u_ab12cd34')).toBe(true);
    expect(isOwnOptionId('extraction.u_ab12cd34')).toBe(true);
    expect(isOwnOptionId('extraction.surgical.u_ab12cd34')).toBe(true);
    expect(isOwnOptionId('extraction')).toBe(false);
    expect(isOwnOptionId('u_AB12cd34')).toBe(false);
    expect(isOwnOptionId('u_ab12cd3')).toBe(false);
    expect(isOwnOptionId('a.b.c.u_ab12cd34')).toBe(false);
  });

  it('accepts an empty set and a filled one (strict schema)', () => {
    expect(myToothOptionsSchema.safeParse(emptyMyToothOptions()).success).toBe(true);
    const m = mine({
      findings: [own('u_ab12cd34', { mark: { badge: 'Ab', color: 'red' } }), own('caries.u_ab12cd35', { short: l('x'), mark: { shape: 'dot' } })] as MyToothOptions['findings'],
      plan: [own('u_ab12cd36', { retired: true, mark: { shape: 'crown' } })] as MyToothOptions['plan'],
      hidden: ['plan:extraction.simple'],
      firstBySpecialty: { ortho: { plan: ['u_ab12cd36', 'extraction'] } },
    });
    expect(myToothOptionsSchema.safeParse(m).success).toBe(true);
  });

  it('refuses what does not belong: a built-in id as an own option, unknown keys, a shape of the other chart, a long label, children', () => {
    const bad = (m: unknown) => expect(myToothOptionsSchema.safeParse(m).success).toBe(false);
    bad(mine({ findings: [own('caries')] }));
    bad({ ...mine(), extra: 1 });
    bad(mine({ findings: [own('u_ab12cd34', { children: [] })] }));
    bad(mine({ findings: [own('u_ab12cd34', { mark: { shape: 'veneer' } })] })); // a plan-only shape on the findings chart
    bad(mine({ findings: [own('u_ab12cd34', { label: l('x'.repeat(61)) })] }));
    bad(mine({ findings: [own('u_ab12cd34', { mark: { badge: 'abcd' } })] }));
    bad(mine({ findings: [own('u_ab12cd34'), own('u_ab12cd34')] }));
    bad(mine({ hidden: ['plan:a', 'plan:a'] }));
    bad(mine({ hidden: ['a'] })); // a hidden option names its chart
    bad({ ...mine(), v: 2 });
  });

  it('limits the active own options of a chart to 40 (retired ones do not count) and the whole list to 120', () => {
    const forty = Array.from({ length: 40 }, (_, i) => own(word(i)));
    expect(myToothOptionsSchema.safeParse(mine({ findings: forty })).success).toBe(true);
    expect(myToothOptionsSchema.safeParse(mine({ findings: [...forty, own(word(99))] })).success).toBe(false);
    expect(myToothOptionsSchema.safeParse(mine({ findings: [...forty, own(word(99), { retired: true })] })).success).toBe(true);
    const many = Array.from({ length: 121 }, (_, i) => own(word(i), { retired: true }));
    expect(myToothOptionsSchema.safeParse(mine({ findings: many })).success).toBe(false);
    expect(MY_TOOTH_OPTION_LIMITS.active).toBe(40);
  });

  it('holds the dentist own whole-mouth treatments (for problems not on a tooth): flat roots with the plan group they go in, read tolerantly', () => {
    const w = { id: word(1), label: l('Habit breaker'), mark: { badge: 'HB', color: 'cyan' }, row: 'Appliance' };
    expect(myToothOptionsSchema.safeParse(mine({ whole: [w] })).success).toBe(true);
    expect(isMyToothOptionsEmpty(mine({ whole: [w] }))).toBe(false);
    expect(isMyToothOptionsEmpty(mine({ whole: [] }))).toBe(true);
    // a sub-option, a built-in id, an unknown key or a long group name is refused
    expect(myToothOptionsSchema.safeParse(mine({ whole: [{ ...w, id: `${word(1)}.${word(2)}` }] })).success).toBe(false);
    expect(myToothOptionsSchema.safeParse(mine({ whole: [{ ...w, id: 'rme' }] })).success).toBe(false);
    expect(myToothOptionsSchema.safeParse(mine({ whole: [{ ...w, patient: 'x' } as never] })).success).toBe(false);
    expect(myToothOptionsSchema.safeParse(mine({ whole: [{ ...w, row: 'x'.repeat(61) }] })).success).toBe(false);
    // 40 active at most
    const many = Array.from({ length: 41 }, (_, i) => ({ id: word(i + 1), label: l(`T${i}`) }));
    expect(myToothOptionsSchema.safeParse(mine({ whole: many })).success).toBe(false);
    // read tolerantly: a bad entry goes, the rest stays, and a file without the section reads as before
    const read = parseMyToothOptions({ ...mine(), whole: [w, { id: 'nope' }, { ...w, id: word(2), row: 5 }, { ...w, id: `${word(1)}.${word(3)}` }] });
    expect(read.whole?.map((x) => [x.id, x.row])).toEqual([
      [word(1), 'Appliance'],
      [word(2), undefined],
    ]);
    expect(parseMyToothOptions({ ...mine() }).whole).toBeUndefined();
  });

  it('reads what is stored tolerantly: nothing, garbage and old shapes never throw; a bad entry is dropped on its own', () => {
    for (const raw of [undefined, null, 7, 'x', [], {}]) expect(parseMyToothOptions(raw)).toEqual(emptyMyToothOptions());
    const got = parseMyToothOptions({
      v: 9,
      findings: [own('u_ab12cd34'), own('caries'), { id: 'u_ab12cd35' }, 5, own('u_ab12cd34'), own('u_ab12cd36', { mark: { shape: 'veneer' } })],
      plan: 'no',
      hidden: ['plan:extraction.simple', 4, 'bad id', 'extraction.simple', 'plan:extraction.simple', 'other:x'],
      firstBySpecialty: { ortho: { plan: ['extraction', 'a.b', 3] }, 'Bad Id': { plan: ['x'] }, perio: 'x' },
      updatedAt: 12.7,
    });
    expect(got.findings.map((n) => n.id)).toEqual(['u_ab12cd34', 'u_ab12cd36']);
    expect(got.findings[1]!.mark).toBeUndefined(); // a bad mark is dropped, the option stays
    expect(got.hidden).toEqual(['plan:extraction.simple']);
    expect(got.firstBySpecialty).toEqual({ ortho: { plan: ['extraction'] } });
    expect(got.updatedAt).toBe(12);
    expect(myToothOptionsSchema.safeParse(got).success).toBe(true);
  });

  it('applies the limits while reading (40 active, retired ones kept)', () => {
    const list = [...Array.from({ length: 45 }, (_, i) => own(word(i))), own(word(100), { retired: true })];
    const got = parseMyToothOptions({ findings: list });
    expect(got.findings.filter((n) => !n.retired)).toHaveLength(40);
    expect(got.findings.some((n) => n.retired)).toBe(true);
  });

  it('knows when it holds nothing and when it fits the library', () => {
    expect(isMyToothOptionsEmpty(null)).toBe(true);
    expect(isMyToothOptionsEmpty(mine())).toBe(true);
    expect(isMyToothOptionsEmpty(mine({ hidden: ['x'] }))).toBe(false);
    expect(myToothOptionsFits(mine())).toBe(true);
  });

  it('is one optional section of the library file: a file without it stays valid, one with it is checked, a huge one is refused', () => {
    const base = { v: 1, templates: [], learned: [], pairs: [], corrections: [] };
    expect(librarySchema.safeParse(base).success).toBe(true);
    expect(librarySchema.safeParse({ ...base, toothOptions: mine({ findings: [own('u_ab12cd34')] }) }).success).toBe(true);
    expect(librarySchema.safeParse({ ...base, toothOptions: { ...mine(), extra: 1 } }).success).toBe(false);
    const fat = mine({ hidden: Array.from({ length: 400 }, (_, i) => `plan:q${String(i).padStart(3, '0')}${'x'.repeat(27)}.${'w'.repeat(31)}.${'e'.repeat(31)}`) });
    expect(JSON.stringify(fat).length).toBeGreaterThan(MY_TOOTH_OPTION_LIMITS.bytes);
    expect(librarySchema.safeParse({ ...base, toothOptions: fat }).success).toBe(false);
  });

  it('cannot hold a patient: unknown keys are refused', () => {
    expect(myToothOptionsSchema.safeParse(mine({ findings: [own('u_ab12cd34', { note: 'Ahmed Ali 0100' })] })).success).toBe(false);
  });
});
