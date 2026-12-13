/** Two small engine features: the `date` / `time` field kinds, and a `hidden` field that is kept (and can stand behind a proposal). */
import { describe, expect, it } from 'vitest';
import { both, interpret, isFilled, parseDate, parseTime, parseWidgetData, suggestions, toTable, type ProposalField, type SelectField, type WidgetSchema } from './schema';
import { additiveViolations, schemaShape } from './schemaKeys';
import { describeSections } from './normsKit';

const OPTIONS = [
  { value: 'a', label: both('Option A', 'الخيار أ'), suggest: [{ target: 'findings' as const, text: 'Chip A' }] },
  { value: 'b', label: both('Option B', 'الخيار ب'), tone: 'flag' as const },
];
const OLD: SelectField = { kind: 'select', key: 'old', label: both('Old question', 'سؤال قديم'), hidden: true, source: 'x', options: OPTIONS };
const NEW: ProposalField = {
  kind: 'proposal',
  key: 'now',
  label: both('The question', 'السؤال'),
  legacyKey: 'old',
  source: 'x',
  options: OPTIONS,
  inputs: { go: { key: 'go', type: 'choice', optional: true } },
  propose: (x) => (x.go === 'yes' ? { value: 'b', reason: both('because', 'لأن') } : undefined),
};
const SCHEMA: WidgetSchema = {
  id: 'demo',
  version: 1,
  title: both('Demo', 'تجربة'),
  slideTitle: both('Demo', 'تجربة'),
  sections: [
    {
      id: 's',
      title: both('S', 'س'),
      fields: [
        { kind: 'select', key: 'go', label: both('Go', 'اذهب'), options: [{ value: 'yes', label: both('Yes', 'نعم') }] },
        OLD,
        NEW,
        { kind: 'date', key: 'when', label: both('Date', 'التاريخ'), min: '2000-01-01', max: '2100-12-31' },
        { kind: 'time', key: 'at', label: both('Time', 'الوقت') },
      ],
    },
  ],
};

describe('date and time fields', () => {
  it('parse real dates and times into YYYY-MM-DD / HH:MM', () => {
    expect(parseDate('2026-09-30')).toBe('2026-09-30');
    expect(parseDate('2026-9-3')).toBe('2026-09-03');
    expect(parseDate('2026/09/30')).toBe('2026-09-30');
    expect(parseDate('٢٠٢٦-٠٩-٣٠')).toBe('2026-09-30');
    expect(parseDate('2026-09-30T16:40')).toBe('2026-09-30');
    expect(parseDate('2024-02-29')).toBe('2024-02-29');
    for (const bad of ['2026-02-30', '2025-02-29', '2026-13-01', '30/09/2026', 'yesterday', '', 5, null, undefined, '26-09-30']) expect(parseDate(bad), String(bad)).toBeUndefined();
    expect(parseTime('16:40')).toBe('16:40');
    expect(parseTime('9:05')).toBe('09:05');
    expect(parseTime('٠٩:٠٥')).toBe('09:05');
    expect(parseTime('2026-09-30T16:40')).toBe('16:40');
    expect(parseTime('16:40:15')).toBe('16:40');
    for (const bad of ['24:00', '12:60', 'noon', '1640', '', 5]) expect(parseTime(bad), String(bad)).toBeUndefined();
  });

  it('are stored as clean strings, read as a filled value, and printed as stored', () => {
    const d = parseWidgetData(SCHEMA, { when: '2026-9-3', at: '٠٩:٠٥' });
    expect(d.when).toBe('2026-09-03');
    expect(d.at).toBe('09:05');
    const r = interpret(SCHEMA, d);
    expect(r.fields.when.filled).toBe(true);
    expect(r.fields.when.display.en).toBe('2026-09-03');
    expect(isFilled(SCHEMA, { when: '2026-09-03' })).toBe(true);
    const rows = toTable(SCHEMA, d, 'en').rows.map((row) => row.map((c) => (typeof c === 'string' ? c : c.text)));
    expect(rows).toContainEqual(['Date', '2026-09-03', '']);
    expect(rows).toContainEqual(['Time', '09:05', '']);
  });

  it('keep what they cannot read (a text typed before the field existed), outside the range, and take it back when it fits', () => {
    const d = parseWidgetData(SCHEMA, { when: 'last Tuesday', at: '25:99' });
    expect(d.when).toBeUndefined();
    expect(d._flagged).toEqual({ when: 'last Tuesday', at: '25:99' });
    expect(interpret(SCHEMA, d).flagged.map((f) => f.key).sort()).toEqual(['at', 'when']);
    const out = parseWidgetData(SCHEMA, { when: '1999-12-31' });
    expect(out._flagged).toEqual({ when: '1999-12-31' });
    // saved again with the data as it was loaded: still there
    expect(parseWidgetData(SCHEMA, d)._flagged).toEqual(d._flagged);
  });

  it('are fields of their own kind in the shape check (a key may not change kind later)', () => {
    const shape = schemaShape(SCHEMA);
    expect(shape.fields.when.kind).toBe('date');
    expect(shape.fields.at.kind).toBe('time');
    expect(additiveViolations(shape, { ...shape, fields: { ...shape.fields, when: { kind: 'text' } } })).toEqual(['when: kind changed from date to text']);
  });
});

