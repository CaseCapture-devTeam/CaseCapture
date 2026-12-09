import { describe, expect, it } from 'vitest';
import { TOY, TOY_REPEAT } from './testSchema';
import {
  addGroup,
  compareNorm,
  moveGroup,
  removeGroup,
  rowTone,
  condMatches,
  formatNumber,
  interpret,
  isFilled,
  parseNumber,
  parseWidgetData,
  suggestions,
  toTable,
  both,
  type WidgetSchema,
} from './schema';

describe('numbers', () => {
  it('reads plain, decimal-comma, Arabic-Indic and signed numbers; rejects garbage', () => {
    expect(parseNumber('82')).toBe(82);
    expect(parseNumber(' 3.5 ')).toBe(3.5);
    expect(parseNumber('3,5')).toBe(3.5);
    expect(parseNumber('٨٢٫٥')).toBe(82.5);
    expect(parseNumber('−2')).toBe(-2);
    expect(parseNumber(7)).toBe(7);
    for (const bad of ['', ' ', 'abc', '1e3', '1.2.3', '--1', '12mm', NaN, Infinity, null, undefined, {}, [], true]) expect(parseNumber(bad)).toBeUndefined();
  });

  it('formats with the unit the way a dentist writes it', () => {
    expect(formatNumber(84, 1, '°')).toBe('84°');
    expect(formatNumber(3.5, 1, 'mm')).toBe('3.5 mm');
    expect(formatNumber(55, 1, '%')).toBe('55%');
    expect(formatNumber(2.04, 1)).toBe('2');
  });

  it('matches every bound of a condition', () => {
    expect(condMatches({ gt: 4 }, 4)).toBe(false);
    expect(condMatches({ gt: 4 }, 4.1)).toBe(true);
    expect(condMatches({ gte: 4 }, 4)).toBe(true);
    expect(condMatches({ gte: 1, lt: 4 }, 4)).toBe(false);
    expect(condMatches({ gte: 1, lt: 4 }, 1)).toBe(true);
    expect(condMatches({ lte: -1 }, -1)).toBe(true);
  });
});

describe('status against a norm', () => {
  it('mean ± sd: inside is normal, the edges are normal, outside is low or high, beyond two SD is marked', () => {
    const n = { mean: 82, sd: 2 };
    expect(compareNorm(80, n)).toEqual({ at: 'normal' });
    expect(compareNorm(84, n)).toEqual({ at: 'normal' });
    expect(compareNorm(79.9, n)).toEqual({ at: 'low', severity: 'mild' });
    expect(compareNorm(84.1, n)).toEqual({ at: 'high', severity: 'mild' });
    expect(compareNorm(77.9, n).severity).toBe('marked');
    expect(compareNorm(86.1, n).severity).toBe('marked');
    expect(compareNorm(86, n).severity).toBe('mild');
  });

  it('low–high range: inside is normal, outside is low or high', () => {
    const n = { low: 1, high: 3 };
    expect(compareNorm(1, n).at).toBe('normal');
    expect(compareNorm(3, n).at).toBe('normal');
    expect(compareNorm(0.9, n).at).toBe('low');
    expect(compareNorm(3.1, n)).toEqual({ at: 'high', severity: 'mild' });
    expect(compareNorm(5.1, n).severity).toBe('marked');
  });

  it('gives each field its status, wording and norm text', () => {
    const r = interpret(TOY, { sna: 85, snb: 80, oj: 7, free: 4 });
    expect(r.fields.sna.status).toBe('high');
    expect(r.fields.sna.interpretation?.en).toBe('Prognathic');
    expect(r.fields.sna.normText).toBe('82 ± 2°');
    expect(r.fields.snb.status).toBe('normal');
    expect(r.fields.oj.normText).toBe('1–3 mm');
    // a band tone overrides the norm: 7 mm is beyond the range AND marked "flag"
    expect(r.fields.oj.status).toBe('flag');
    expect(r.fields.oj.interpretation?.ar).toBe('واضح');
    // no norm, no bands: nothing to compare
    expect(r.fields.free.status).toBe('none');
    expect(r.fields.free.filled).toBe(true);
  });

  it('leaves empty fields unfilled and counts sections', () => {
    const r = interpret(TOY, { sna: 81 });
    expect(r.fields.snb.filled).toBe(false);
    expect(r.fields.snb.status).toBe('none');
    expect(r.sections[0]).toEqual({ id: 'a', filled: 1, derived: 0, total: 5, abnormal: 0 });
    expect(interpret(TOY, undefined).filled).toBe(0);
  });
});

