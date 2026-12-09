/**
 * The form of a choice that fills itself from another tool: drawn softly with a small "From ceph" badge and its reason; any tap makes
 * the choice his own (stored); when his choice differs from the source, a quiet line says what the source says and a button takes the
 * source's value back (the stored key is deleted).
 */
import { act, useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { both, parseWidgetData, type WidgetData, type WidgetSchema } from './schema';
import { $, $$, button, click, flush, mount, setupDom, unmount } from './ui.testkit';
import { setCycle } from '@/test/cycleSwitch';
import type { BandReading } from './inputs';

const SCHEMA: WidgetSchema = {
  id: 'demoDerive',
  version: 1,
  title: both('Demo'),
  slideTitle: both('Demo'),
  sections: [
    {
      id: 's',
      title: both('Skeletal'),
      fields: [
        {
          kind: 'select',
          key: 'cls',
          label: both('Skeletal class', 'الصنف الهيكلي'),
          options: [
            { value: 'I', label: both('Class I', 'Class I') },
            { value: 'II', label: both('Class II', 'Class II') },
            { value: 'III', label: both('Class III', 'Class III') },
          ],
          derive: {
            from: { tool: 'ceph', label: both('ceph', 'السيفالومتري') },
            inputs: { anb: { tool: 'ceph', key: 'anb', type: 'band', optional: true } },
            rule: (x) => {
              const anb = x.anb as BandReading | undefined;
              return anb ? { value: anb.at === 'high' ? 'II' : anb.at === 'low' ? 'III' : 'I', reason: both(`ANB ${anb.display.en}`, `ANB ${anb.display.ar}`) } : undefined;
            },
          },
        },
        { kind: 'select', key: 'plain', label: both('Plain'), options: [{ value: 'a', label: both('A') }, { value: 'b', label: both('B') }] },
      ],
    },
  ],
};

let latest: WidgetData | undefined;

function Harness({ initial }: { initial?: unknown }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parseWidgetData(SCHEMA, v);
  return <SchemaWidgetEditor def={SCHEMA} value={v} onChange={setV} specialty="ortho" />;
}

const startCase = (ceph?: Record<string, unknown>) => {
  const c = blankCase(getSpecialty('ortho'));
  useEditor.setState({ c: { ...c, widgets: ceph ? { ceph: { formatVersion: 1, ...ceph } } : {} }, photos: [], past: [], future: [], save: 'saved' });
};
const chips = () => $$<HTMLButtonElement>('[role="radio"]');
const chip = (name: string) => chips().find((b) => b.textContent === name)!;
/** "Change" on the compact row: the answers open right under it. */
const change = () => click(button(/^(Change|تغيير)$/));
const IDLE = { sna: 86, snb: 78 }; // ANB 8°: above 4°, Skeletal Class II

beforeAll(async () => {
  setupDom();
  await openUserDb('schema-derive-test');
});
afterAll(() => deleteUserDb('schema-derive-test'));
beforeEach(async () => {
  setCycle(false);
  latest = undefined;
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
});
afterEach(async () => {
  setCycle(null);
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('a choice with a derived default in the form', () => {
  it('draws the value from the other tool softly selected, with a "From ceph" badge and the reason, and stores nothing', async () => {
    startCase(IDLE);
    mount(<Harness />);
    await flush();
    // read, not asked: one compact row with the value as a soft chip; the answers are not drawn until "Change"
    const read = $('[data-derived="true"]')!;
    expect(read.textContent).toBe('Class II');
    expect(read.className).toContain('border-dashed');
    const plain = chips().length; // the other, ordinary choice of this test form
    change();
    expect(chips().length).toBeGreaterThan(plain);
    const soft = chip('Class II');
    expect(soft.getAttribute('aria-checked')).toBe('true');
    expect(soft.getAttribute('data-derived')).toBe('true');
    expect(soft.className).toContain('border-dashed');
    expect(chip('Class I').getAttribute('aria-checked')).toBe('false');
    expect($('[data-derived-badge]')!.textContent).toBe('From ceph');
    expect($('[data-derived-reason]')!.textContent).toBe('ANB 8°');
    expect($('[data-source-now]')).toBeNull();
    expect(latest).not.toHaveProperty('cls');
    // a choice that does not derive has none of this
    expect($$('[data-derived-badge]')).toHaveLength(1);
  });

  it('shows nothing special without the other tool’s numbers, and an ordinary choice then stores as always', async () => {
    startCase();
    mount(<Harness />);
    await flush();
    expect($('[data-derived-badge]')).toBeNull();
    expect(chips().every((b) => b.getAttribute('aria-checked') === 'false')).toBe(true);
    click(chip('Class III'));
    expect(latest!.cls).toBe('III');
  });

  it('any tap stores the choice: tapping the soft chip itself makes it his own, solid', async () => {
    startCase(IDLE);
    mount(<Harness />);
    await flush();
    change();
    click(chip('Class II'));
    expect(latest!.cls).toBe('II');
    const now = chip('Class II');
    expect(now.getAttribute('data-derived')).toBeNull();
    expect(now.className).not.toContain('border-dashed');
    expect(now.getAttribute('aria-checked')).toBe('true');
    expect($('[data-derived-badge]')).toBeNull(); // it is his now
    expect($('[data-source-now]')).toBeNull(); // and it agrees with the source: nothing to say
  });

  it('a choice that differs from the source says what the source says, and “Use ceph value” takes it back (the key is deleted)', async () => {
    startCase(IDLE);
    mount(<Harness />);
    await flush();
    change();
    click(chip('Class I'));
    expect(latest!.cls).toBe('I');
    const line = $('[data-source-now]')!;
    expect(line.textContent).toContain('ceph: Class II');
    const use = button('Use ceph value')!;
    expect(use).toBeTruthy();
    click(use);
    expect(latest).not.toHaveProperty('cls');
    // back to the compact row, reading the other tool again
    expect($('[data-derived="true"]')!.textContent).toBe('Class II');
    expect(chips().find((x) => x.getAttribute('data-derived') === 'true')).toBeUndefined();
    expect($('[data-source-now]')).toBeNull();
  });

  it('his choice stays when the other tool’s numbers change, and the line follows the new numbers', async () => {
    startCase(IDLE);
    mount(<Harness initial={{ cls: 'II' }} />);
    await flush();
    expect($('[data-source-now]')).toBeNull();
    act(() => {
      const c = useEditor.getState().c!;
      useEditor.setState({ c: { ...c, widgets: { ceph: { formatVersion: 1, sna: 82, snb: 81 } } } }); // ANB 1°: Skeletal Class I
    });
    await flush();
    expect(latest!.cls).toBe('II');
    expect(chip('Class II').getAttribute('aria-checked')).toBe('true');
    expect($('[data-source-now]')!.textContent).toContain('ceph: Class I');
  });

  it('the button is a proper touch target', async () => {
    startCase(IDLE);
    mount(<Harness initial={{ cls: 'I' }} />);
    await flush();
    expect(button('Use ceph value')!.className).toContain('min-h-11');
  });

  it('reads right to left in Arabic with its own words', async () => {
    await i18n.changeLanguage('ar');
    startCase(IDLE);
    mount(<Harness />);
    await flush();
    expect($('[data-derived-badge]')!.textContent).toBe('من السيفالومتري');
    expect($('[data-derived-reason]')!.textContent).toContain('ANB');
    change();
    click(chip('Class I'));
    expect($('[data-source-now]')!.textContent).toContain('السيفالومتري: Class II');
    expect(button('استخدم قيمة السيفالومتري')).toBeTruthy();
    await i18n.changeLanguage('en');
  });

  it('counts what it filled by itself beside the “filled” count of the section', async () => {
    startCase(IDLE);
    mount(<Harness />);
    await flush();
    const head = $('[data-derived-count]')!;
    expect(head.textContent).toContain('1 filled in by itself');
    expect(head.parentElement!.textContent).toContain('0 of 2 filled');
  });
});
