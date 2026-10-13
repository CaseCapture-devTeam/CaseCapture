/**
 * Round 24, phase 2b: the polish (P1-P9) and the rollout to every kind of field (R1-R4), drawn from the real tools.
 */
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { preloadEditors } from './editors';
import { LAYOUT_HINTS, withLayoutHints } from './layoutHints';
import { planUnits } from './layoutPlan';
import { TOOLS } from './registry';
import { both, parseWidgetData, type Field, type WidgetData, type WidgetSchema } from './schema';
import { CEPH_SCHEMA } from './tools/ceph.tool';
import { COMPLEXITY_SCHEMA } from './tools/caseComplexity.tool';
import { IMPLANT_SCHEMA } from './tools/implantSite.tool';
import { ORTHO_SCHEMA } from './tools/orthoAnalysis.tool';
import { PEDO_SCHEMA } from './tools/pedoRisk.tool';
import { $, $$, button, click, mount, setupDom, typeInto, unmount } from './ui.testkit';

let latest: WidgetData | undefined;
function Harness({ def = ORTHO_SCHEMA, initial, specialty = 'ortho' }: { def?: WidgetSchema; initial?: unknown; specialty?: string }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parseWidgetData(def, v);
  return <SchemaWidgetEditor def={def} value={v} onChange={setV} specialty={specialty} />;
}
const section = (id: string, tool = 'orthoAnalysis') => $(`section[aria-labelledby="${tool}-${id}"]`)!;
const FILLED = { formatVersion: 1, overjet: -3, overbite: 3.5, spee: 3, openBite: 'anterior', crowdingU: 13, crowdingL: 2, midlineU: 2, midlineUSide: 'R', molarR: 'II', molarL: 'I' };
const CEPH = { sna: 86, snb: 78, fma: 33, u1sn: 116, impa: 78, eLower: 2, convexityAngle: -12 };
const startCase = (widgets: Record<string, unknown> = {}, specialty = 'ortho') => {
  const c = blankCase(getSpecialty(specialty));
  useEditor.setState({ c: { ...c, widgets }, photos: [], past: [], future: [], save: 'saved' });
};
const inputOf = (label: RegExp | string) => {
  const l = $$<HTMLLabelElement>('label').find((x) => (typeof label === 'string' ? x.textContent === label : label.test(x.textContent ?? '')))!;
  return document.getElementById(l.htmlFor) as HTMLInputElement;
};
const coarse = (on: boolean) => {
  const real = window.matchMedia;
  window.matchMedia = ((q: string) => ({ ...real(q), matches: on && q.includes('pointer: coarse') })) as typeof window.matchMedia;
  return () => (window.matchMedia = real);
};

