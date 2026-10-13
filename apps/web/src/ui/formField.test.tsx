import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { $, $$, click, key, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { CHECKLIST_TWO_COLUMNS_AT, DerivedRow, FieldBlock, FormFields, JumpChip, MEASURE_ROW_WIDE_AT, MeasureRow, OptionGroup, OptionMatrix, ReviewSwitch, optionLayout, optionMinWidth, splitLabel, unitPadding } from './formField';

// vitest runs from apps/web
const css = () => readFileSync(resolve(process.cwd(), 'src/styles/forms.css'), 'utf8');

describe('the stylesheet follows the form own width, not the screen', () => {
  it('uses container queries at the same widths as the code', () => {
    const c = css();
    expect(c).toContain(`@container (min-width: ${MEASURE_ROW_WIDE_AT}px)`);
    expect(c).toContain(`@container (min-width: ${CHECKLIST_TWO_COLUMNS_AT}px)`);
    expect(c).toContain('container-type: inline-size');
    // no screen-width media query decides the form layout
    expect(c).not.toMatch(/@media\s*\(min-width/);
  });
  it('puts the status chips in ONE column at the end edge of a wide row', () => {
    const wide = css().split(`@container (min-width: ${MEASURE_ROW_WIDE_AT}px)`)[1]!;
    expect(wide).toMatch(/grid-template-areas:\s*'name\s+value\s+read\s+status'/);
  });
  it('reserves the longest reading with an invisible copy, without putting its text in the page', () => {
    const c = css();
    expect(c).toMatch(/\.cc-ghost::after\s*\{[^}]*content:\s*attr\(data-ghost\)[^}]*visibility:\s*hidden/s);
  });
  it('has a quiet choice grid with equal columns and never fewer than two to a row', () => {
    expect(css()).toMatch(/\.cc-opts\s*\{[^}]*repeat\(auto-fill, minmax\(min\(var\(--opt-min[^}]*calc\(50% - 0\.25rem\)\), 1fr\)\)/s);
  });
});

describe('splitLabel: a long qualifier becomes a quieter second part', () => {
  it('splits a closing bracket that holds words', () => {
    expect(splitLabel('Overbite (% of lower incisor crown)')).toEqual({ name: 'Overbite', qualifier: '(% of lower incisor crown)' });
    expect(splitLabel('Curve of Spee depth (lower)')).toEqual({ name: 'Curve of Spee depth', qualifier: '(lower)' });
    expect(splitLabel('البروز الأفقي (Overjet)')).toEqual({ name: 'البروز الأفقي', qualifier: '(Overjet)' });
  });
  it('leaves units and signs where they are', () => {
    expect(splitLabel('Overbite (mm)')).toEqual({ name: 'Overbite (mm)' });
    expect(splitLabel('Upper arch: crowding (+) / spacing (−)')).toEqual({ name: 'Upper arch: crowding (+) / spacing (−)' });
    expect(splitLabel('Overjet')).toEqual({ name: 'Overjet' });
  });
});

describe('option groups', () => {
  it('sizes the equal columns from the longest label, within a range that keeps 2 to a row on a phone', () => {
    expect(optionMinWidth(['No', 'Yes'])).toBe(88);
    expect(optionMinWidth(['Class III, half unit'])).toBeLessThanOrEqual(132);
    expect(optionMinWidth(['x'.repeat(80)])).toBe(132);
  });
  it('uses a segmented control only for 2 or 3 short single choices', () => {
    expect(optionLayout(['Right', 'Left'], false)).toBe('segmented');
    expect(optionLayout(['Class I', 'Class II', 'Class III'], false)).toBe('segmented');
    expect(optionLayout(['Retroclined', 'Normal', 'Proclined'], false)).toBe('grid');
    expect(optionLayout(['Right', 'Left'], true)).toBe('grid');
    expect(optionLayout(['a', 'b', 'c', 'd'], false)).toBe('grid');
  });
  it('unit padding makes room for the unit and for the plus-minus button', () => {
    expect(unitPadding()).toBeUndefined();
    expect(unitPadding('mm')!.paddingInlineEnd).toBe('2.84rem');
    expect(unitPadding(undefined, true)!.paddingInlineStart).toBe('2.5rem');
  });
});

describe('the pieces', () => {
  beforeAll(() => setupDom());
  afterEach(() => {
    unmount();
    document.documentElement.dir = 'ltr';
  });

  it('a measurement row keeps flex flex-col, the four slots, and a tinted edge only for a value outside the norm', () => {
    mount(
      <>
        <MeasureRow name="A" norm={null} value={<input />} status={null} reading={null} state="low" tone="warn" abnormal ghost="Severely increased" />
        <MeasureRow name="B" norm={null} value={<input />} status={null} reading={null} state="empty" />
      </>,
    );
    const [a, b] = $$('[data-row]');
    expect(a!.className).toContain('flex');
    expect(a!.className).toContain('flex-col');
    expect(a!.getAttribute('data-tone')).toBe('warn');
    expect(a!.getAttribute('data-abnormal')).toBe('true');
    expect($('[data-slot="reading"]', a!)!.getAttribute('data-ghost')).toBe('Severely increased');
    // the invisible copy is a CSS pseudo-element: the sentence is not in the page twice
    expect(a!.textContent).not.toContain('Severely');
    expect(b!.getAttribute('data-tone')).toBeNull();
    expect(b!.getAttribute('data-state')).toBe('empty');
  });

  it('shows the chosen option with a tick as well as a colour, and the expected answer quieter than an abnormal one', () => {
    mount(
      <OptionGroup
        labelledBy="l"
        onToggle={() => {}}
        layout="grid"
        items={[
          { value: 'a', label: 'None', on: true, normal: true },
          { value: 'b', label: 'Anterior', on: true, flag: true },
          { value: 'c', label: 'Posterior', on: false },
        ]}
      />,
    );
    const [a, b, c] = $$('button');
    expect($('svg', a!)).not.toBeNull();
    expect($('svg', c!)).toBeNull();
    expect(a!.className).toContain('bg-surface-2');
    expect(a!.className).not.toContain('bg-accent-soft');
    expect(a!.className).toContain('font-semibold');
    expect(b!.className).toContain('bg-danger-soft');
    expect(b!.className).toContain('font-bold');
  });

  it('the review switch is two buttons with the count and a pressed state', () => {
    let state = false;
    mount(<ReviewSwitch review={state} onChange={(v) => (state = v)} allLabel="All" outsideLabel="Outside the norm" count={4} aria="Show" />);
    const [all, outside] = $$('[data-review-switch] button');
    expect(all!.getAttribute('aria-pressed')).toBe('true');
    expect(outside!.getAttribute('aria-pressed')).toBe('false');
    expect(outside!.textContent).toBe('Outside the norm4');
    click(outside!);
    expect(state).toBe(true);
  });

  const columns = (log: string[]) =>
    ['R', 'L'].map((k, i) => ({ key: k, caption: i ? 'Left' : 'Right', groupLabel: `Molar ${k}`, groupId: `g${k}`, current: undefined as string | undefined, status: null, onSet: (v: string | undefined) => log.push(`${k}:${v}`) }));
  const rows = [
    { value: 'I', label: 'Class I', normal: true },
    { value: 'II', label: 'Class II', flag: true },
    { value: 'III', label: 'Class III', flag: true },
  ];

  it('the matrix is one radio group per side, with a single Tab stop each and the arrows moving within a column', () => {
    const log: string[] = [];
    mount(<OptionMatrix title="Molar relationship" titleId="t" rows={rows} columns={columns(log)} />);
    const groups = $$('[role="radiogroup"]');
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => document.getElementById(g.getAttribute('aria-labelledby')!)!.textContent)).toEqual(['Molar R', 'Molar L']);
    const [r1, r2] = $$('[role="radio"]', groups[0]!);
    expect($$('[role="radio"]', groups[0]!)).toHaveLength(3);
    expect(r1!.tabIndex).toBe(0);
    expect(r2!.tabIndex).toBe(-1);
    r1!.focus();
    key(r1!, 'ArrowDown');
    expect(log).toEqual(['R:II']);
    expect(document.activeElement).toBe(r2);
    key(r1!, 'ArrowUp'); // from the first answer, up wraps to the last
    expect(log.at(-1)).toBe('R:III');
    // sideways moves the focus to the same answer of the next side, choosing nothing
    key(r2!, 'ArrowRight');
    expect(document.activeElement).toBe($$('[role="radio"]', groups[1]!)[1]);
    expect(log).toHaveLength(2);
  });

  it('every target is 44 px and has the answer as its name', () => {
    mount(<OptionMatrix title="Molar relationship" titleId="t" rows={rows} columns={columns([])} />);
    const radio = $('[role="radio"]')!;
    expect(radio.className).toContain('min-h-11');
    expect(radio.textContent).toBe('Class I');
  });

  it('keeps the patient right on the viewer left in a right-to-left page (the same rule as the tooth chart)', () => {
    document.documentElement.dir = 'rtl';
    mount(<OptionMatrix title="t" titleId="t" rows={rows} columns={columns([])} mirror />);
    const [r, l] = $$('[role="radiogroup"]').map((g) => $('[role="radio"]', g)!.style.gridColumn);
    // the answers are column 1 (on the right in a right-to-left page); the first side is the farthest column, so it stays on the left
    expect([r, l]).toEqual(['3', '2']);
    unmount();
    mount(<OptionMatrix title="t" titleId="t" rows={rows} columns={columns([])} />);
    const [r2, l2] = $$('[role="radiogroup"]').map((g) => $('[role="radio"]', g)!.style.gridColumn);
    expect([r2, l2]).toEqual(['2', '3']);
  });
});

