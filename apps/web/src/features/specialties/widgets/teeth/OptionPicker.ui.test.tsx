import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { mergeTrees } from '@casecapture/shared';
import i18n from '@/i18n';
import { $, $$, browseTo, button, click, key, mount, searchBox, setupDom, typeInto, unmount } from '../ui.testkit';
import { BUILTIN_TREE } from './builtinTree';
import { findingsFor } from './model';
import { OptionPicker, type PickerSuggestion } from './OptionPicker';
import { applyPlanItem, planItemsFor, type ToothPlanData } from './planModel';
import type { UsageCounts } from './usage';

const tree = mergeTrees(BUILTIN_TREE, {
  plan: [
    { id: 'sealant', retired: true },
    { id: 'extraction', children: [{ id: 'extraction.simple', retired: true }, { id: 'extraction.u_mini0001', label: { en: 'Mini', ar: 'صغير' }, short: { en: 'mini', ar: 'صغير' } }] },
    { id: 'u_plan0001', label: { en: 'Splint', ar: 'جبيرة' }, mark: { badge: 'SP' } },
  ],
});

interface HarnessProps {
  held?: string[];
  onDepth?: (n: number) => void;
  disabled?: boolean;
  lang?: 'en' | 'ar';
  nodes?: typeof tree.plan;
  specialty?: string;
  suggestions?: PickerSuggestion[];
  usage?: UsageCounts;
  teethCount?: number;
  scopeKey?: string;
  /** Like the chart: what the tooth holds is no longer suggested. */
  dropHeld?: boolean;
}

/** The picker on one tooth, driven the way a chart drives it: a tap on an id sets or clears that id. */
function Harness({ held: start = [], onDepth, disabled, lang = 'en', nodes = tree.plan, specialty = 'endo', suggestions, usage, teethCount, scopeKey, dropHeld }: HarnessProps) {
  const [plan, setPlan] = useState<ToothPlanData>(() => ({ formatVersion: 1, teeth: start.length ? { '16': { plan: start } } : ({} as ToothPlanData['teeth']) }));
  const { main } = planItemsFor('endo', tree);
  return (
    <div data-held={(plan.teeth['16']?.plan ?? []).join(',')}>
      <OptionPicker
        nodes={nodes}
        labels={plan.labels}
        lang={lang}
        side="plan"
        specialty={specialty}
        main={main}
        suggestions={dropHeld ? suggestions?.filter((x) => !(plan.teeth['16']?.plan ?? []).includes(x.id)) : suggestions}
        usage={usage}
        teethCount={teethCount}
        scopeKey={scopeKey}
        held={plan.teeth['16']?.plan ?? []}
        disabled={disabled}
        onToggle={(id) => setPlan((p) => applyPlanItem(p, ['16'], id, !p.teeth['16']?.plan.includes(id), tree))}
        swatch={(id) => <i data-swatch={id} />}
        dataAttr="data-plan-item"
        onDepthChange={onDepth}
      />
    </div>
  );
}

/** The same picker on the findings side. */
function FindingsHarness({ held: start = [], specialty = 'endo', lang = 'en' as 'en' | 'ar' }: { held?: string[]; specialty?: string; lang?: 'en' | 'ar' }) {
  const [held, setHeld] = useState<string[]>(start);
  return (
    <div data-held={held.join(',')}>
      <OptionPicker
        nodes={BUILTIN_TREE.findings}
        lang={lang}
        side="findings"
        specialty={specialty}
        main={findingsFor(specialty, BUILTIN_TREE).main}
        held={held}
        onToggle={(id) => setHeld((h) => (h.includes(id) ? h.filter((x) => x !== id) : [...h, id]))}
        swatch={(id) => <i data-swatch={id} />}
      />
    </div>
  );
}

const held = () => $('[data-held]')!.getAttribute('data-held');
const opt = (id: string) => $<HTMLButtonElement>(`[data-option="${id}"]`);
const esc = () => act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
const depth = () => $('[data-picker-depth]')!.getAttribute('data-picker-depth');
const shown = () => $$('[data-option]').map((b) => b.dataset.option);
const block = (name: string) => $(`[data-block="${name}"]`);
const blockIds = (name: string) => $$('[data-option]', block(name)!).map((b) => b.dataset.option);
const rows = () => $$('[data-result]').map((r) => r.dataset.option);

beforeAll(() => setupDom());
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => unmount());