describe('a hidden field', () => {
  it('is kept through a load and save, but is not read into the table, the findings, the chips or the counts', () => {
    const d = parseWidgetData(SCHEMA, { old: 'b', go: 'yes' });
    expect(d.old).toBe('b');
    const r = interpret(SCHEMA, d);
    expect(r.fields.old.hidden).toBe(true);
    expect(r.fields.old.filled).toBe(true); // the value is real: other fields may read it
    expect(r.total).toBe(4); // the hidden field is not counted
    expect(r.filled).toBe(2); // go, and the question (read from the hidden one)
    expect(r.findings.map((f) => f.key)).toEqual(['now']); // reported once, not twice
  });

  it('keeps its choice that is no longer valid in _flagged like any other field', () => {
    expect(parseWidgetData(SCHEMA, { old: 'zzz' })._flagged).toEqual({ old: 'zzz' });
  });

  it('stays out of the review document', () => {
    expect(describeSections('canals', SCHEMA.sections).map((x) => x.key)).toEqual(['now']);
  });
});

describe('a proposal that stands in for an older hidden key', () => {
  it('shows the older answer as the dentist’s own choice while the new field is empty, and prints it once', () => {
    const r = interpret(SCHEMA, { old: 'a' });
    expect(r.fields.now.filled).toBe(true);
    expect(r.fields.now.value).toBe('a');
    expect(r.fields.now.proposal?.decision).toBe('chosen');
    const rows = toTable(SCHEMA, { old: 'a' }, 'en').rows.map((row) => row.map((c) => (typeof c === 'string' ? c : c.text)));
    expect(rows.filter((x) => x[1] === 'Option A')).toEqual([['The question', 'Option A', '']]);
    expect(JSON.stringify(rows)).not.toContain('Old question');
    // the chip the older answer gave before is still offered
    expect(suggestions(SCHEMA, { old: 'a' }).map((x) => x.text)).toEqual(['Chip A']);
    // the older value is untouched in storage
    expect(parseWidgetData(SCHEMA, { old: 'a' }).old).toBe('a');
    expect(parseWidgetData(SCHEMA, { old: 'a' }).now).toBeUndefined();
  });

  it('gives way to the new field as soon as the dentist has a value there, and keeps the old one', () => {
    const data = { old: 'a', now: { value: 'b', decision: 'overridden', suggested: 'a' } };
    const r = interpret(SCHEMA, data);
    expect(r.fields.now.value).toBe('b');
    expect(r.fields.now.proposal?.decision).toBe('overridden');
    expect(parseWidgetData(SCHEMA, data).old).toBe('a');
  });

  it('still proposes from the inputs, and an old value does not count as the proposal', () => {
    const r = interpret(SCHEMA, { old: 'a', go: 'yes' });
    expect(r.fields.now.proposal?.suggested?.value).toBe('b');
    expect(r.fields.now.proposal?.differs).toBe(true);
    expect(r.fields.now.value).toBe('a');
  });

  it('ignores an older value that is not an option of the new field', () => {
    expect(interpret(SCHEMA, { old: 'zzz' }).fields.now.filled).toBe(false);
  });
});
