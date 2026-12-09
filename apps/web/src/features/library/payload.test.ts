import { describe, expect, it, vi } from 'vitest';
import { librarySchema, type Library } from '@casecapture/shared';
import type { CustomTemplate, LearnedItem, PairItem, PhotoCorrection } from '@/storage/db';
import { LIBRARY_PAIRS_SENT_MAX, buildLibraryPayload, hashLibrary, hashLibraryNews, isEmptyLibrary, stableJson, type LibraryRows } from './payload';
import { addOwn, changeOwn, emptyMyToothOptions, type MyToothOptions } from '@/features/specialties/widgets/toothOptionsConfig';

const learned = (field: string, value: string, over: Partial<LearnedItem> = {}): LearnedItem => ({
  id: `${field}::${value.toLowerCase()}`,
  field,
  value,
  count: 3,
  lastUsed: 1000,
  custom: false,
  pinned: false,
  hidden: false,
  ...over,
});
const side = (field: string, value: string) => `${field}=${value.toLowerCase()}`;
const pair = (a: string, b: string, count = 2): PairItem => {
  const [x, y] = a < b ? [a, b] : [b, a];
  return { id: `${x}||${y}`, a: x, b: y, count };
};
const template = (over: Partial<CustomTemplate> = {}): CustomTemplate => ({
  id: 'ortho',
  name: 'Ortho',
  nameAr: 'تقويم',
  icon: 'smile',
  desc: 'mine',
  descAr: 'لي',
  titles: { problem: 'Problem list', steps: 'Steps', plan: 'Plan' },
  problem: [{ label: 'Skeletal', presets: ['Class II'], slot: 0 }],
  steps: [],
  plan: [{ label: 'Appliance', presets: ['Braces'] }],
  findings: ['Crowding'],
  cc: [],
  caseTypes: [],
  photoCats: [],
  shots: [],
  widgets: [],
  builtIn: false,
  baseId: 'ortho',
  updatedAt: 5,
  ...over,
});
const correction = (over: Partial<PhotoCorrection> = {}): PhotoCorrection => ({ id: 7, specialty: 'ortho', features: [0.1, 0.2], nameHint: 'ahmed ali front', from: 'extraoral', to: 'intraoral', at: 99, ...over });
const rows = (over: Partial<LibraryRows> = {}): LibraryRows => ({ templates: [], learned: [], pairs: [], corrections: [], ...over });

const FINDINGS = 'ortho|findings';
const PLAN = 'ortho|plan.appliance';

/** The whole request body as one string: what a curious server could read. */
const body = (lib: Library | null) => JSON.stringify(lib);