describe('the first screen', () => {
  it('starts bare: a search field and "Browse all by specialty", no list of options and no blocks', () => {
    mount(<Harness />);
    expect(depth()).toBe('0');
    expect(shown()).toEqual([]);
    expect($('[data-block]')).toBeNull();
    expect(searchBox()!.getAttribute('placeholder')).toBe('Search a treatment…');
    expect(searchBox()!.getAttribute('aria-label')).toBe('Search a treatment…');
    expect(button('Browse all by specialty')).toBeTruthy();
    // and it is not the old grid: no "More" fold, no "Other" row
    expect(button('More')).toBeNull();
  });

  it('"On this tooth" lists what the tooth holds with a tick; a tap takes one off, by name, and the keyboard stays inside', () => {
    mount(<Harness held={['rct', 'crown.zirconia']} />);
    expect(block('held')!.querySelector('h3')!.textContent).toBe('On this tooth');
    expect(blockIds('held')).toEqual(['rct', 'crown.zirconia']);
    const chip = button('Remove Crown · zirconia')!;
    expect(chip).toBeTruthy();
    expect(chip.querySelector('svg')).toBeTruthy(); // the tick
    expect(button('Remove Root canal')).toBeTruthy();
    click(chip);
    expect(held()).toBe('rct');
    expect(button('Remove Crown · zirconia')).toBeNull();
    expect(button('Remove Root canal')).toBeTruthy();
    click(button('Remove Root canal'));
    expect(held()).toBe('');
    expect(block('held')).toBeNull();
    expect(document.activeElement).toBe($('[data-picker-depth]')); // the keyboard did not fall out of the picker
  });

  it('says "On these teeth" when it speaks for several', () => {
    mount(<Harness held={['rct']} teethCount={3} />);
    expect(block('held')!.querySelector('h3')!.textContent).toBe('On these teeth');
  });

  it('names an option the tree no longer has, so the dentist can still remove it', () => {
    mount(<Harness held={['extraction.u_gone0001']} nodes={BUILTIN_TREE.plan} />);
    const orphan = opt('extraction.u_gone0001')!;
    expect(orphan.getAttribute('aria-label')).toBe('Extraction · u_gone0001 (no longer offered)');
    click(orphan);
    expect(held()).toBe('');
  });

  it('a hidden option stays on the list while the tooth holds it', () => {
    mount(<Harness held={['sealant']} />);
    expect(opt('sealant')).toBeTruthy();
    expect(button('Remove Sealant')).toBeTruthy();
  });

  it('Suggested: chips with the reason line; a tap applies exactly that id and the chip STAYS where it is, ticked', () => {
    const suggestions: PickerSuggestion[] = [
      { id: 'rct', reason: 'Caries · deep' },
      { id: 'restoration', reason: 'Caries · deep' },
      { id: 'bridgeAbutment', label: 'New bridge', reason: 'Bridge abutment · defective' },
    ];
    mount(<Harness suggestions={suggestions} />);
    const b = block('suggested')!;
    expect(b.querySelector('h3')!.textContent).toBe('Suggested for this tooth');
    expect($('h3 svg', b)).toBeTruthy(); // the sparkles
    expect(blockIds('suggested')).toEqual(['rct', 'restoration', 'bridgeAbutment']);
    expect(opt('rct')!.textContent).toBe('Root canalCaries · deep');
    expect($$('span.block', opt('rct')!).map((s) => s.textContent)).toEqual(['Caries · deep']);
    expect(opt('bridgeAbutment')!.textContent).toContain('New bridge');
    expect(opt('rct')!.getAttribute('aria-pressed')).toBe('false');
    opt('rct')!.focus();
    click(opt('rct'));
    expect(held()).toBe('rct');
    expect(blockIds('suggested')).toEqual(['rct', 'restoration', 'bridgeAbutment']); // same place
    expect(block('held')).toBeNull(); // nothing appeared above the finger
    expect(opt('rct')!.getAttribute('aria-pressed')).toBe('true');
    expect(opt('rct')!.querySelector('svg')).toBeTruthy(); // the tick
    expect(document.activeElement).toBe(opt('rct')); // the keyboard stays on the chip
    click(opt('bridgeAbutment'));
    expect(held()).toBe('rct,bridgeAbutment'); // the real id
    click(opt('rct')); // a second tap takes it off, still in place
    expect(held()).toBe('bridgeAbutment');
    expect(blockIds('suggested')).toEqual(['rct', 'restoration', 'bridgeAbutment']);
    expect(opt('rct')!.getAttribute('aria-pressed')).toBe('false');
    expect(block('held')).toBeNull();
  });

  it('Suggested: the chips stay frozen after a tap even when the chart stops suggesting what the tooth holds; reopened, the option is under "On this tooth"', () => {
    const suggestions: PickerSuggestion[] = [
      { id: 'rct', reason: 'a' },
      { id: 'restoration', reason: 'b' },
      { id: 'crown', reason: 'c' },
      { id: 'implant', reason: 'd' },
      { id: 'denture', reason: 'e' },
    ];
    mount(<Harness suggestions={suggestions} dropHeld />);
    expect(blockIds('suggested')).toEqual(['rct', 'restoration', 'crown', 'implant']);
    click(opt('restoration'));
    expect(held()).toBe('restoration');
    expect(blockIds('suggested')).toEqual(['rct', 'restoration', 'crown', 'implant']); // no fifth chip slides in, nothing shifts
    expect(block('held')).toBeNull();
    click(opt('rct'));
    expect(blockIds('suggested')).toEqual(['rct', 'restoration', 'crown', 'implant']);
    unmount();
    mount(<Harness suggestions={suggestions} dropHeld held={['restoration', 'rct']} />);
    expect(blockIds('held')).toEqual(['restoration', 'rct']);
    expect(blockIds('suggested')).toEqual(['crown', 'implant', 'denture']);
  });

  it('what a tap pinned is forgotten when the picker is for other teeth', () => {
    function Scoped() {
      const [k, setK] = useState('16');
      return (
        <>
          <button data-flip onClick={() => setK('26')} />
          <Harness suggestions={[{ id: 'rct', reason: 'a' }, { id: 'crown', reason: 'b' }]} scopeKey={k} />
        </>
      );
    }
    mount(<Scoped />);
    click(opt('rct'));
    expect(block('held')).toBeNull();
    click($('[data-flip]'));
    expect(blockIds('held')).toEqual(['rct']); // the tooth holds it, and now it is listed as such
    expect(blockIds('suggested')).toEqual(['crown']);
  });

  it('Suggested: skips an option that is retired, unknown or already held, shows at most four, and speaks of several teeth', () => {
    const suggestions: PickerSuggestion[] = ['sealant', 'nope', 'crown', 'implant', 'denture', 'onlay', 'veneer'].map((id) => ({ id, reason: 'x' }));
    mount(<Harness suggestions={suggestions} held={['crown.zirconia']} teethCount={2} />);
    expect(block('suggested')!.querySelector('h3')!.textContent).toBe('Suggested for these teeth');
    expect(blockIds('suggested')).toEqual(['implant', 'denture', 'onlay', 'veneer']);
  });

  it('shows no Suggested block without suggestions', () => {
    mount(<Harness suggestions={[]} />);
    expect(block('suggested')).toBeNull();
  });

  it('You use most: up to four, a kind shows its root with the kind below it, and nothing is repeated from the blocks above', () => {
    const usage = { crown: 9, 'crown.zirconia': 8, rct: 7, 'extraction.surgical': 6, whitening: 5, sealant: 99, nope: 50 };
    mount(<Harness usage={usage} suggestions={[{ id: 'whitening', reason: 'x' }]} held={['crown']} />);
    expect(block('used')!.querySelector('h3')!.textContent).toBe('You use most');
    expect($('h3 svg', block('used')!)).toBeTruthy(); // the star
    // crown is held (shown above), whitening is suggested (shown above), sealant is retired, "nope" is not in the tree
    expect(blockIds('used')).toEqual(['crown.zirconia', 'rct', 'extraction.surgical']);
    const zirconia = opt('crown.zirconia')!;
    expect(zirconia.firstElementChild!.getAttribute('data-swatch')).toBe('crown.zirconia');
    expect(zirconia.textContent).toBe('Crownzirconia');
    expect($('.block', zirconia)!.textContent).toBe('zirconia');
    click(zirconia);
    expect(held()).toBe('crown.zirconia'); // replaces the bare crown, the exact id
    expect(blockIds('used')).toEqual(['crown.zirconia', 'rct', 'extraction.surgical']); // the tapped chip stays where it was
    expect(zirconia.getAttribute('aria-pressed')).toBe('true');
    expect(block('held')).toBeNull();
    click(zirconia);
    expect(held()).toBe('');
    expect(blockIds('used')).toEqual(['crown.zirconia', 'rct', 'extraction.surgical']);
    expect(zirconia.getAttribute('aria-pressed')).toBe('false');
  });

  it('You use most: hidden when nothing was used yet', () => {
    mount(<Harness usage={{}} />);
    expect(block('used')).toBeNull();
  });

  it('Findings: "Common in <the case’s specialty>" lists the first four roots of its list, without reasons; held ones make room', () => {
    mount(<FindingsHarness />);
    expect(block('common')!.querySelector('h3')!.textContent).toBe('Common in Endodontics');
    expect(blockIds('common')).toEqual(['pulp', 'caries', 'restoration', 'rct']);
    expect($$('span.block', block('common')!)).toHaveLength(0);
    click(opt('caries'));
    expect(blockIds('common')).toEqual(['pulp', 'caries', 'restoration', 'rct']); // the tapped chip stays, ticked
    expect(opt('caries')!.getAttribute('aria-pressed')).toBe('true');
    expect(block('held')).toBeNull();
    click(opt('caries'));
    expect(blockIds('common')).toEqual(['pulp', 'caries', 'restoration', 'rct']);
    expect(opt('caries')!.getAttribute('aria-pressed')).toBe('false');
    unmount();
    mount(<FindingsHarness held={['caries']} />); // opened again with the option on the tooth
    expect(blockIds('held')).toEqual(['caries']);
    expect(blockIds('common')).toEqual(['pulp', 'restoration', 'rct', 'crown']);
  });

  it('Findings: "Common in …" uses the case’s own specialty name, not the merged group', () => {
    mount(<FindingsHarness specialty="cosmetic" />);
    expect(block('common')!.querySelector('h3')!.textContent).toBe('Common in Cosmetic / Smile');
  });

  it('Findings: no block for a specialty no group stands for, and the owner’s own first-shown list drives it', () => {
    mount(<FindingsHarness specialty="oralmed" />);
    expect(block('common')).toBeNull();
    unmount();
    const own = mergeTrees(BUILTIN_TREE, { firstBySpecialty: { endo: { findings: ['implant', 'missing', 'caries'] } } });
    function Own() {
      return <OptionPicker nodes={own.findings} lang="en" side="findings" specialty="endo" main={findingsFor('endo', own).main} held={[]} onToggle={() => undefined} swatch={() => null} />;
    }
    mount(<Own />);
    expect(blockIds('common')).toEqual(['implant', 'missing', 'caries']);
  });

  it('applies nothing while disabled', () => {
    mount(<Harness disabled held={['rct']} suggestions={[{ id: 'crown' }]} />);
    expect($$<HTMLButtonElement>('[data-option]').every((b) => b.disabled)).toBe(true);
    expect(searchBox()!.disabled).toBe(true);
    click(opt('crown'));
    expect(held()).toBe('rct');
  });
});

