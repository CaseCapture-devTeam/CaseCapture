import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { $, $$, click, key, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { CHECKLIST_TWO_COLUMNS_AT, MEASURE_ROW_WIDE_AT, MeasureRow, OptionGroup, OptionMatrix, ReviewSwitch, optionLayout, optionMinWidth, splitLabel, unitPadding } from './formField';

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