describe('P2 / P3 / P4 / P6 in the stylesheet', () => {
  it('the tinted edge lives in the gutter (logical, so it flips in Arabic) and the rows have no inline padding of their own', () => {
    const c = css();
    expect(c).toMatch(/\.cc-list > \[data-tone\]::before\s*\{[^}]*inset-inline-start:\s*-0\.625rem/s);
    const rule = /\.cc-list > \* \{([^}]*)\}/.exec(c)![1]!;
    expect(rule).not.toMatch(/padding-inline|border-inline/);
    expect(c).toMatch(/\.cc-list > \[data-tone='danger'\]::before\s*\{[^}]*var\(--danger\)/s);
    expect(c).toMatch(/\.cc-list > \[data-tone='warn'\]::before\s*\{[^}]*var\(--warn\)/s);
  });
  it('the plus-minus button is invisible until its box is typed in, and fades in without moving anything', () => {
    const c = css();
    expect(c).toMatch(/\.cc-sign\s*\{[^}]*opacity:\s*0[^}]*pointer-events:\s*none/s);
    expect(c).toMatch(/\.cc-valuebox:focus-within \.cc-sign\s*\{[^}]*opacity:\s*1/s);
    expect(c).toMatch(/prefers-reduced-motion[^{]*\{\s*\.cc-sign\s*\{[^}]*transition:\s*none/s);
  });
  it('a derived row is two lines, and ONE line in the columns of the number rows from 560 px', () => {
    const c = css();
    expect(c).toMatch(/\.cc-drow\s*\{[^}]*'name  chip'\s*'basis change'/s);
    const wide = /@container \(min-width: 560px\)\s*\{\s*\.cc-drow\s*\{([^}]*)\}/.exec(c)![1]!;
    expect(wide).toContain('grid-template-columns: minmax(0, 1.15fr) minmax(0, 1.35fr) 8.5rem 6.5rem');
    expect(wide).toContain("'name  basis chip change'");
  });
  it('two columns of rows only on a form wide enough for the whole one-line row in each column', () => {
    const c = css();
    expect(c).toMatch(/@container \(min-width: 1160px\)[^@]*\.cc-list\[data-cols='2'\]/s);
    expect(c).toMatch(/\.cc-list\[data-cols='2'\] > :not\(\[data-row\]\)\s*\{[^}]*grid-column:\s*1 \/ -1/s);
  });
});