describe('search', () => {
  it('while it holds text the results replace the blocks; clearing brings them back', () => {
    mount(<Harness held={['rct']} suggestions={[{ id: 'crown', reason: 'x' }]} usage={{ onlay: 3 }} />);
    expect(block('held')).toBeTruthy();
    typeInto(searchBox(), 'crown');
    expect($('[data-block]')).toBeNull();
    expect($('[role="listbox"]')).toBeTruthy();
    expect(rows()[0]).toBe('crown');
    typeInto(searchBox(), '');
    expect($('[role="listbox"]')).toBeNull();
    expect(block('held')).toBeTruthy();
    expect(block('suggested')).toBeTruthy();
  });

  it('a row shows the swatch, the full path and the group in muted letters; at most eight rows', () => {
    mount(<Harness />);
    typeInto(searchBox(), 'crown');
    const first = $('[data-result]')!;
    expect(first.firstElementChild!.getAttribute('data-swatch')).toBe('crown');
    expect($$('[data-result]').length).toBeLessThanOrEqual(8);
    const zirconia = $('[data-result][data-option="crown.zirconia"]')!;
    expect(zirconia.textContent).toContain('Crown · zirconia');
    expect(zirconia.textContent).toContain('Prosthodontics');
    typeInto(searchBox(), 'e');
    expect($$('[data-result]')).toHaveLength(8);
  });

  it('on the first screen the field jumps above the results by CSS order only: the same input keeps the focus while typing', () => {
    mount(<Harness held={['rct']} />);
    const input = searchBox()!;
    const slot = () => $('[data-search-slot]')!;
    expect(slot().contains(input)).toBe(true);
    expect(slot().className).not.toContain('order-first');
    expect(slot().compareDocumentPosition(block('held')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy(); // no text: blocks, then the field, then Browse
    expect(slot().compareDocumentPosition(button('Browse all by specialty')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    typeInto(input, 'c');
    expect(searchBox()).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(slot().className).toContain('order-first');
    expect($('[role="listbox"]')).toBeTruthy();
    typeInto(input, 'cr');
    expect(searchBox()).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(slot().className).toContain('order-first');
    typeInto(input, '');
    expect(searchBox()).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(slot().className).not.toContain('order-first');
  });

  it('a row leaves out the group line when the group is named like the option’s root, and keeps it otherwise', async () => {
    mount(<Harness />);
    typeInto(searchBox(), 'immediate placement');
    const row = $('[data-result][data-option^="implant"]')!;
    expect(row.textContent).toContain('Implant · immediate placement');
    expect($$('span.block', row)).toHaveLength(0); // the group is "Implant" too
    typeInto(searchBox(), 'zirconia');
    expect($$('span.block', $('[data-result][data-option="crown.zirconia"]')!).map((x) => x.textContent)).toEqual(['Prosthodontics']);
    unmount();
    await i18n.changeLanguage('ar');
    const same = mergeTrees(BUILTIN_TREE, { plan: [{ id: 'implant', label: { en: 'Implant', ar: 'الزراعة' } }] });
    mount(<Harness lang="ar" nodes={same.plan} />);
    typeInto(searchBox(), 'immediate placement');
    expect($$('span.block', $('[data-result][data-option^="implant"]')!)).toHaveLength(0);
    unmount();
    mount(<Harness lang="ar" />); // the stock Arabic root is "زرعة", the group is "الزراعة": different words, the line stays
    typeInto(searchBox(), 'immediate placement');
    expect($$('span.block', $('[data-result][data-option^="implant"]')!).map((x) => x.textContent)).toEqual(['الزراعة']);
  });

  it('a tap applies the id, empties the field and takes the blocks back; the held option is on the tooth', () => {
    mount(<Harness />);
    typeInto(searchBox(), 'zirconia');
    click($('[data-result][data-option="crown.zirconia"]'));
    expect(held()).toBe('crown.zirconia');
    expect(searchBox()!.value).toBe('');
    expect(blockIds('held')).toEqual(['crown.zirconia']);
  });

  it('shows the tick on a row the tooth already holds, and a tap on it takes it off', () => {
    mount(<Harness held={['crown']} />);
    typeInto(searchBox(), 'crown');
    const row = $('[data-result][data-option="crown"]')!;
    expect(row.querySelector('svg')).toBeTruthy();
    expect(row.textContent).toContain('on this tooth');
    click(row);
    expect(held()).toBe('');
  });

  it('↑ ↓ move through the rows (wrapping), Enter applies the active one, and the keyboard stays in the field', () => {
    mount(<Harness />);
    typeInto(searchBox(), 'crown');
    const field = searchBox()!;
    expect(field.getAttribute('role')).toBe('combobox');
    const active = () => $$('[data-result]').findIndex((r) => r.getAttribute('aria-selected') === 'true');
    expect(active()).toBe(0);
    expect(field.getAttribute('aria-activedescendant')).toBe($$('[data-result]')[0]!.id);
    key(field, 'ArrowDown');
    expect(active()).toBe(1);
    key(field, 'ArrowUp');
    key(field, 'ArrowUp');
    expect(active()).toBe($$('[data-result]').length - 1); // wrapped round
    key(field, 'ArrowDown');
    key(field, 'ArrowDown');
    expect(active()).toBe(1);
    const second = $$('[data-result]')[1]!.dataset.option!;
    key(field, 'Enter');
    expect(held()).toBe(second);
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
  });

  it('says "No match" and applies nothing on Enter', () => {
    mount(<Harness />);
    typeInto(searchBox(), 'qqqzzz');
    expect($('[data-no-match]')!.textContent).toBe('No match');
    expect($('[data-no-match]')!.getAttribute('role')).toBe('status');
    key(searchBox(), 'Enter');
    expect(held()).toBe('');
  });

  it('finds in both languages whatever the screen speaks, with synonyms and a light reading of Arabic', () => {
    mount(<Harness />);
    for (const [q, id] of [['تاج', 'crown'], ['filling', 'restoration'], ['cap', 'crown'], ['root canal', 'rct'], ['cleaning', 'scaling'], ['ext', 'extraction'], ['حشوه', 'restoration'], ['اونلاي', 'onlay']] as const) {
      typeInto(searchBox(), q);
      expect(rows()[0], q).toBe(id);
    }
    typeInto(searchBox(), 'bridge');
    expect(rows()).toEqual(expect.arrayContaining(['bridgeAbutment', 'bridgePontic']));
  });

  it('never lists a retired option, finds an own one', () => {
    mount(<Harness />);
    typeInto(searchBox(), 'sealant');
    expect(rows()).not.toContain('sealant');
    typeInto(searchBox(), 'splint');
    expect(rows()).toContain('u_plan0001');
  });

  it('Escape empties the field first, and only then is left to the chart', () => {
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    mount(<Harness />);
    searchBox()!.focus();
    typeInto(searchBox(), 'crown');
    esc();
    expect(searchBox()!.value).toBe('');
    expect(outer.mock.calls.filter((c) => (c[0] as KeyboardEvent).key === 'Escape')).toHaveLength(0);
    esc();
    expect(outer.mock.calls.filter((c) => (c[0] as KeyboardEvent).key === 'Escape')).toHaveLength(1);
    document.removeEventListener('keydown', outer);
  });

  it('does not take Backspace from the field', () => {
    mount(<Harness />);
    click(button('Browse all by specialty'));
    typeInto(searchBox(), 'crown');
    key(searchBox(), 'Backspace');
    expect(depth()).toBe('1');
  });
});

describe('browsing by specialty', () => {
  it('"Browse all by specialty" opens big tiles, the case’s group first and marked, each with its icon, name and number of items', () => {
    const depths: number[] = [];
    mount(<Harness onDepth={(n) => depths.push(n)} />);
    click(button('Browse all by specialty'));
    expect(depths).toEqual([1]);
    expect(depth()).toBe('1');
    expect($$('[data-group-tile]').map((t) => t.dataset.groupTile)).toEqual(['endo', 'prostho', 'resto', 'perio', 'implant', 'surgery', 'ortho', 'pedo', 'other']);
    const endo = $('[data-group-tile="endo"]')!;
    expect(endo.hasAttribute('data-case-group')).toBe(true);
    expect(endo.className).toContain('border-accent');
    expect(endo.getAttribute('aria-label')).toBe('Endodontics, 3 items, this case’s specialty');
    expect(endo.textContent).toBe('Endodontics3 items');
    expect(endo.querySelector('svg')).toBeTruthy();
    expect($('[data-group-tile="prostho"]')!.hasAttribute('data-case-group')).toBe(false);
    expect($('[data-group-tile="prostho"]')!.textContent).toBe('Prosthodontics7 items');
    expect($('[data-group-tile="resto"]')!.textContent).toBe('Restorative4 items'); // sealant is hidden
    expect($('[data-group-tile="other"]')!.textContent).toBe('Other3 items'); // observe, the dentist’s own splint, "Other (note)"
    expect($('[data-group-tile="implant"]')!.textContent).toBe('Implant1 item');
    // 3 across at every width (the longest name must fit in the 480 px pop-up)
    expect($('[data-group-tile]')!.parentElement!.className).toContain('grid-cols-3');
    expect(searchBox()).toBeTruthy(); // search stays available
    expect(document.activeElement).toBe(button('Back to suggestions'));
  });

  it('a case with no group of its own gets the default order and no mark', () => {
    mount(<Harness specialty="tmd" />);
    click(button('Browse all by specialty'));
    expect($$('[data-group-tile]').map((t) => t.dataset.groupTile)[0]).toBe('prostho');
    expect($('[data-case-group]')).toBeNull();
  });

  it('a tile opens the items of its group as chips (Bridge merged), with Back to the specialties', () => {
    mount(<Harness />);
    browseTo(document, 'plan', 'crown');
    expect(depth()).toBe('2');
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['crown', '@bridge', 'veneer', 'onlay', 'postCore', 'denture', 'occlusalAdjust']);
    expect(opt('bridgeAbutment')).toBeNull();
    expect(opt('bridgePontic')).toBeNull();
    expect(button('Back to specialties')).toBeTruthy();
    expect(document.activeElement).toBe(button('Back to specialties'));
    expect(opt('@bridge')!.textContent).toContain('Bridge');
    expect(opt('@bridge')!.textContent).toContain('abutment or pontic');
    expect(opt('veneer')!.getAttribute('aria-pressed')).toBe('false');
    expect(opt('crown')!.querySelector('svg')).toBeTruthy(); // a chevron: it has kinds
  });

  it('an item with kinds opens its level: Back, the breadcrumb, "Just <root>", then the kinds; Back and Escape and Backspace unwind one level at a time', () => {
    const depths: number[] = [];
    mount(<Harness onDepth={(n) => depths.push(n)} />);
    browseTo(document, 'plan', 'extraction');
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['extraction', 'exposure', 'lesionSurgery', 'replant']);
    click(opt('extraction'));
    expect(held()).toBe(''); // opening a level chooses nothing
    expect($('nav')!.textContent).toBe('Extraction');
    expect($('nav')!.getAttribute('aria-label')).toBe('Options for Extraction');
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['extraction', 'extraction.surgical', 'extraction.socket', 'extraction.rootTip', 'extraction.coronectomy', 'extraction.alveoloplasty', 'extraction.u_mini0001']); // retired "simple" hidden
    expect(button('Just Extraction')).toBeTruthy();
    expect(button('Back to the list')).toBeTruthy();
    expect(document.activeElement).toBe(button('Back to the list'));
    expect(depths).toEqual([1, 2, 3]);
    click(button('Back to the list'));
    expect(depth()).toBe('2');
    expect(document.activeElement).toBe(opt('extraction')); // focus returns to the chip that opened the level
    click(opt('extraction'));
    esc(); // Escape: back to the group
    expect(depth()).toBe('2');
    expect($('nav')).toBeNull();
    key($('[data-level-first]'), 'Backspace'); // Backspace: back to the tiles
    expect(depth()).toBe('1');
    expect(document.activeElement).toBe($('[data-group-tile="surgery"]'));
    esc(); // Escape: back to the first screen
    expect(depth()).toBe('0');
    expect(document.activeElement).toBe($('[data-browse]'));
    expect(depths).toEqual([1, 2, 3, 2, 3, 2, 1, 0]);
  });

  it('a tap on a kind ticks it and the picker STAYS on the level; the root names everything ticked', () => {
    mount(<Harness />);
    browseTo(document, 'plan', 'extraction');
    click(opt('extraction'));
    const socket = opt('extraction.socket')!;
    click(socket);
    expect(held()).toBe('extraction.socket');
    expect($('nav')).toBeTruthy();
    expect(opt('extraction.socket')).toBe(socket); // not rebuilt: the keyboard focus stays on it
    expect(socket.getAttribute('aria-pressed')).toBe('true');
    click(opt('extraction.rootTip'));
    expect(held()).toBe('extraction.socket,extraction.rootTip');
    click(socket);
    expect(held()).toBe('extraction.rootTip');
    click(opt('extraction.socket'));
    click(button('Back to the list'));
    expect(opt('extraction')!.getAttribute('aria-pressed')).toBe('true');
    expect(opt('extraction')!.textContent).toContain('with socket preservation, root tip');
    expect(opt('extraction')!.querySelector('.line-clamp-2')).toBeTruthy();
  });

  it('"Just <root>" ticks the root and clears every kind below it; ticking a kind clears the bare root', () => {
    mount(<Harness held={['extraction.surgical']} />);
    browseTo(document, 'plan', 'extraction');
    click(opt('extraction'));
    expect(opt('extraction.surgical')!.getAttribute('aria-pressed')).toBe('true');
    click(button('Just Extraction'));
    expect(held()).toBe('extraction');
    expect($('nav')).toBeTruthy();
    click(opt('extraction.rootTip'));
    expect(held()).toBe('extraction.rootTip');
    expect(button('Just Extraction')!.getAttribute('aria-pressed')).toBe('false');
    click(button('Just Extraction'));
    click(button('Just Extraction'));
    expect(held()).toBe('');
  });

  it('opens a third level, shows the whole path as the breadcrumb, and goes back one level at a time', () => {
    mount(<Harness />);
    browseTo(document, 'plan', 'extraction');
    click(opt('extraction'));
    click(opt('extraction.surgical'));
    expect($$('nav li').map((li) => li.textContent)).toEqual(['Extraction', 'Surgical']);
    expect(button('Just Surgical')).toBeTruthy();
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['extraction.surgical', 'extraction.surgical.cyst', 'extraction.surgical.bone', 'extraction.surgical.sectioning']);
    click(opt('extraction.surgical.cyst'));
    expect(held()).toBe('extraction.surgical.cyst');
    expect(depth()).toBe('4');
    click(button('Back to the list'));
    click(button('Back to the list'));
    expect($('nav')).toBeNull();
    expect(depth()).toBe('2');
    expect(opt('extraction')!.textContent).toContain('surgical · with cyst removal');
  });

  it('search stays available on the tiles; results replace them, and Back works from there', () => {
    mount(<Harness />);
    click(button('Browse all by specialty'));
    typeInto(searchBox(), 'whitening');
    expect($('[data-group-tile]')).toBeNull();
    click($('[data-result][data-option="whitening"]'));
    expect(held()).toBe('whitening');
    expect($('[data-group-tile]')).toBeTruthy(); // the tiles are back, we are still browsing
    expect(depth()).toBe('1');
    click(button('Back to suggestions'));
    expect(depth()).toBe('0');
    expect(blockIds('held')).toEqual(['whitening']);
  });

  it('a dentist’s own option sits in Other, and a hidden one is not offered', () => {
    mount(<Harness />);
    browseTo(document, 'plan', 'u_plan0001');
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['other', 'observe', 'u_plan0001']);
    click(opt('u_plan0001'));
    expect(held()).toBe('u_plan0001');
    unmount();
    mount(<Harness />);
    browseTo(document, 'plan', 'sealant');
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['restoration', 'fluoride', 'whitening', 'recontour']);
  });
});