describe('what the library may tell the server (privacy)', () => {
  it('sends a clinical word the app knew (built-in or preset chip), with how it was used', () => {
    const lib = buildLibraryPayload(rows({ learned: [learned(FINDINGS, 'Crowding', { count: 9, pinned: true })] }))!;
    expect(lib.learned).toEqual([{ id: 'ortho|findings::crowding', field: FINDINGS, value: 'Crowding', count: 9, lastUsed: 1000, custom: false, pinned: true, hidden: false }]);
  });

  it('NEVER sends a word the dentist typed themselves (custom), however often it was used', () => {
    const typed = learned(FINDINGS, 'Mrs Hanan Mahmoud cracked 36', { custom: true, count: 50 });
    const lib = buildLibraryPayload(rows({ learned: [typed, learned(FINDINGS, 'Crowding')] }))!;
    expect(lib.learned.map((l) => l.value)).toEqual(['Crowding']);
    expect(body(lib)).not.toContain('Hanan');
  });

  it('NEVER sends a row of the chief-complaint field (`|cc`) or of a field the server does not list', () => {
    const lib = buildLibraryPayload(
      rows({
        learned: [learned('ortho|cc', 'my front tooth hurts', { custom: false }), learned('ortho|notes', 'free text', { custom: false }), learned('ortho|findings', 'Crowding')],
      }),
    )!;
    expect(lib.learned.map((l) => l.field)).toEqual(['ortho|findings']);
    expect(body(lib)).not.toContain('front tooth');
    expect(body(lib)).not.toContain('free text');
  });

  it('NEVER sends a pair that touches a typed word, a chief-complaint word or an unlisted field', () => {
    const preset = learned(FINDINGS, 'Crowding');
    const preset2 = learned(PLAN, 'Braces');
    const typed = learned(PLAN, 'Hanan special', { custom: true });
    const cc = learned('ortho|cc', 'toothache', { custom: false });
    const ok = pair(side(FINDINGS, 'Crowding'), side(PLAN, 'Braces'), 5);
    const touchesTyped = pair(side(FINDINGS, 'Crowding'), side(PLAN, 'Hanan special'), 9);
    const touchesCc = pair(side(FINDINGS, 'Crowding'), side('ortho|cc', 'toothache'), 9);
    const unknownLearnedRow = pair(side(FINDINGS, 'Crowding'), side(PLAN, 'Never used word'), 9);
    const lib = buildLibraryPayload(rows({ learned: [preset, preset2, typed, cc], pairs: [ok, touchesTyped, touchesCc, unknownLearnedRow] }))!;
    expect(lib.pairs).toEqual([{ id: ok.id, a: ok.a, b: ok.b, count: 5 }]);
    expect(body(lib)).not.toContain('Hanan');
    expect(body(lib).toLowerCase()).not.toContain('toothache');
    expect(body(lib).toLowerCase()).not.toContain('never used word');
  });

  it('keeps only the 3,000 most used pairs', () => {
    const F = 'op|findings';
    const items: LearnedItem[] = [];
    const pairs: PairItem[] = [];
    const name = (i: number) => 'c' + String(i).padStart(2, '0');
    for (let i = 0; i < 80; i++) items.push(learned(F, name(i)));
    let n = 0;
    // 80 chips make 3,160 pairs; the pair made last has the highest count, so the 160 least used must be the ones left out
    for (let i = 0; i < 80; i++) for (let j = i + 1; j < 80; j++) pairs.push(pair(side(F, name(i)), side(F, name(j)), ++n));
    const lib = buildLibraryPayload(rows({ learned: items, pairs }))!;
    expect(lib.pairs).toHaveLength(LIBRARY_PAIRS_SENT_MAX);
    expect(Math.min(...lib.pairs.map((p) => p.count))).toBe(161);
  });

  it('a correction goes without its file-name hint and without the device row number', () => {
    const lib = buildLibraryPayload(rows({ corrections: [correction({ nameHint: 'ahmed ali front' }), correction({ id: 8, nameHint: 'mona hassan', at: 100 })] }))!;
    expect(lib.corrections).toHaveLength(2);
    for (const c of lib.corrections) {
      expect(c.nameHint).toBe('');
      expect('id' in c).toBe(false);
    }
    expect(body(lib)).not.toMatch(/ahmed|mona|hassan/i);
  });

  it('a correction carries the kind and the photo fingerprint (64 numbers) and nothing about the photo itself', () => {
    const embed = 'A'.repeat(86) + '==';
    const lib = buildLibraryPayload(rows({ corrections: [correction({ kind: 'intra', embed })] }))!;
    expect(lib.corrections[0]).toMatchObject({ kind: 'intra', embed, nameHint: '' });
    expect(librarySchema.safeParse(lib).success).toBe(true);
    // a fingerprint that is not exactly 64 numbers, or a kind that is not one, is left out with its row
    expect(buildLibraryPayload(rows({ corrections: [correction({ kind: 'intra', embed: 'abc' })] }))!.corrections).toHaveLength(0);
    expect(buildLibraryPayload(rows({ corrections: [correction({ kind: 'steps' })] }))!.corrections).toHaveLength(0);
  });

  it('sends the 700 newest corrections at most, so the whole file stays small enough (each carries a fingerprint)', () => {
    const embed = 'A'.repeat(86) + '==';
    const many = Array.from({ length: 900 }, (_, i) => correction({ id: i, at: 1000 + i, features: [i], kind: 'face', embed }));
    const lib = buildLibraryPayload(rows({ corrections: many }))!;
    expect(lib.corrections).toHaveLength(700);
    expect(Math.min(...lib.corrections.map((c) => c.at))).toBe(1200);
    expect(new TextEncoder().encode(JSON.stringify(lib)).length).toBeLessThan(512 * 1024);
  });

  it('the same correction twice is one', () => {
    const lib = buildLibraryPayload(rows({ corrections: [correction({ id: 1 }), correction({ id: 2, nameHint: 'other' })] }))!;
    expect(lib.corrections).toHaveLength(1);
  });

  it('no case, photo or patient field can be in the request: only the four known lists', () => {
    const lib = buildLibraryPayload(
      rows({
        templates: [template({ ...({ patientName: 'Hanan', notes: 'secret', cases: [1] } as object) })],
        learned: [learned(FINDINGS, 'Crowding')],
        pairs: [],
        corrections: [correction()],
      }),
    )!;
    expect(Object.keys(lib).sort()).toEqual(['corrections', 'learned', 'pairs', 'templates', 'v']);
    expect(body(lib)).not.toMatch(/patientName|secret|Hanan|"cases"|blob|thumb/);
    // and the server's own format accepts it
    expect(librarySchema.safeParse(lib).success).toBe(true);
  });
});