describe('computed fields', () => {
  it('works ANB out from SNA and SNB while ANB is empty, and says so', () => {
    const r = interpret(TOY, { sna: 86, snb: 79.5 });
    expect(r.fields.anb.value).toBe(6.5);
    expect(r.fields.anb.derived).toBe(true);
    expect(r.fields.anb.status).toBe('high');
    expect(r.fields.anb.interpretation?.en).toBe('Class II');
    expect(r.headline?.en).toBe('Class II');
  });

  it('rounds so floating point never decides a threshold', () => {
    // 82.4 − 79.6 = 2.8000000000000114 in floating point
    expect(interpret(TOY, { sna: 82.4, snb: 79.6 }).fields.anb.value).toBe(2.8);
    // exactly ANB 4: still Class I (the norm ends at 4)
    expect(interpret(TOY, { sna: 84, snb: 80 }).fields.anb.interpretation?.en).toBe('Class I');
    expect(interpret(TOY, { sna: 84.5, snb: 80 }).fields.anb.interpretation?.en).toBe('Class II');
    expect(interpret(TOY, { sna: 80, snb: 80.5 }).fields.anb.interpretation?.en).toBe('Class III');
  });

  it('prefers the dentist’s own value over the calculation', () => {
    const r = interpret(TOY, { sna: 86, snb: 79.5, anb: 1 });
    expect(r.fields.anb.value).toBe(1);
    expect(r.fields.anb.derived).toBeUndefined();
    expect(r.fields.anb.interpretation?.en).toBe('Class I');
  });

  it('shows nothing when an input is missing or the result is not believable', () => {
    expect(interpret(TOY, { sna: 86 }).fields.anb.filled).toBe(false);
    expect(interpret(TOY, { sna: 110, snb: 50 }).fields.anb.filled).toBe(false); // 60° is out of range
  });

  it('does not count a calculated value as something the dentist entered', () => {
    expect(isFilled(TOY, { sna: 86, snb: 79.5 })).toBe(true);
    expect(isFilled(TOY, {})).toBe(false);
    expect(isFilled(TOY, undefined)).toBe(false);
  });
});

describe('selects, scores and teeth', () => {
  it('flags the marked answer and joins a multi-select', () => {
    const r = interpret(TOY, { molar: 'II', habits: ['digit', 'tongue'] });
    expect(r.fields.molar.status).toBe('flag');
    expect(r.fields.molar.display.en).toBe('Class II');
    expect(r.fields.habits.display).toEqual({ en: 'Digit, Tongue', ar: 'إصبع، لسان' });
    expect(interpret(TOY, { molar: 'I' }).fields.molar.status).toBe('normal');
  });

  it('adds weighted yes/no items and reads the band of the total', () => {
    expect(interpret(TOY, { risk: { snore: true } }).fields.risk).toMatchObject({ value: 1, status: 'normal' });
    expect(interpret(TOY, { risk: { snore: true, tired: true } }).fields.risk).toMatchObject({ value: 2, status: 'flag' });
    const heavy = interpret(TOY, { risk: { bp: true } }).fields.risk;
    expect(heavy.value).toBe(2);
    expect(heavy.interpretation?.en).toBe('High risk');
  });

  it('lists the chosen teeth in chart order', () => {
    const r = interpret(TOY, { xb: ['26', '11', '16'] });
    expect(r.fields.xb.value).toEqual(['16', '11', '26']);
    expect(r.fields.xb.display.en).toBe('16, 11, 26');
  });

  it('collects abnormal readings as findings, with a headline of the marked readings', () => {
    const r = interpret(TOY, { sna: 86, snb: 80, molar: 'II' });
    expect(r.findings.map((f) => f.key)).toEqual(['sna', 'anb', 'molar']);
    expect(r.findings[1]).toMatchObject({ status: 'high', severity: 'mild' });
    expect(r.headline?.en).toBe('Class II');
  });
});

