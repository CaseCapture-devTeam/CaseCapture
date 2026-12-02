import { describe, expect, it } from 'vitest';
import { BUILTIN_TREE } from './builtinTree';
import { drawnOf, firstTab, tabCounts } from './DentitionTabs';
import { mouthRows } from './mouthMap';
import { frontTeeth } from './QuickSelect';
import { suggestPlan } from './smartSuggest';
import { colourForName } from './OwnItemForm';
import { OWN_COLORS } from './ownItems';

describe('Adult | Baby tabs', () => {
  it('a children case opens on the baby teeth, any other case on the adult teeth', () => {
    expect(firstTab('pedo', [])).toBe('baby');
    expect(firstTab('ortho', [])).toBe('adult');
    expect(firstTab(undefined, ['13', '53'])).toBe('adult');
  });
  it('a chart that holds only baby teeth opens on them', () => {
    expect(firstTab('ortho', ['53', '63'])).toBe('baby');
  });
  it('counts the recorded teeth of each tab', () => {
    expect(tabCounts(['13', '23', '53'])).toEqual({ adult: 2, baby: 1 });
    expect(tabCounts([])).toEqual({ adult: 0, baby: 0 });
  });
  it('each tab draws one full set: 32 adult or 20 baby teeth', () => {
    expect(mouthRows(drawnOf('adult')).flat()).toHaveLength(32);
    expect(mouthRows(drawnOf('baby')).flat()).toHaveLength(20);
  });
});

describe('Upper front 6 / Lower front 6', () => {
  it('canine to canine of the teeth that are drawn', () => {
    expect(frontTeeth(mouthRows('permanent'), true).sort()).toEqual(['11', '12', '13', '21', '22', '23']);
    expect(frontTeeth(mouthRows('permanent'), false).sort()).toEqual(['31', '32', '33', '41', '42', '43']);
    expect(frontTeeth(mouthRows('primary'), true).sort()).toEqual(['51', '52', '53', '61', '62', '63']);
  });
});

describe('impacted canine: exposure and traction first', () => {
  const first = (fdi: string) => suggestPlan({ teeth: [['impacted']], fdis: [fdi], tree: BUILTIN_TREE, held: [] })[0]?.id;
  it('a permanent canine is brought into the arch, extraction stays a choice', () => {
    expect(first('13')).toBe('exposure.bonding');
    const all = suggestPlan({ teeth: [['impacted']], fdis: ['23'], tree: BUILTIN_TREE, held: [] }).map((s) => s.id);
    expect(all).toContain('extraction.surgical');
  });
  it('both canines chosen together get the same first suggestion', () => {
    expect(suggestPlan({ teeth: [['impacted'], ['impacted']], fdis: ['13', '23'], tree: BUILTIN_TREE, held: [] })[0]?.id).toBe('exposure.bonding');
  });
  it('an impacted wisdom tooth keeps surgical extraction first', () => {
    expect(first('38')).toBe('extraction.surgical');
  });
  it('without the teeth, the table rule is unchanged', () => {
    expect(suggestPlan({ teeth: [['impacted']], tree: BUILTIN_TREE, held: [] })[0]?.id).toBe('extraction.surgical');
  });
});

describe('Add your own: the colour follows the name', () => {
  it('is one of the own colours and the same for the same name', () => {
    const c = colourForName('Ectopic eruption');
    expect(OWN_COLORS).toContain(c);
    expect(colourForName('  ectopic ERUPTION ')).toBe(c);
  });
});