describe('what a template carries', () => {
  it('sends every template, with the fields the shared format knows', () => {
    const lib = buildLibraryPayload(rows({ templates: [template(), template({ id: 'endo', baseId: 'endo', name: 'Endo' })] }))!;
    expect(lib.templates.map((t) => t.id)).toEqual(['endo', 'ortho']);
  });

  it('a template with a field this version does not know still goes, without that field', () => {
    const lib = buildLibraryPayload(rows({ templates: [template({ ...({ futureField: 1 } as object) })] }))!;
    expect(lib.templates).toHaveLength(1);
    expect('futureField' in lib.templates[0]!).toBe(false);
  });
});

describe('a row that breaks a limit is left out on its own', () => {
  it('drops a template whose label is too long and keeps the rest of the file', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const lib = buildLibraryPayload(rows({ templates: [template({ name: 'x'.repeat(201) }), template({ id: 'endo', baseId: 'endo', name: 'Endo' })], learned: [learned(FINDINGS, 'Crowding')] }))!;
    expect(lib.templates.map((t) => t.id)).toEqual(['endo']);
    expect(lib.learned).toHaveLength(1);
    warn.mockRestore();
  });

  it('drops a learned value over 200 characters and a correction with a malformed category', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const lib = buildLibraryPayload(rows({ learned: [learned(FINDINGS, 'v'.repeat(201)), learned(FINDINGS, 'Crowding')], corrections: [correction({ from: 'has space!' }), correction({ at: 1 })] }))!;
    expect(lib.learned.map((l) => l.value)).toEqual(['Crowding']);
    expect(lib.corrections).toHaveLength(1);
    warn.mockRestore();
  });

  it('the result always passes the shared schema (and the warning never repeats a value)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const lib = buildLibraryPayload(rows({ templates: [template({ name: 'SECRET-NAME'.padEnd(250, 'x') })] }))!;
    expect(librarySchema.safeParse(lib).success).toBe(true);
    for (const call of warn.mock.calls) expect(JSON.stringify(call)).not.toContain('SECRET-NAME');
    warn.mockRestore();
  });
});