describe('P4 two-word answers', () => {
  it('count the tick, so "High angle" is given room for two columns in a 311 px column and never wraps', () => {
    const min = optionMinWidth(['Low angle', 'Average', 'High angle']);
    expect(min).toBeGreaterThanOrEqual(112);
    // columns that fit in 311 px: floor((311 + 8) / (min + 8)) is 2, and two columns are 151 px each
    expect(Math.floor((311 + 8) / (min + 8))).toBe(2);
  });
});

describe('the pieces, round 2b', () => {
  beforeAll(() => setupDom());
  afterEach(() => {
    unmount();
    document.documentElement.dir = 'ltr';
  });

  it('P5: the jump chip has an arrow instead of an underline and is a button', () => {
    let hit: HTMLElement | null | undefined;
    mount(
      <section>
        <JumpChip label="Go" onJump={(el) => (hit = el)}>
          3 outside the norm
        </JumpChip>
      </section>,
    );
    const b = $('[data-jump]')!;
    expect(b.tagName).toBe('BUTTON');
    expect(b.className).not.toContain('underline');
    expect($('svg', b)).not.toBeNull();
    click(b);
    expect(hit?.tagName).toBe('SECTION');
  });

  const three = (on?: string) => (
    <OptionGroup labelledBy="l" onToggle={() => {}} layout="grid" items={['A', 'B', 'C'].map((v) => ({ value: v, label: v, on: v === on }))} />
  );
  it('P7: a single choice is a radio group with ONE tab stop (the chosen one, else the first)', () => {
    mount(three());
    expect($$('[role="radio"]').map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    unmount();
    mount(three('B'));
    expect($$('[role="radio"]').map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
  });
  it('P7: the arrows move AND choose, and wrap; right-to-left swaps left and right', () => {
    const log: string[] = [];
    mount(<OptionGroup labelledBy="l" onToggle={(v) => log.push(v)} layout="grid" items={['A', 'B', 'C'].map((v) => ({ value: v, label: v, on: v === 'A' }))} />);
    const [a, b, c] = $$<HTMLButtonElement>('[role="radio"]');
    a!.focus();
    key(a!, 'ArrowRight');
    expect(log).toEqual(['B']);
    expect(document.activeElement).toBe(b);
    key(a!, 'ArrowLeft'); // from the first one, back wraps to the last
    expect(log.at(-1)).toBe('C');
    expect(document.activeElement).toBe(c);
    key(b!, 'ArrowDown');
    expect(log.at(-1)).toBe('C');
    key(b!, 'ArrowUp');
    expect(log.at(-1)).toBe('A');
    document.documentElement.dir = 'rtl';
    key(a!, 'ArrowLeft'); // in a right-to-left page, left is forward
    expect(log.at(-1)).toBe('B');
  });
  it('P7: a multiple choice keeps every button in the Tab order and ignores the arrows (it is not a radio group)', () => {
    const log: string[] = [];
    mount(<OptionGroup labelledBy="l" multi onToggle={(v) => log.push(v)} layout="grid" items={['A', 'B'].map((v) => ({ value: v, label: v, on: false }))} />);
    const [a] = $$<HTMLButtonElement>('button');
    expect($$('button').map((x) => x.tabIndex)).toEqual([0, 0]);
    key(a!, 'ArrowRight');
    expect(log).toEqual([]);
  });
  it('P7: Space / Enter (a click) on the chosen answer clears it', () => {
    const log: string[] = [];
    mount(<OptionGroup labelledBy="l" onToggle={(v) => log.push(v)} layout="grid" items={['A', 'B'].map((v) => ({ value: v, label: v, on: v === 'A' }))} />);
    click($$('button')[0]!);
    expect(log).toEqual(['A']); // the caller toggles: the chosen one again is a clear
  });

  it('P4: the derived row says the source once, keeps the long sentence for screen readers, and shows it when opened', () => {
    let open = false;
    const reason = <span data-derived-reason>FMA 33°: High angle / vertical grower</span>;
    const view = (o: boolean) => (
      <DerivedRow name="Vertical pattern" nameId="n" valueLabel="High angle" badge={<span data-derived-badge>From ceph</span>} basis="FMA 33°" reason={reason} changeLabel={o ? 'Done' : 'Change'} open={o} onToggle={() => (open = !open)}>
        <span data-opened>answers</span>
      </DerivedRow>
    );
    mount(view(false));
    const row = $('[data-derived-row]')!;
    expect($('[data-derived-basis]', row)!.textContent).toBe('FMA 33°');
    expect($('[data-derived-badge]', row)!.textContent).toBe('From ceph');
    // the sentence is there for a screen reader, not beside the chip
    expect($('[data-derived-reason]', row)!.closest('.sr-only')).not.toBeNull();
    expect($('[data-opened]')).toBeNull();
    unmount();
    mount(view(true));
    expect($('[data-derived-reason]')!.closest('.sr-only')).toBeNull();
    expect($('[data-opened]')).not.toBeNull();
  });
  it('P4: without a short basis the reason is the quiet line (nothing is lost)', () => {
    mount(<DerivedRow name="N" nameId="n" valueLabel="Class II" badge={<span>From ceph</span>} reason={<span data-derived-reason>ANB 8°</span>} changeLabel="Change" open={false} onToggle={() => {}} />);
    expect($('[data-derived-reason]')!.closest('.sr-only')).toBeNull();
  });

  it('R5: a field block is label, control and ONE note line (the error replaces the hint), with the ids a test or a screen reader needs', () => {
    mount(
      <FormFields>
        <FieldBlock label="Phone" htmlFor="ph" hint="Stays on this device" hintId="ph-hint">
          <input id="ph" />
        </FieldBlock>
        <FieldBlock label="Name" htmlFor="nm" hint="A hint" message="Required" messageId="nm-msg">
          <input id="nm" />
        </FieldBlock>
      </FormFields>,
    );
    const [a, b] = $$('[data-field-block]');
    expect($('label', a!)!.textContent).toBe('Phone');
    expect($('#ph-hint')!.textContent).toBe('Stays on this device');
    expect($('[role="alert"]', b!)!.textContent).toBe('Required');
    expect($('#nm-msg')).not.toBeNull();
    expect(b!.textContent).not.toContain('A hint'); // the note line holds one thing
    expect($$('[data-slot="note"]', a!)).toHaveLength(1);
    expect($('.cc-form [data-fields]')).not.toBeNull();
  });
});