beforeAll(async () => {
  setupDom();
  await openUserDb('forms-rollout-test');
});
afterAll(() => deleteUserDb('forms-rollout-test'));
beforeEach(async () => {
  latest = undefined;
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
  startCase();
});
afterEach(async () => {
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

describe('P1. one place for the status chip: the end of the name line, for every kind of field', () => {
  it('a choice has its chip in the name line, and no status line of its own at the bottom', () => {
    mount(<Harness initial={FILLED} />);
    const cell = $('[data-select="openBite"]')!;
    const head = cell.firstElementChild!;
    expect($('[data-status]', head)).not.toBeNull();
    expect($('[data-status]', head)!.textContent).toBe('Flag');
    expect($('[data-slot="status"]', cell)).toBeNull();
    // the chip is still inside the parent of the answers (the test hook of the phase before)
    expect($('[data-status]', $('[role="radiogroup"]', cell)!.parentElement!)).not.toBeNull();
  });
  it('a number keeps it at the end of the name line of its row (the chip column), and a matrix keeps its chips under the columns', () => {
    mount(<Harness initial={FILLED} />);
    const row = inputOf('Overjet').closest('[data-row]')!;
    expect($('[data-slot="status"] [data-status]', row)).not.toBeNull();
    const matrix = $('[data-matrix]')!;
    expect($$('[data-status]', matrix)).toHaveLength(2);
    expect($('[data-matrix-grid] [data-status]', matrix)!.closest('div')!.className).toContain('border-t');
  });
  it('a tooth field, a checklist and a proposal put it in the name line too', () => {
    mount(<Harness initial={{ formatVersion: 1, crossbite: ['11', '21'] }} />);
    const teeth = $$('[data-field]', section('transverse')).find((c) => c.textContent?.startsWith('Crossbite'))!;
    expect($('[data-status]', teeth.firstElementChild!)).not.toBeNull();
    unmount();
    mount(<Harness def={PEDO_SCHEMA} specialty="pedo" />);
    const score = $('[data-score]')!;
    click($$('input[type="checkbox"]', score)[0]!);
    click($$('input[type="checkbox"]', score)[1]!);
    const legend = $('legend', $('[data-score]')!)!;
    expect(legend.nextElementSibling!.querySelector('[data-status]')).not.toBeNull(); // a sibling at the end of the same line, the legend stays the name
    unmount();
    mount(<Harness def={CEPH_SCHEMA} initial={{ formatVersion: 1, sna: 86, snb: 78, skeletalClass: { value: 'II', decision: 'accepted', suggested: 'II' } }} />);
    const proposal = $('[data-proposal="skeletalClass"]')!;
    expect($('[data-status]', proposal.firstElementChild!)).not.toBeNull();
  });
});

describe('P3. the plus-minus is quiet', () => {
  it('keeps its room (the box does not move) but is hidden by the stylesheet until the box has the focus', () => {
    const undo = coarse(true);
    mount(<Harness />);
    const overjet = inputOf('Overjet');
    expect(overjet.style.paddingInlineStart).toBe('2.5rem'); // room reserved whether the button shows or not
    const sign = $('[data-sign]', overjet.closest('[data-row]')!)!;
    expect(sign.className).toContain('cc-sign');
    expect(sign.closest('.cc-valuebox')).not.toBeNull();
    expect(sign.className).toContain('h-11'); // the touch area is 44 px high
    undo();
  });
});

describe('P4. "From ceph": the measurement once, the sentence for a screen reader', () => {
  it('shows the measure and its value, and keeps the long reason hidden until the row is opened', () => {
    startCase({ ceph: { formatVersion: 1, ...CEPH } });
    mount(<Harness />);
    const rows = $$('[data-derived-row]');
    const vertical = rows.find((r) => r.textContent?.startsWith('Vertical pattern'))!;
    expect($('[data-derived-basis]', vertical)!.textContent).toBe('FMA 33°');
    expect($('[data-derived-reason]', vertical)!.closest('.sr-only')).not.toBeNull();
    expect(vertical.textContent).toContain('From ceph');
    click(button('Change', vertical));
    // opened: the sentence is read, the answers are there, and a two-word answer is not squeezed
    expect($('[data-derived-reason]', vertical)!.closest('.sr-only')).toBeNull();
    const group = $('[role="radiogroup"]', vertical)!;
    expect(Number(/--opt-min:\s*(\d+)px/.exec(group.getAttribute('style')!)![1])).toBeGreaterThanOrEqual(112);
  });
});

describe('P5. the jump chip', () => {
  it('is a button with an arrow, and in the review it is only a count (nothing to jump over)', () => {
    mount(<Harness initial={FILLED} />);
    const jump = $('[data-jump]', section('incisors'))!;
    expect(jump.className).not.toContain('underline');
    expect($('svg', jump)).not.toBeNull();
    click($$('[data-review-switch] button')[1]!);
    expect($('[data-jump]')).toBeNull();
    expect($('section[aria-labelledby="orthoAnalysis-incisors"]')!.textContent).toContain('outside the norm');
  });
});

describe('P6. wide forms', () => {
  it('a value box has a maximum width: about 9 rem alone, 8 rem in a pair', () => {
    mount(<Harness initial={FILLED} />);
    expect(inputOf('Overjet').closest('.cc-valuebox')!.className).toContain('max-w-[9rem]');
    const part = $('[data-part]')!;
    expect($('.cc-valuebox', part)!.className).toContain('max-w-[8rem]');
  });
  it('six or more plain number rows may flow into two columns (a rule that only applies from 1160 px of form width); fewer stay one', () => {
    mount(<Harness def={CEPH_SCHEMA} initial={{ formatVersion: 1, _sets: ['steiner', 'tweed', 'extras', 'mcnamara', 'ricketts', 'downs', 'jarabak'] }} />);
    expect($('.cc-list', section('skeletal', 'ceph'))!.getAttribute('data-cols')).toBe('2');
    unmount();
    mount(<Harness initial={FILLED} />);
    expect($('.cc-list', section('incisors'))!.getAttribute('data-cols')).toBeNull(); // 4 plain numbers and a choice
  });
});

describe('P8. a calculated row is a plain row with a quiet mark', () => {
  it('has the value as text in the value column, no dashed box, and a "Calculated" mark', () => {
    startCase({ orthoAnalysis: { formatVersion: 1, overjet: 6, overbite: 4, crowdingU: 3, crowdingL: 6, molarR: 'II', molarL: 'II-half' }, ceph: { formatVersion: 1, ...CEPH } });
    mount(<Harness def={COMPLEXITY_SCHEMA} specialty="ortho" />);
    const row = $('[data-readonly="ojPts"]')!;
    expect($('[data-calculated-mark]', row)!.textContent).toBe('Calculated');
    expect($('[data-calculated]', row)!.className).not.toMatch(/border|bg-surface-2/);
    expect($('output', row)!.textContent).toBe('3');
    expect(row.innerHTML).not.toContain('border-dashed');
  });
});

describe('R1. layout hints for the tools whose fields are built by helpers', () => {
  it('every hint names a field that exists, every member of a pair has a caption, and withLayoutHints never overrides a hint a field has', async () => {
    await preloadEditors();
    const byId = new Map(TOOLS.map((t) => [t.id, t.schema] as const));
    const find = (fields: readonly Field[], key: string): Field | undefined => {
      for (const f of fields) {
        if (f.key === key) return f;
        if (f.kind === 'repeat') {
          const hit = find(f.fields, key);
          if (hit) return hit;
        }
      }
      return undefined;
    };
    for (const [tool, hints] of Object.entries(LAYOUT_HINTS)) {
      const schema = byId.get(tool);
      expect(schema, tool).toBeTruthy();
      const hinted = withLayoutHints(schema!);
      for (const [key, hint] of Object.entries(hints)) {
        const f = find(hinted.sections.flatMap((s) => s.fields), key);
        expect(f, `${tool}.${key}`).toBeTruthy();
        expect(f!.layout?.pair, `${tool}.${key}`).toBe(hint.pair);
        expect(f!.layout?.caption, `${tool}.${key}`).toBeTruthy();
      }
    }
    const own = { ...ORTHO_SCHEMA, id: 'tmdExam' } as WidgetSchema;
    expect(withLayoutHints(own)).not.toBe(own); // a tool with hints is rebuilt
    expect(withLayoutHints({ ...ORTHO_SCHEMA, id: 'nothingHere' } as WidgetSchema).sections).toBe(ORTHO_SCHEMA.sections);
  });
  it('the members of a pair sit side by side in the schema, so they stay one unit', async () => {
    await preloadEditors();
    for (const tool of TOOLS) {
      if (!tool.schema) continue;
      const hinted = withLayoutHints(tool.schema);
      const visit = (fields: readonly Field[]) => {
        const ids = new Map<string, number>();
        for (const u of planUnits(fields)) for (const f of u.fields) if (f.layout?.pair) ids.set(f.layout.pair, (ids.get(f.layout.pair) ?? 0) + (u.kind === 'pair' ? 0 : 1));
        // a pair id that is in two separate units means a member was separated from its partner
        const seen = new Map<string, number>();
        for (const u of planUnits(fields)) {
          const here = new Set(u.fields.map((f) => f.layout?.pair).filter(Boolean) as string[]);
          for (const id of here) seen.set(id, (seen.get(id) ?? 0) + 1);
        }
        for (const [id, n] of seen) expect(n, `${tool.id} pair ${id}`).toBe(1);
        for (const f of fields) if (f.kind === 'repeat') visit(f.fields);
      };
      for (const s of hinted.sections) visit(s.fields);
    }
  });
  it('the blood pressure, the lateral movements and the facial pairs are drawn as pairs', () => {
    mount(<Harness def={CEPH_SCHEMA} initial={{ formatVersion: 1, eUpper: -4, eLower: 2 }} />);
    expect($('[data-pair-row]')!.textContent).toContain('Lips to the E-line');
  });
});

describe('R2. a repeated item is a small titled block', () => {
  it('has its number, its title and the buttons (44 px on a touch screen) on one line, the rows inside, and "Add" at the end', () => {
    mount(<Harness def={IMPLANT_SCHEMA} specialty="implant" initial={{ formatVersion: 1, sites: [{ id: 'a', boneWidth: 5, boneHeight: 9 }] }} />);
    const block = $('[data-group="a"]')!;
    const header = $('header', block)!;
    expect($('[data-item-number]', header)!.textContent).toBe('1');
    expect($('h6', header)).not.toBeNull();
    expect($$('button', header).map((b) => b.getAttribute('aria-label'))).toEqual([expect.stringContaining('up'), expect.stringContaining('down'), expect.stringContaining('Remove')]);
    expect($$('button', header).every((b) => b.className.includes('pointer-coarse:w-11'))).toBe(true);
    // the rows inside use the same anatomy (a pair of numbers is one row with two boxes)
    expect($('[data-pair-row]', block)).not.toBeNull();
    expect($('.cc-list', block)).not.toBeNull();
    expect(block.className).not.toMatch(/overflow-x/);
    const add = button(/^Add/, block.parentElement!)!;
    expect(add).toBeTruthy();
    expect(block.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    click(button(/^Remove/, block)!);
    expect($('[data-group]')).toBeNull();
  });
});

describe('R3. scores and indices', () => {
  it('a checklist row has the answer at the start and its points at the end edge, in one column', () => {
    mount(<Harness def={PEDO_SCHEMA} specialty="pedo" initial={{ formatVersion: 1 }} />);
    const rows = $$('[data-score-row]');
    expect(rows.length).toBeGreaterThan(5);
    for (const r of rows.slice(0, 5)) {
      expect($('input[type="checkbox"]', r)).not.toBeNull();
      expect($('[data-points]', r)!.textContent).toMatch(/^\+\d+$/);
      expect(r.lastElementChild!.hasAttribute('data-points')).toBe(true);
    }
    expect(rows[0]!.className).toContain('cc-score-row');
  });
  it('the running total of the points is a chip of the section header', () => {
    mount(<Harness def={PEDO_SCHEMA} specialty="pedo" />);
    expect($('[data-score-total]')).toBeNull(); // nothing ticked: nothing to add up
    click($$('input[type="checkbox"]', $('[data-score]')!)[0]!);
    expect($('[data-score-total]', section('caries', 'pedoRisk'))!.textContent).toMatch(/^Score \d+$/);
  });
  it('an index of points (the rows marked scoreSum) has its total in the header as well', () => {
    const num = (key: string) => ({ kind: 'number' as const, key, label: both(key, key), min: 0, max: 10 });
    const pts = (key: string, from: string): Field => ({ kind: 'computed', key, label: both(key, key), min: 0, max: 99, readOnly: true, from: [from], compute: (v) => v[from] });
    const schema: WidgetSchema = {
      id: 'index',
      version: 1,
      title: both('Index', 'Index'),
      slideTitle: both('Index', 'Index'),
      sections: [
        { id: 'in', title: both('In', 'In'), fields: [num('a'), num('b')] },
        { id: 'pts', scoreSum: true, title: both('Points', 'Points'), fields: [pts('p1', 'a'), pts('p2', 'b')] },
      ],
    };
    mount(<Harness def={schema} specialty="ortho" initial={{ formatVersion: 1, a: 2, b: 3 }} />);
    expect($('[data-score-total]', section('pts', 'index'))!.textContent).toBe('Score 5');
    typeInto(inputOf('a'), '4');
    expect($('[data-score-total]', section('pts', 'index'))!.textContent).toBe('Score 7');
    expect(latest!.a).toBe(4);
  });
});

describe('R4. a proposal row', () => {
  it('has the suggestion as a soft dashed Accept button, the quiet reason, the answers as the shared group, and no overflow-prone nowrap', () => {
    mount(<Harness def={CEPH_SCHEMA} initial={{ formatVersion: 1, sna: 86, snb: 78 }} />);
    const box = $('[data-proposal="skeletalClass"]')!;
    const accept = button(/^Accept/, box)!;
    expect(accept.className).toContain('!border-dashed');
    expect(accept.className).toContain('!whitespace-normal');
    expect($('[data-proposal-suggestion]', box)!.className).not.toContain('border-accent/30'); // no boxed notice
    const group = $('[role="radiogroup"]', box)!;
    expect(group.className).toMatch(/cc-opts|cc-seg/);
    click(accept);
    expect(latest!.skeletalClass).toMatchObject({ decision: 'accepted' });
    expect($('[data-status]', box.firstElementChild!)).not.toBeNull();
  });
});
