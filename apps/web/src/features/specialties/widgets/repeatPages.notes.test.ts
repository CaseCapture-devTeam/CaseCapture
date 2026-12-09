import { describe, expect, it } from 'vitest';
import { both, type GroupNote, type SelectField, type WidgetSchema } from './schema';
import { canalPages } from './repeatPages';

const pick = (key: string, label: string): SelectField => ({ kind: 'select', key, label: both(label, label), options: [{ value: 'a', label: both('Yes', 'نعم') }] });
const SCHEMA: WidgetSchema = {
  id: 'toyCanals',
  version: 1,
  title: both('Toy', 'لعبة'),
  slideTitle: both('Toy', 'لعبة'),
  sections: [
    {
      id: 's',
      title: both('Teeth', 'الأسنان'),
      fields: [
        {
          kind: 'repeat',
          key: 'teeth',
          label: both('Teeth', 'الأسنان'),
          itemLabel: both('Tooth', 'سن'),
          max: 4,
          fields: [
            { kind: 'toothPicker', key: 'tooth', label: both('Tooth', 'سن') },
            pick('coldTest', 'Cold test'),
            pick('paiPre', 'PAI before'),
            { kind: 'repeat', key: 'canals', label: both('Canals', 'القنوات'), itemLabel: both('Canal', 'قناة'), max: 4, fields: [{ kind: 'text', key: 'name', label: both('Canal', 'القناة') }] },
          ],
          review: (): readonly GroupNote[] => [{ key: 'check', tone: 'flag', label: both('Check', 'للتأكد'), text: both('Control tooth did not respond', 'السن الشاهد لم يستجب') }],
        },
      ],
    },
  ],
};

const count = (pages: { table: { rows: unknown[][] } }[], needle: string) => pages.filter((p) => JSON.stringify(p.table.rows).includes(needle)).length;

describe('the prompts of a tooth are printed once', () => {
  it('a tooth with canals, tests and a follow-up: the flagged prompt is on the first of its test slides only', () => {
    const data = { teeth: [{ id: 'a', tooth: ['16'], coldTest: 'a', paiPre: 'a', canals: [{ id: 'c', name: 'MB' }] }] };
    const pages = canalPages(SCHEMA, data, 'en');
    expect(pages.map((p) => p.suffix)).toEqual(['Tooth 1', 'Tooth 1: tests', 'Tooth 1: radiographic follow-up']);
    expect(count(pages, 'Control tooth did not respond')).toBe(1);
    expect(JSON.stringify(pages[1].table.rows)).toContain('Control tooth did not respond');
  });

  it('a tooth with no canal: the plain slide carries the prompt and the test slides do not repeat it', () => {
    const data = { teeth: [{ id: 'a', tooth: ['16'], coldTest: 'a', paiPre: 'a' }] };
    const pages = canalPages(SCHEMA, data, 'en');
    expect(pages.length).toBe(3);
    expect(count(pages, 'Control tooth did not respond')).toBe(1);
    expect(JSON.stringify(pages[0].table.rows)).toContain('Control tooth did not respond');
  });

  it('every tooth keeps its own prompt, once each', () => {
    const data = { teeth: [{ id: 'a', tooth: ['16'], coldTest: 'a', paiPre: 'a', canals: [{ id: 'c', name: 'MB' }] }, { id: 'b', tooth: ['26'], coldTest: 'a', paiPre: 'a', canals: [{ id: 'd', name: 'MB' }] }] };
    expect(count(canalPages(SCHEMA, data, 'ar'), 'السن الشاهد لم يستجب')).toBe(2);
  });
});