describe('tolerant parsing', () => {
  it('coerces numeric strings and rounds', () => {
    const d = parseWidgetData(TOY, { sna: '83,5', snb: ' 80 ', oj: '٣٫٢٥٠٠٠٤' });
    expect(d.sna).toBe(83.5);
    expect(d.snb).toBe(80);
    expect(d.oj).toBe(3.25);
    expect(d.formatVersion).toBe(1);
  });

  it('drops invalid values without throwing and keeps unknown keys', () => {
    const d = parseWidgetData(TOY, { sna: 'abc', snb: 999, oj: null, molar: 'IV', habits: ['digit', 'x', 'digit'], risk: { snore: 'yes', tired: true, ghost: true }, xb: '16, 99, 11', note: '   ', future: { a: 1 }, formatVersion: 3 });
    expect(d.sna).toBeUndefined();
    expect(d.snb).toBeUndefined();
    expect('oj' in d).toBe(false);
    expect(d.molar).toBeUndefined();
    expect(d.habits).toEqual(['digit']);
    expect(d.risk).toEqual({ tired: true });
    expect(d.xb).toEqual(['16', '11']);
    expect(d.note).toBeUndefined();
    expect(d.future).toEqual({ a: 1 });
    expect(d.formatVersion).toBe(3);
  });

  it('survives anything stored: undefined, a string, an array, a number', () => {
    for (const junk of [undefined, null, 'x', 7, [], [1, 2], true]) {
      expect(parseWidgetData(TOY, junk)).toEqual({ formatVersion: 1 });
      expect(() => interpret(TOY, junk)).not.toThrow();
      expect(toTable(TOY, junk, 'en').rows).toEqual([]);
    }
  });

  it('cuts text to its length and turns a lone string into a multi-select', () => {
    expect(parseWidgetData(TOY, { note: 'abcdefghijklmnop' }).note).toBe('abcdefghij');
    expect(parseWidgetData(TOY, { habits: 'tongue' }).habits).toEqual(['tongue']);
  });

  it('keeps the dismissed suggestions list', () => {
    expect(parseWidgetData(TOY, { _dismissed: ['a', 3, 'b'] })._dismissed).toEqual(['a', 'b']);
  });
});

describe('table', () => {
  it('has one row per FILLED field only, flags the abnormal ones and drops the Norm column when no row has a norm', () => {
    const t = toTable(TOY, { sna: 85, free: 4 }, 'en');
    expect(t.head).toEqual(['Measure', 'Value', 'Norm', 'Interpretation']);
    expect(t.rows).toHaveLength(2);
    expect(t.rows[0]).toEqual(['SNA', { text: '85°', flag: true, status: 'high', direction: 'high', tone: 'warn' }, '82 ± 2°', { text: 'Prognathic', flag: true, status: 'high', direction: 'high', tone: 'warn' }]);
    // a number with no norm to compare with says nothing about its tone
    expect(t.rows[1]).toEqual(['Free', { text: '4', flag: false }, '', { text: '', flag: false }]);
    expect(t.readings).toBe(true);

    const plain = toTable(TOY, { habits: ['digit'] }, 'en');
    expect(plain.head).toEqual(['Measure', 'Value', 'Interpretation']);
    expect(plain.rows).toEqual([['Habits', { text: 'Digit', flag: false }, { text: '', flag: false }]]);
  });

  it('marks a calculated row and speaks Arabic when asked', () => {
    const en = toTable(TOY, { sna: 86, snb: 79.5 }, 'en');
    expect(en.rows.find((r) => String(r[0]).startsWith('ANB'))?.[0]).toBe('ANB (calculated)');
    const ar = toTable(TOY, { sna: 86, snb: 79.5 }, 'ar');
    expect(ar.head[0]).toBe('القياس');
    expect(ar.rows.find((r) => String(r[0]).startsWith('ANB'))?.[0]).toBe('ANB (محسوب)');
    expect(ar.rows[0][3]).toMatchObject({ text: 'بارز', flag: true });
  });

  it('keeps what each reading IS on its cells: normal, low, high, a marked reading and a flag (for a screen that draws the form look)', () => {
    const cellsOf = (data: Record<string, unknown>, label: string) => {
      const t = toTable(TOY, data, 'en');
      const row = t.rows.find((r) => String(typeof r[0] === 'string' ? r[0] : r[0].text).startsWith(label))!;
      return { value: row[1] as Extract<(typeof row)[number], object>, result: row.at(-1) as Extract<(typeof row)[number], object> };
    };
    // inside the norm: normal, green
    expect(cellsOf({ sna: 82 }, 'SNA').value).toMatchObject({ status: 'normal', tone: 'normal', flag: false });
    // above / below the norm: amber, with the direction as the status
    expect(cellsOf({ sna: 85 }, 'SNA').value).toMatchObject({ status: 'high', tone: 'warn', flag: true });
    expect(cellsOf({ sna: 78 }, 'SNA').value).toMatchObject({ status: 'low', tone: 'warn', flag: true });
    // the interpretation cell carries the same reading
    expect(cellsOf({ sna: 85 }, 'SNA').result).toMatchObject({ status: 'high', tone: 'warn' });
    // an option the schema flags is red
    expect(cellsOf({ molar: 'II' }, 'Molar').value).toMatchObject({ status: 'flag', tone: 'danger', flag: true });
  });

  it('a marked reading (severity "marked") is red, a mild one amber', () => {
    expect(rowTone({ status: 'high', severity: 'marked' })).toBe('danger');
    expect(rowTone({ status: 'low', severity: 'mild' })).toBe('warn');
    expect(rowTone({ status: 'flag' })).toBe('danger');
    expect(rowTone({ status: 'normal' })).toBeUndefined();
    expect(rowTone({ status: 'none' })).toBeUndefined();
  });

  it('shows a chosen option as its own answer (flagged when abnormal) and leaves the result column empty', () => {
    const t = toTable(TOY, { molar: 'II' }, 'en');
    expect(t.rows[0]).toEqual(['Molar', { text: 'Class II', flag: true, status: 'flag', tone: 'danger' }, { text: '', flag: false, status: 'flag', tone: 'danger' }]);
  });
});