describe('a stable file and fingerprint', () => {
  it('the same rows in another order give the same fingerprint', async () => {
    const a = buildLibraryPayload(rows({ learned: [learned(FINDINGS, 'Crowding'), learned(PLAN, 'Braces')] }))!;
    const b = buildLibraryPayload(rows({ learned: [learned(PLAN, 'Braces'), learned(FINDINGS, 'Crowding')] }))!;
    expect(await hashLibrary(a)).toBe(await hashLibrary(b));
    expect(stableJson({ b: 1, a: { d: 1, c: 2 } })).toBe('{"a":{"c":2,"d":1},"b":1}');
  });

  it('a change of one count changes the fingerprint; an empty library is recognised', async () => {
    const a = buildLibraryPayload(rows({ learned: [learned(FINDINGS, 'Crowding', { count: 1 })] }))!;
    const b = buildLibraryPayload(rows({ learned: [learned(FINDINGS, 'Crowding', { count: 2 })] }))!;
    expect(await hashLibrary(a)).not.toBe(await hashLibrary(b));
    expect(isEmptyLibrary(buildLibraryPayload(rows())!)).toBe(true);
    expect(isEmptyLibrary(a)).toBe(false);
  });
});

describe('the news fingerprint (what another device would take in as new)', () => {
  const news = (over: Partial<LibraryRows>) => hashLibraryNews(buildLibraryPayload(rows(over))!);
  const base = (): Partial<LibraryRows> => ({
    templates: [template()],
    learned: [learned(FINDINGS, 'Crowding'), learned(PLAN, 'Braces')],
    pairs: [pair(side(FINDINGS, 'Crowding'), side(PLAN, 'Braces'), 2)],
    corrections: [correction()],
  });
  const tooth = (name: string, at: number): MyToothOptions =>
    changeOwn(addOwn(emptyMyToothOptions(), 'plan', 'u_aaaaaaa1', at), 'plan', 'u_aaaaaaa1', { label: { en: name, ar: name } }, at + 1);

  it('a count, a last-used time or a pair (new, changed or gone) is not news', async () => {
    const before = await news(base());
    expect(await news({ ...base(), learned: [learned(FINDINGS, 'Crowding', { count: 40, lastUsed: 9999 }), learned(PLAN, 'Braces', { count: 7 })] })).toBe(before);
    expect(await news({ ...base(), pairs: [pair(side(FINDINGS, 'Crowding'), side(PLAN, 'Braces'), 50)] })).toBe(before);
    expect(await news({ ...base(), pairs: [] })).toBe(before);
    // pinned/hidden change on a value that exists: the other devices leave an existing value as it is, so it is not news either
    expect(await news({ ...base(), learned: [learned(FINDINGS, 'Crowding', { pinned: true }), learned(PLAN, 'Braces', { hidden: true })] })).toBe(before);
  });

  it('a new learned value, a new correction, a template change and a tooth-options change are news', async () => {
    const before = await news(base());
    expect(await news({ ...base(), learned: [...base().learned!, learned(FINDINGS, 'Spacing')] })).not.toBe(before);
    expect(await news({ ...base(), corrections: [correction(), correction({ at: 100 })] })).not.toBe(before);
    expect(await news({ ...base(), corrections: [] })).not.toBe(before);
    expect(await news({ ...base(), templates: [template({ name: 'Renamed', updatedAt: 6 })] })).not.toBe(before);
    expect(await news({ ...base(), templates: [] })).not.toBe(before);
    expect(await news({ ...base(), toothOptions: tooth('Splint', 1000) })).not.toBe(before);
    expect(await news({ ...base(), toothOptions: tooth('Splint', 1000) })).not.toBe(await news({ ...base(), toothOptions: tooth('Splints', 1000) }));
  });

  it('is the same whatever the order of the rows, and a correction counts by identity (the row number and file-name hint do not matter)', async () => {
    const a = await news({ ...base(), learned: [learned(PLAN, 'Braces'), learned(FINDINGS, 'Crowding')], templates: [template({ id: 'z', baseId: 'z' }), template()] });
    const b = await news({ ...base(), templates: [template(), template({ id: 'z', baseId: 'z' })] });
    expect(a).toBe(b);
    expect(await news({ ...base(), corrections: [correction({ id: 99, nameHint: 'other' })] })).toBe(await news(base()));
  });

  it('is not the full fingerprint (the two never stand for each other)', async () => {
    const lib = buildLibraryPayload(rows(base()))!;
    expect(await hashLibraryNews(lib)).not.toBe(await hashLibrary(lib));
  });
});
