import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { $, $$, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { Cell, CellControl, CellLabel, CellReading, CellStatus, FORM_THREE_COLUMNS_AT, FORM_TWO_COLUMNS_AT, MEASURE_ROW_WIDE_AT, OptionGroup, formColumns, optionLayout, optionMinWidth, splitLabel } from './formField';

// vitest runs from apps/web
const css = () => readFileSync(resolve(process.cwd(), 'src/styles/forms.css'), 'utf8');

describe('formColumns: the grid follows the form own width', () => {
  it('has 1 column in a narrow form, 2 from 420 px, 3 from 760 px', () => {
    expect(formColumns(0)).toBe(1);
    expect(formColumns(326)).toBe(1);
    expect(formColumns(419)).toBe(1);
    expect(formColumns(420)).toBe(2);
    expect(formColumns(497)).toBe(2);
    expect(formColumns(759)).toBe(2);
    expect(formColumns(760)).toBe(3);
    expect(formColumns(1200)).toBe(3);
  });
  it('is the same rule the stylesheet applies (container queries on the form, not the screen)', () => {
    const c = css();
    expect(c).toContain(`@container (min-width: ${FORM_TWO_COLUMNS_AT}px)`);
    expect(c).toContain(`@container (min-width: ${FORM_THREE_COLUMNS_AT}px)`);
    expect(c).toContain(`@container (min-width: ${MEASURE_ROW_WIDE_AT}px)`);
    expect(c).toContain('container-type: inline-size');
    // no screen-width media query decides the form columns
    expect(c).not.toMatch(/@media\s*\(min-width/);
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

describe('option groups: an even grid or a segmented control, never a ragged wrap', () => {
  it('sizes the equal columns from the longest label, within a range that keeps 2 to a row on a phone', () => {
    expect(optionMinWidth(['No', 'Yes'])).toBe(96);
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
  it('the CSS grid has equal columns and never fewer than two to a row', () => {
    expect(css()).toMatch(/\.cc-opts\s*\{[^}]*repeat\(auto-fill, minmax\(min\(var\(--opt-min[^}]*calc\(50% - 0\.25rem\)\), 1fr\)\)/s);
  });
});

describe('the field anatomy', () => {
  beforeAll(() => setupDom());
  afterEach(() => unmount());
  it('draws four slots in order, even when the status and the reading are empty (reserved, so nothing moves)', () => {
    mount(
      <Cell>
        <CellLabel text="Overjet" htmlFor="x" />
        <CellControl>
          <input id="x" />
        </CellControl>
        <CellStatus />
        <CellReading />
      </Cell>,
    );
    const cell = $('[data-field]')!;
    expect(cell.className).toContain('flex');
    expect(cell.className).toContain('flex-col');
    expect(cell.className).toContain('cc-cell');
    expect($('[data-slot="status"]', cell)!.className).toContain('min-h-6');
    expect($('[data-slot="reading"]', cell)!.className).toContain('min-h-5');
    // each slot is on its own grid row, so side-by-side cells line up
    expect($('label', cell)!.className).toContain('row-start-1');
    expect($('[data-slot="status"]', cell)!.className).toContain('row-start-3');
    expect($('[data-slot="reading"]', cell)!.className).toContain('row-start-4');
  });
  it('a field that can never show a chip or a sentence does not keep a line for them', () => {
    mount(
      <Cell>
        <CellLabel text="Notes" htmlFor="y" />
        <CellStatus reserve={false} />
        <CellReading reserve={false} />
      </Cell>,
    );
    expect($('[data-slot="status"]')!.className).not.toContain('min-h-6');
    expect($('[data-slot="reading"]')!.className).not.toContain('min-h-5');
  });
  it('shows the chosen option with a tick as well as a colour, and keeps the radio semantics', () => {
    mount(
      <OptionGroup
        labelledBy="l"
        onToggle={() => {}}
        items={[
          { value: 'a', label: 'None', on: false },
          { value: 'b', label: 'Anterior', on: true, flag: true },
        ]}
      />,
    );
    const g = $('[role="radiogroup"]')!;
    expect(g.getAttribute('data-layout')).toBe('segmented');
    const [a, b] = $$('button', g);
    expect(a!.getAttribute('aria-checked')).toBe('false');
    expect(b!.getAttribute('aria-checked')).toBe('true');
    expect($('svg', a!)).toBeNull();
    expect($('svg', b!)).not.toBeNull();
  });
  it('lays the options of a long group on an even grid (the longest label sets the column)', () => {
    mount(<OptionGroup labelledBy="l" multi onToggle={() => {}} items={['Digit sucking', 'Tongue thrust', 'Mouth breathing'].map((label, i) => ({ value: String(i), label, on: false }))} />);
    const g = $('[role="group"]')!;
    expect(g.getAttribute('data-layout')).toBe('grid');
    expect(g.className).toContain('cc-opts');
    expect(g.getAttribute('style')).toContain('--opt-min');
  });
  it('is right-to-left safe: nothing in a group is pinned to a physical side', () => {
    document.documentElement.dir = 'rtl';
    mount(
      <OptionGroup
        labelledBy="l"
        onToggle={() => {}}
        items={[
          { value: 'R', label: 'يمين', on: true },
          { value: 'L', label: 'يسار', on: false },
        ]}
      />,
    );
    expect($$('button')).toHaveLength(2);
    expect($('[role="radiogroup"]')!.outerHTML).not.toMatch(/\b(ml|mr|pl|pr|left|right)-/);
    document.documentElement.dir = 'ltr';
  });
});