describe('the Bridge item', () => {
  it('asks for the abutment or the pontic, then shows that real root’s own level, and writes the real ids', () => {
    mount(<Harness />);
    browseTo(document, 'plan', 'bridgeAbutment');
    click(opt('@bridge'));
    expect(depth()).toBe('3');
    expect(button('Back to the list')).toBeTruthy();
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['bridgeAbutment', 'bridgePontic']);
    expect(opt('bridgeAbutment')!.textContent).toContain('Abutment (supporting tooth)');
    expect(opt('bridgePontic')!.textContent).toContain('Pontic (replaced tooth)');
    click(opt('bridgeAbutment'));
    expect($('nav')!.textContent).toBe('Bridge abutment');
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['bridgeAbutment', 'bridgeAbutment.conventional', 'bridgeAbutment.resinBonded', 'bridgeAbutment.implant', 'bridgeAbutment.cantilever']);
    expect(button('Just Bridge abutment')).toBeTruthy();
    click(button('Just Bridge abutment'));
    expect(held()).toBe('bridgeAbutment');
    click(button('Back to the list'));
    expect(opt('bridgeAbutment')!.getAttribute('aria-pressed')).toBe('true');
    expect(opt('bridgePontic')!.getAttribute('aria-pressed')).toBe('false');
    click(opt('bridgePontic'));
    click(opt('bridgePontic.conventional'));
    expect(held()).toBe('bridgeAbutment,bridgePontic.conventional');
    click(button('Back to the list'));
    click(button('Back to the list'));
    // the Bridge chip is held, and says which part
    expect(opt('@bridge')!.getAttribute('aria-pressed')).toBe('true');
    expect(opt('@bridge')!.textContent).toContain('abutment, pontic · conventional');
    expect(opt('@bridge')!.textContent).not.toContain('abutment or pontic');
  });

  it('the real ids are what the first screen shows as held (nothing printed anywhere changes)', () => {
    mount(<Harness held={['bridgePontic']} />);
    expect(button('Remove Bridge pontic')).toBeTruthy();
    browseTo(document, 'plan', 'crown');
    expect(opt('@bridge')!.getAttribute('aria-pressed')).toBe('true');
    expect(opt('@bridge')!.textContent).toContain('pontic');
  });

  it('works on the findings side with abutment / pontic, and shows only the parts that are offered', () => {
    mount(<FindingsHarness />);
    browseTo(document, 'findings', 'abutment');
    click(opt('@bridge'));
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['abutment', 'pontic']);
    click(opt('pontic'));
    click(button('Just Bridge pontic'));
    expect(held()).toBe('pontic');
    unmount();
    const hidden = mergeTrees(BUILTIN_TREE, { plan: [{ id: 'bridgeAbutment', retired: true }] });
    mount(<Harness nodes={hidden.plan} />);
    browseTo(document, 'plan', 'crown');
    click(opt('@bridge'));
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['bridgePontic']);
  });
});

