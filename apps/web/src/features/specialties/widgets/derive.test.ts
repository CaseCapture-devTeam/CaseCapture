/**
 * A choice that fills itself from another tool ("derived default with provenance"): stored exactly like a plain choice, read with a
 * value from the source until the dentist picks one of his own.
 */
import { describe, expect, it } from 'vitest';
import { typeMatches, resolveInputs, type BandReading } from './inputs';
import { both, interpret, isFilled, parseWidgetData, readingTable, suggestions, toTable, type ReadContext, type WidgetSchema } from './schema';

const SOURCE = { tool: 'ceph', label: both('ceph', 'السيفالومتري') };

const SCHEMA: WidgetSchema = {
  id: 'demo',
  version: 1,
  title: both('Demo'),
  slideTitle: both('Demo'),
  sections: [
    {
      id: 's',
      title: both('S'),
      fields: [
        {
          kind: 'select',
          key: 'cls',
          label: both('Skeletal class'),
          options: [
            { value: 'I', label: both('Class I') },
            { value: 'II', label: both('Class II') },
            { value: 'III', label: both('Class III') },
          ],
          derive: {
            from: SOURCE,
            inputs: {
              anb: { tool: 'ceph', key: 'anb', type: 'band', optional: true },
              confirmed: { tool: 'ceph', key: 'skeletalClass', type: 'choice', optional: true },
            },
            rule: (x) => {
              if (x.confirmed === 'I' || x.confirmed === 'II' || x.confirmed === 'III') return { value: x.confirmed as string, reason: both('confirmed') };
              const anb = x.anb as BandReading | undefined;
              if (!anb) return undefined;
              return { value: anb.at === 'high' ? 'II' : anb.at === 'low' ? 'III' : 'I', reason: both(`ANB ${anb.value}`) };
            },
          },
        },
        { kind: 'number', key: 'oj', label: both('Overjet'), min: -10, max: 20 },
      ],
    },
  ],
};

const band = (value: number, at: BandReading['at']): BandReading => ({ value, at, label: both(`ANB ${value}`), display: both(`${value}°`), abbr: 'ANB' });
const ctxWith = (anb?: BandReading, confirmed?: string): ReadContext => ({
  external: (tool, key) => (tool === 'ceph' && key === 'skeletalClass' ? confirmed : undefined),
  externalBand: (tool, key) => (tool === 'ceph' && key === 'anb' ? anb : undefined),
});