describe('suggestions', () => {
  it('lists the chips of the readings, once each, and remembers where they came from', () => {
    const s = suggestions(TOY, { sna: 86, snb: 79.5, molar: 'II' });
    expect(s.map((x) => x.id)).toEqual([
      'problem|skeletal|maxillary prognathism',
      'problem|skeletal|class ii skeletal',
      'findings||class ii',
    ]);
    const classII = s.find((x) => x.text === 'Class II skeletal')!;
    expect(classII.from).toEqual(['anb', 'molar']);
    expect(classII).toMatchObject({ target: 'problem', hint: ['Skeletal'], flag: false });
  });

  it('offers nothing for normal readings without suggestions or for empty data', () => {
    expect(suggestions(TOY, { sna: 82 })).toEqual([]);
    expect(suggestions(TOY, undefined)).toEqual([]);
  });

  it('keeps a chip meant for one specialty out of the others', () => {
    const low = { sna: 78 };
    expect(suggestions(TOY, low, 'ortho').map((s) => s.text)).toContain('Maxillary deficiency');
    expect(suggestions(TOY, low, 'aligner').map((s) => s.text)).not.toContain('Maxillary deficiency');
    expect(suggestions(TOY, low).map((s) => s.text)).toContain('Maxillary deficiency');
  });
});