describe('the Bridge chip on the first screen', () => {
  it('Findings: "Common in Prosthodontics" shows ONE Bridge chip where the first bridge root stood, and it opens the Bridge level', () => {
    mount(<FindingsHarness specialty="prostho" />);
    const main = findingsFor('prostho', BUILTIN_TREE).main;
    expect(main).toEqual(expect.arrayContaining(['abutment', 'pontic']));
    const ids = blockIds('common');
    expect(ids).not.toContain('abutment');
    expect(ids).not.toContain('pontic');
    expect(ids.filter((i) => i === '@bridge')).toHaveLength(1);
    expect(ids.length).toBeLessThanOrEqual(4);
    const expected = main.flatMap((id, i) => (id === 'abutment' || id === 'pontic' ? (main.findIndex((x) => x === 'abutment' || x === 'pontic') === i ? ['@bridge'] : []) : [id])).slice(0, 4);
    expect(ids).toEqual(expected);
    expect(opt('@bridge')!.textContent).toContain('Bridge');
    click(opt('@bridge'));
    expect(depth()).toBe('1');
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['abutment', 'pontic']);
    click(button('Back to the list'));
    expect(document.activeElement).toBe(opt('@bridge')); // Back gives the keyboard to the chip
  });

  it('Findings: the Bridge chip is not offered when the tooth holds a bridge part, and "You use most" does not repeat the roots while it is', () => {
    mount(<FindingsHarness specialty="prostho" held={['abutment.defective']} />);
    expect(blockIds('common')).not.toContain('@bridge');
    expect(blockIds('common')).not.toContain('pontic');
    unmount();
    function WithUsage() {
      return <OptionPicker nodes={BUILTIN_TREE.findings} lang="en" side="findings" specialty="prostho" main={findingsFor('prostho', BUILTIN_TREE).main} usage={{ pontic: 5, 'abutment.defective': 4 }} held={[]} onToggle={() => undefined} swatch={() => null} />;
    }
    mount(<WithUsage />);
    expect(blockIds('common')).toContain('@bridge');
    expect(blockIds('used') ?? []).not.toContain('pontic');
  });

  it('"You use most": a bridge part reads Bridge with the role (and kind) below it, and a tap applies exactly that id', () => {
    mount(<Harness usage={{ 'bridgeAbutment.resinBonded': 9, bridgePontic: 8 }} />);
    expect(blockIds('used')).toEqual(['bridgeAbutment.resinBonded', 'bridgePontic']);
    const kind = opt('bridgeAbutment.resinBonded')!;
    expect($$('span', kind).map((x) => x.textContent)).toEqual(['Bridgeabutment · resin-bonded', 'abutment · resin-bonded']);
    const bare = opt('bridgePontic')!;
    expect(bare.textContent).toBe('Bridgepontic');
    click(bare);
    expect(held()).toBe('bridgePontic');
  });

  it('says the Bridge chips in Arabic', async () => {
    await i18n.changeLanguage('ar');
    mount(<Harness lang="ar" usage={{ 'bridgeAbutment.resinBonded': 9, bridgePontic: 8 }} />);
    expect(opt('bridgePontic')!.textContent).toBe('جسروسيط');
    expect(opt('bridgeAbutment.resinBonded')!.textContent).toContain('جسر');
    expect(opt('bridgeAbutment.resinBonded')!.textContent).toContain('دعامة · ');
  });
});