describe('a choice with a derived default', () => {
  it('reads the value the source gives when the dentist has not chosen, and says where it came from', () => {
    const r = interpret(SCHEMA, {}, ctxWith(band(6, 'high'))).fields.cls!;
    expect(r.filled).toBe(true);
    expect(r.value).toBe('II');
    expect(r.display.en).toBe('Class II');
    expect(r.derivedFrom).toEqual({ tool: 'ceph', label: SOURCE.label, reason: both('ANB 6') });
    expect(r.sourceNow).toBeUndefined();
    expect(r.suggest).toEqual([]);
    expect(r.derived).toBeUndefined(); // that flag is the "(calculated)" mark of a number: a derived choice prints no suffix
  });

  it('a stored value wins, and nothing is said about the source when it agrees', () => {
    const r = interpret(SCHEMA, { cls: 'II' }, ctxWith(band(6, 'high'))).fields.cls!;
    expect(r.value).toBe('II');
    expect(r.derivedFrom).toBeUndefined();
    expect(r.sourceNow).toBeUndefined();
  });

  it('a stored value that differs from the source carries what the source says now', () => {
    const r = interpret(SCHEMA, { cls: 'I' }, ctxWith(band(6, 'high'))).fields.cls!;
    expect(r.value).toBe('I');
    expect(r.derivedFrom).toBeUndefined();
    expect(r.sourceNow).toEqual({ value: 'II', label: both('Class II'), reason: both('ANB 6') });
  });

  it('without the source it is an ordinary empty choice, and an ordinary stored choice', () => {
    const empty = interpret(SCHEMA, {}, undefined).fields.cls!;
    expect(empty.filled).toBe(false);
    expect(empty.derivedFrom).toBeUndefined();
    const noData = interpret(SCHEMA, {}, ctxWith(undefined)).fields.cls!;
    expect(noData.filled).toBe(false);
    const stored = interpret(SCHEMA, { cls: 'III' }, undefined).fields.cls!;
    expect(stored.value).toBe('III');
    expect(stored.sourceNow).toBeUndefined();
  });

  it('follows the source when it changes (nothing is stored)', () => {
    expect(interpret(SCHEMA, {}, ctxWith(band(-2, 'low'))).fields.cls!.value).toBe('III');
    expect(interpret(SCHEMA, {}, ctxWith(band(2, 'normal'))).fields.cls!.value).toBe('I');
  });

  it('uses the first source the rule names (the dentist’s confirmed class before the band)', () => {
    expect(interpret(SCHEMA, {}, ctxWith(band(6, 'high'), 'III')).fields.cls!.value).toBe('III');
  });

  it('a value the options do not know is never shown', () => {
    const odd: WidgetSchema = { ...SCHEMA, sections: [{ ...SCHEMA.sections[0]!, fields: [{ ...(SCHEMA.sections[0]!.fields[0] as never as { kind: 'select' }), derive: { from: SOURCE, inputs: {}, rule: () => ({ value: 'IV' }) } } as never] }] };
    expect(interpret(odd, {}, ctxWith(band(6, 'high'))).fields.cls!.filled).toBe(false);
  });

  it('is stored exactly like a plain choice: no key until the dentist picks, and the data parses as before', () => {
    const data = parseWidgetData(SCHEMA, { cls: 'II', oj: 3 });
    expect(data.cls).toBe('II');
    expect(parseWidgetData(SCHEMA, { oj: 3 })).not.toHaveProperty('cls');
    // an old app (no `derive` on the field) reads the same data as a plain choice
    const plain = { ...SCHEMA, sections: [{ ...SCHEMA.sections[0]!, fields: SCHEMA.sections[0]!.fields.map((f) => ({ ...f, derive: undefined })) }] } as WidgetSchema;
    expect(interpret(plain, { cls: 'II' }, undefined).fields.cls!.value).toBe('II');
  });

  it('never makes the tool "filled" by itself, and is not counted as filled data of its own', () => {
    const ctx = ctxWith(band(6, 'high'));
    expect(isFilled(SCHEMA, {})).toBe(false);
    expect(isFilled(SCHEMA, undefined)).toBe(false);
    expect(isFilled(SCHEMA, { oj: 3 })).toBe(true);
    const only = interpret(SCHEMA, {}, ctx);
    expect(only.filled).toBe(0);
    expect(only.derived).toBe(1);
    expect(only.sections[0]).toMatchObject({ filled: 0, derived: 1, total: 2 });
    const both_ = interpret(SCHEMA, { oj: 3 }, ctx);
    expect(both_.filled).toBe(1);
    expect(both_.derived).toBe(1);
    const pinned = interpret(SCHEMA, { cls: 'II', oj: 3 }, ctx);
    expect(pinned.filled).toBe(2);
    expect(pinned.derived).toBe(0);
  });

  it('counts as a value in the table and for other tools, with no “from ceph” suffix', () => {
    const ctx = ctxWith(band(6, 'high'));
    const t = toTable(SCHEMA, { oj: 3 }, 'en', ctx);
    expect(t.rows.map((r) => (typeof r[0] === 'string' ? r[0] : r[0]!.text))).toEqual(['Skeletal class', 'Overjet']);
    expect(JSON.stringify(t.rows)).not.toMatch(/ceph|calculated/i);
    const reading = interpret(SCHEMA, {}, ctx);
    expect(readingTable(SCHEMA.sections[0]!.fields, reading, 'en').rows).toHaveLength(1); // the table of the fields holds the derived row
  });

  it('gives no chips, even from a field whose reading is derived', () => {
    expect(suggestions(SCHEMA, {}, undefined, ctxWith(band(6, 'high')))).toEqual([]);
  });
});

describe('the band input', () => {
  const ref = { tool: 'ceph', key: 'anb', type: 'band' as const };

  it('is matched by an object with a number and a side', () => {
    expect(typeMatches('band', band(6, 'high'))).toBe(true);
    expect(typeMatches('band', { value: 6 })).toBe(false);
    expect(typeMatches('band', { value: 6, at: 'sideways' })).toBe(false);
    expect(typeMatches('band', 6)).toBe(false);
    expect(typeMatches('band', undefined)).toBe(false);
  });

  it('is read from the other tool’s bands, and is missing when the source is not there or is not graded', () => {
    const labelOf = () => undefined;
    expect(resolveInputs({ anb: ref }, () => undefined, labelOf, ctxWith(band(6, 'high'))).values.anb).toEqual(band(6, 'high'));
    const gone = resolveInputs({ anb: ref }, () => undefined, labelOf, ctxWith(undefined));
    expect(gone.values.anb).toBeUndefined();
    expect(gone.missing).toHaveLength(1);
    expect(resolveInputs({ anb: { ...ref, optional: true } }, () => undefined, labelOf, undefined).missing).toEqual([]);
  });
});