describe('whole-widget reviews and text suggestions', () => {
  const REVIEWED: WidgetSchema = {
    id: 'rev',
    version: 1,
    title: both('Rev', 'ر'),
    slideTitle: both('Rev', 'ر'),
    review: (d) => [
      ...(typeof d.a === 'number' && typeof d.b === 'number' && d.a + d.b > 10 ? [{ key: 'sum', tone: 'flag' as const, label: both('Impression', 'انطباع'), text: both('Sum over 10', 'المجموع فوق 10'), suggest: [{ target: 'findings' as const, text: 'Big sum' }] }] : []),
      ...(d.a !== undefined && d.b === undefined ? [{ key: 'nob', tone: 'info' as const, text: both('b missing', 'ب ناقص') }] : []),
      ...(d.a === 1 ? [{ key: 'named', tone: 'info' as const, label: both('Note', 'ملاحظة'), text: both('Labelled but quiet', 'مسمى وهادئ') }] : []),
    ],
    sections: [
      {
        id: 's',
        title: both('S', 'س'),
        fields: [
          { kind: 'number', key: 'a', label: both('A', 'أ'), min: 0, max: 20 },
          { kind: 'number', key: 'b', label: both('B', 'ب'), min: 0, max: 20 },
          { kind: 'text', key: 'shade', label: both('Shade', 'لون'), suggest: (t) => (t.toUpperCase() === 'A2' ? [{ target: 'plan' as const, hint: 'Shade', text: 'A2' }] : []) },
        ],
      },
    ],
  };

  it('runs the review on the parsed data and exposes the notes', () => {
    expect(interpret(REVIEWED, { a: 8, b: 5 }).notes.map((n) => n.key)).toEqual(['sum']);
    expect(interpret(REVIEWED, { a: 8 }).notes.map((n) => n.key)).toEqual(['nob']);
    expect(interpret(REVIEWED, { a: '8', b: 'x' }).notes.map((n) => n.key)).toEqual(['nob']); // read from what was parsed
    expect(interpret(REVIEWED, undefined).notes).toEqual([]);
  });

  it('writes flagged notes and labelled notes into the table (named by their label), not quiet ones', () => {
    const t = toTable(REVIEWED, { a: 8, b: 5 }, 'en');
    expect(t.rows.at(-1)).toEqual(['Impression', '', { text: 'Sum over 10', flag: true }]);
    expect(toTable(REVIEWED, { a: 8, b: 5 }, 'ar').rows.at(-1)![0]).toBe('انطباع');
    expect(JSON.stringify(toTable(REVIEWED, { a: 8 }, 'en').rows)).not.toContain('b missing');
    expect(toTable(REVIEWED, { a: 1 }, 'en').rows.at(-1)).toEqual(['Note', '', { text: 'Labelled but quiet', flag: false }]);
  });

  it('takes the suggestions of a note, and of a text field', () => {
    expect(suggestions(REVIEWED, { a: 8, b: 5 }).map((s) => s.id)).toEqual(['findings||big sum']);
    expect(suggestions(REVIEWED, { shade: 'a2' }).map((s) => s.id)).toEqual(['plan|shade|a2']);
    expect(suggestions(REVIEWED, { shade: 'zz' })).toEqual([]);
  });
});