describe('Arabic', () => {
  it('speaks Arabic: the chevrons mirror, the tiles and the blocks are in Arabic', async () => {
    await i18n.changeLanguage('ar');
    mount(<Harness lang="ar" held={['rct']} usage={{ crown: 2 }} suggestions={[{ id: 'onlay', reason: 'تسوس · عميق' }]} />);
    expect(block('held')!.querySelector('h3')!.textContent).toBe('على هذا السن');
    expect(block('suggested')!.querySelector('h3')!.textContent).toBe('مقترح لهذا السن');
    expect(block('used')!.querySelector('h3')!.textContent).toBe('الأكثر استخداماً عندك');
    expect(opt('onlay')!.textContent).toContain('تسوس · عميق');
    expect(searchBox()!.getAttribute('placeholder')).toBe('ابحث عن علاج…');
    click(button('تصفّح الكل حسب التخصص'));
    expect($('[data-group-tile="endo"]')!.textContent).toBe('علاج الجذور3 عناصر');
    expect($('[data-group-tile="implant"]')!.textContent).toBe('الزراعةعنصر واحد');
    expect($('[data-group-tile="prostho"]')!.textContent).toBe('التركيبات7 عناصر');
    click($('[data-group-tile="surgery"]'));
    expect(opt('extraction')!.querySelector('svg')!.getAttribute('class')).toContain('rtl:rotate-180');
    click(opt('extraction'));
    expect(button('رجوع إلى القائمة')).toBeTruthy();
    expect(button('خلع فقط')).toBeTruthy();
    expect($('nav')!.textContent).toBe('خلع');
  });

  it('searches in English while the screen is Arabic, and prints the path in Arabic', async () => {
    await i18n.changeLanguage('ar');
    mount(<Harness lang="ar" />);
    typeInto(searchBox(), 'zirconia');
    expect($('[data-result][data-option="crown.zirconia"]')!.textContent).toContain('تاج · زركون');
    expect($('[data-result][data-option="crown.zirconia"]')!.textContent).toContain('التركيبات');
    typeInto(searchBox(), 'جسر');
    expect(rows()).toEqual(expect.arrayContaining(['bridgeAbutment', 'bridgePontic']));
  });

  it('says the Bridge in Arabic and the real parts as Arabic words', async () => {
    await i18n.changeLanguage('ar');
    mount(<Harness lang="ar" />);
    browseTo(document, 'plan', 'crown');
    expect(opt('@bridge')!.textContent).toContain('جسر');
    expect(opt('@bridge')!.textContent).toContain('دعامة أو وسيط');
    click(opt('@bridge'));
    expect(opt('bridgeAbutment')!.textContent).toContain('دعامة (السن الحامل)');
    expect(opt('bridgePontic')!.textContent).toContain('وسيط (السن المعوَّض)');
  });

  it('names “No match” in Arabic', async () => {
    await i18n.changeLanguage('ar');
    mount(<Harness lang="ar" />);
    typeInto(searchBox(), 'qqqzzz');
    expect($('[data-no-match]')!.textContent).toBe('لا توجد نتيجة');
  });
});