describe('repeat: lists of groups', () => {
  const sites = (d: ReturnType<typeof parseWidgetData>) => d.sites as Record<string, unknown>[];

  it('keeps each group’s id and values, and numbers a group that has no id', () => {
    const d = parseWidgetData(TOY_REPEAT, { sites: [{ id: 'abc', width: '5,5', tooth: ['36'] }, { diameter: 4 }, { id: 'abc', width: 7 }] });
    expect(sites(d).map((g) => g.id)).toEqual(['abc', 'g2', 'abcx']);
    expect(sites(d)[0]).toEqual({ id: 'abc', width: 5.5, tooth: ['36'] });
    expect(sites(d)[1]).toEqual({ id: 'g2', diameter: 4 });
  });

  it('drops groups and values it cannot read, never throws, and keeps simple unknown keys', () => {
    const d = parseWidgetData(TOY_REPEAT, { sites: [5, 'x', null, [], { id: 'a b!', width: 'abc', diameter: 99, future: 'keep', deep: { no: 1 }, tooth: ['99'] }] });
    // unknown keys of any shape survive; what a field cannot use is kept aside ("kept but flagged"), not dropped
    expect(sites(d)).toEqual([{ id: 'g1', future: 'keep', deep: { no: 1 }, _flagged: { width: 'abc', diameter: 99, tooth: ['99'] } }]);
    expect(d._flagged).toEqual({ sites: [5, 'x', null, []] });
    for (const junk of [{ sites: 'x' }, { sites: {} }, { sites: [] }, { sites: null }]) expect('sites' in parseWidgetData(TOY_REPEAT, junk)).toBe(false);
  });

  it('stops at the maximum number of groups', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, width: 7 }));
    expect(sites(parseWidgetData(TOY_REPEAT, { sites: many }))).toHaveLength(4);
  });

  it('parses a nested repeat and drops a value outside its range inside it', () => {
    const d = parseWidgetData(TOY_REPEAT, { sites: [{ id: 'a', canals: [{ id: 'c1', name: 'MB1', wl: 21 }, { name: 'DB', wl: 900 }] }] });
    expect((sites(d)[0].canals as Record<string, unknown>[]).map((c) => [c.id, c.name, c.wl])).toEqual([['c1', 'MB1', 21], ['g2', 'DB', undefined]]);
  });

  it('never stores a read-only calculated value, even when it is in the data', () => {
    const d = parseWidgetData(TOY_REPEAT, { sites: [{ id: 'a', width: 7, diameter: 4, margin: 9 }] });
    expect('margin' in sites(d)[0]).toBe(false);
  });

  it('an empty group is not data; a group with a value is', () => {
    expect(isFilled(TOY_REPEAT, { sites: [{ id: 'a' }] })).toBe(false);
    expect(isFilled(TOY_REPEAT, { sites: [{ id: 'a', canals: [{ id: 'c' }] }] })).toBe(false);
    expect(isFilled(TOY_REPEAT, { sites: [{ id: 'a', width: 7 }] })).toBe(true);
    expect(isFilled(TOY_REPEAT, { sites: [{ id: 'a', canals: [{ id: 'c', name: 'MB1' }] }] })).toBe(true);
    expect(isFilled(TOY_REPEAT, { plan: 'x' })).toBe(true);
    expect(isFilled(TOY_REPEAT, { sites: 'junk' })).toBe(false);
  });

  it('reads every group on its own: values, a read-only calculation per group, flags, headings', () => {
    const r = interpret(TOY_REPEAT, { sites: [{ id: 'a', tooth: ['36'], width: 7, diameter: 4.1 }, { id: 'b', width: 5, diameter: 4 }] });
    const [a, b] = r.groups.sites;
    expect(a.heading.en).toBe('Site 1 — 36');
    expect(b.heading).toEqual({ en: 'Site 2', ar: 'موضع 2' });
    expect(a.fields.margin).toMatchObject({ value: 1.5, status: 'none' }); // (7 − 4.1) / 2 = 1.45 → 1.5; not "calculated" (nothing to type over)
    expect(a.fields.margin.derived).toBeUndefined();
    expect(b.fields.margin).toMatchObject({ value: 0.5, status: 'flag' });
    expect(b.fields.width.status).toBe('flag');
    expect(b.findings.map((f) => f.key)).toEqual(['width', 'margin']);
    expect(a.findings).toEqual([]);
    // one group never reads another group’s numbers
    const c = interpret(TOY_REPEAT, { sites: [{ id: 'a', width: 7 }, { id: 'b', diameter: 4 }] });
    expect(c.groups.sites.every((g) => !g.fields.margin.filled)).toBe(true);
  });

  it('counts a repeat as one filled field, and every abnormal reading of its groups in its section', () => {
    const r = interpret(TOY_REPEAT, { sites: [{ id: 'a', width: 5, diameter: 4 }, { id: 'b', width: 5.5, diameter: 4 }] });
    expect(r.fields.sites).toMatchObject({ kind: 'repeat', filled: true, value: 2 });
    expect(r.sections[0]).toEqual({ id: 'sites', filled: 1, derived: 0, total: 2, abnormal: 4 }); // two narrow ridges + two margins
    expect(interpret(TOY_REPEAT, { sites: [{ id: 'a' }] }).fields.sites).toMatchObject({ filled: false, value: 0 });
    expect(interpret(TOY_REPEAT, undefined).groups).toEqual({ sites: [] });
  });

  it('runs a group’s review and keeps its prompts apart from its readings', () => {
    const r = interpret(TOY_REPEAT, { sites: [{ id: 'a', diameter: 4 }, { id: 'b', width: 8, diameter: 4 }] });
    expect(r.groups.sites[0].notes.map((n) => n.key)).toEqual(['nowidth']);
    expect(r.groups.sites[1].notes).toEqual([]);
  });

  it('reads a nested repeat inside its group', () => {
    const r = interpret(TOY_REPEAT, { sites: [{ id: 'a', canals: [{ id: 'c1', name: 'MB1', wl: 8 }, { id: 'c2', name: 'DB', wl: 22 }] }] });
    const canals = r.groups.sites[0].groups.canals;
    expect(canals.map((c) => c.heading.en)).toEqual(['Canal MB1', 'Canal DB']);
    expect(canals[0].fields.wl.status).toBe('low');
    expect(r.sections[0].abnormal).toBe(1);
  });

  it('adds, removes and moves groups without touching their ids, and respects the maximum', () => {
    let list = addGroup([], { width: 6 });
    list = addGroup(list, { width: 7 });
    list = addGroup(list);
    expect(list).toHaveLength(3);
    expect(new Set(list.map((g) => g.id)).size).toBe(3);
    expect(list.every((g) => /^\w{1,40}$/.test(g.id))).toBe(true);
    const [a, b, c] = list;
    expect(moveGroup(list, b.id, -1).map((g) => g.id)).toEqual([b.id, a.id, c.id]);
    expect(moveGroup(list, a.id, -1).map((g) => g.id)).toEqual([a.id, b.id, c.id]); // already first
    expect(moveGroup(list, c.id, 1).map((g) => g.id)).toEqual([a.id, b.id, c.id]); // already last
    expect(moveGroup(list, 'nope', 1)).toEqual(list);
    expect(removeGroup(list, b.id).map((g) => g.id)).toEqual([a.id, c.id]);
    expect(addGroup(list, {}, 3)).toHaveLength(3);
    expect(list).toHaveLength(3); // the input is never changed
    expect(moveGroup(list, a.id, 1)[0]).toBe(b);
  });

  it('survives a reorder: ids stay with their values after parse', () => {
    const list = moveGroup(addGroup(addGroup([], { width: 6 }), { width: 9 }), 'x', 1);
    const swapped = moveGroup(list, list[0].id, 1);
    const d = parseWidgetData(TOY_REPEAT, { sites: swapped });
    expect(sites(d).map((g) => [g.id, g.width])).toEqual([[list[1].id, 9], [list[0].id, 6]]);
  });

  it('tabulates one block per group: a heading row, the filled rows, then prompts; hides empty groups', () => {
    const t = toTable(TOY_REPEAT, { sites: [{ id: 'a', tooth: ['36'], width: 5, diameter: 4 }, { id: 'e' }, { id: 'c', diameter: 4 }] }, 'en');
    expect(t.head).toEqual(['Measure', 'Value', 'Interpretation']);
    const labels = t.rows.map((r) => (typeof r[0] === 'string' ? r[0] : r[0].text));
    expect(labels).toEqual(['Site 1 — 36', 'Tooth', 'Bone width', 'Diameter', 'Bone left per side', 'Site 3', 'Diameter']);
    expect(t.rows[0]).toEqual([{ text: 'Site 1 — 36', head: true }, { text: '', head: true }, { text: '', head: true }]);
    expect(t.rows[2]).toMatchObject(['Bone width', { text: '5 mm', flag: true }, { text: 'Narrow ridge', flag: true }]);
    expect(t.rows[4]).toMatchObject(['Bone left per side', { text: '0.5 mm', flag: true }, { text: 'Under 1 mm', flag: true }]); // read-only: not "(calculated)"
    // a quiet prompt is for the form only: it never reaches a slide or the web page
    expect(JSON.stringify(t.rows)).not.toContain('Width not recorded');
    expect(toTable(TOY_REPEAT, { sites: [{ id: 'a' }] }, 'en').rows).toEqual([]);
  });

  it('writes a FLAGGED prompt into the table as a Check row, counts it, and takes its suggestions', () => {
    const data = { sites: [{ id: 'a', width: 2 }] };
    const t = toTable(TOY_REPEAT, data, 'en');
    expect(t.rows.at(-1)).toEqual(['Check', '', { text: 'Ridge under 3 mm', flag: true }]);
    expect(toTable(TOY_REPEAT, data, 'ar').rows.at(-1)).toEqual(['للتأكد', '', { text: 'أقل من 3 مم', flag: true }]);
    expect(interpret(TOY_REPEAT, data).sections[0].abnormal).toBe(2); // the narrow width and the prompt
    expect(suggestions(TOY_REPEAT, data).map((x) => x.id)).toContain('findings||thin ridge');
  });

  it('puts nested groups under their group, and speaks Arabic', () => {
    const t = toTable(TOY_REPEAT, { sites: [{ id: 'a', canals: [{ id: 'c', name: 'MB1', wl: 21 }] }] }, 'ar');
    expect(t.rows.map((r) => (typeof r[0] === 'string' ? r[0] : r[0].text))).toEqual(['موضع 1', 'قناة 1', 'الاسم', 'طول العمل']);
    expect(t.head[0]).toBe('القياس');
  });

  it('suggests from every group and from group prompts, once each', () => {
    const s = suggestions(TOY_REPEAT, { sites: [{ id: 'a', width: 5, diameter: 4 }, { id: 'b', width: 5.5, diameter: 4.2 }] });
    expect(s.map((x) => x.id)).toEqual(['problem|bone|insufficient bone width', 'plan|augmentation|gbr']);
    expect(s[0].from).toEqual(['width']);
  });
});

describe('suggestions from a NORMAL reading are marked neutral (a finding, not a problem)', () => {
  const NORMAL_SKELETAL = { target: 'problem' as const, hint: 'Skeletal', text: 'Class I skeletal' };
  const ABNORMAL_SKELETAL = { target: 'problem' as const, hint: 'Skeletal', text: 'Class II skeletal' };
  const SCHEMA: WidgetSchema = {
    id: 'neutralToy',
    version: 1,
    title: both('Toy', 'ت'),
    slideTitle: both('Toy', 'ت'),
    sections: [
      {
        id: 's',
        title: both('S', 'س'),
        fields: [
          {
            kind: 'number',
            key: 'anb',
            label: both('ANB', 'ANB'),
            min: -10,
            max: 20,
            norm: { low: 0, high: 4 },
            bands: [
              { at: 'high', label: both('High', 'ع'), suggest: [ABNORMAL_SKELETAL] },
              { at: 'normal', label: both('Normal', 'ط'), suggest: [NORMAL_SKELETAL] },
            ],
          },
          {
            kind: 'select',
            key: 'molar',
            label: both('Molar', 'ض'),
            options: [
              { value: 'I', label: both('Class I', 'I'), tone: 'normal', suggest: [NORMAL_SKELETAL] },
              { value: 'II', label: both('Class II', 'II'), tone: 'flag', suggest: [ABNORMAL_SKELETAL] },
              { value: 'x', label: both('Other', 'آخر'), suggest: [{ target: 'findings' as const, text: 'Other finding' }] },
            ],
          },
        ],
      },
    ],
  };

  it('a normal band and a normal option mark their suggestion neutral', () => {
    expect(suggestions(SCHEMA, { anb: 2 })).toMatchObject([{ id: 'problem|skeletal|class i skeletal', neutral: true }]);
    expect(suggestions(SCHEMA, { molar: 'I' })).toMatchObject([{ id: 'problem|skeletal|class i skeletal', neutral: true }]);
  });

  it('an abnormal reading, and an option with no tone, are not neutral', () => {
    expect(suggestions(SCHEMA, { anb: 6 })[0]!.neutral).toBeUndefined();
    expect(suggestions(SCHEMA, { molar: 'II' })[0]!.neutral).toBeUndefined();
    expect(suggestions(SCHEMA, { molar: 'x' })[0]!.neutral).toBeUndefined();
  });

  it('when a normal and an abnormal reading offer the same suggestion, the problem wins (and the id does not change)', () => {
    const both2 = suggestions({ ...SCHEMA, sections: [{ ...SCHEMA.sections![0]!, fields: [...SCHEMA.sections![0]!.fields.slice(0, 1), { kind: 'select' as const, key: 'sag', label: both('Sag', 'س'), options: [{ value: 'a', label: both('A', 'أ'), suggest: [NORMAL_SKELETAL] }] }] }] }, { anb: 2, sag: 'a' });
    expect(both2).toHaveLength(1);
    expect(both2[0]).toMatchObject({ id: 'problem|skeletal|class i skeletal', from: ['anb', 'sag'] });
    expect(both2[0]!.neutral).toBeUndefined();
  });

  it('a band with tone flag is not neutral even when it fits "at normal"', () => {
    const odd: WidgetSchema = { ...SCHEMA, sections: [{ id: 's', title: both('S', 'س'), fields: [{ kind: 'number', key: 'v', label: both('V', 'ف'), min: -10, max: 20, norm: { low: 0, high: 4 }, bands: [{ at: 'normal', tone: 'flag', label: both('Odd', 'غ'), suggest: [NORMAL_SKELETAL] }] }] }] };
    expect(suggestions(odd, { v: 2 })[0]!.neutral).toBeUndefined();
  });
});
