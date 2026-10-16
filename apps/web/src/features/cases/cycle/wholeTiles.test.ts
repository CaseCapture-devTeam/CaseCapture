import { afterEach, describe, expect, it } from 'vitest';
import { useToothOptions } from '@/features/specialties/widgets/teeth/mine.store';
import { emptyDraft, retireWholeItem, saveWholeItem } from '@/features/specialties/widgets/teeth/ownItems';
import { wholeOf } from '@/features/specialties/widgets/toothOptionsConfig';
import { searchTiles, wholeGroups } from './wholeTiles';

const PLAN = [
  { label: 'Appliance', presets: ['MBT', 'Roth', 'None', 'Clear aligners'] },
  { label: 'Extractions', presets: ['Non-extraction', 'Upper 4s only'] },
  { label: 'Retention', presets: [] },
];
const draft = (name: string) => ({ ...emptyDraft(), name, badge: 'HB' });

afterEach(() => useToothOptions.getState().clear());

describe('the tiles of the whole-mouth treatment pop-up', () => {
  it('make one group per plan row that has treatments, in plan order, without "None"', () => {
    const g = wholeGroups(PLAN, [], []);
    expect(g.map((x) => x.row)).toEqual(['Appliance', 'Extractions']);
    expect(g[0]!.tiles.map((t) => t.pick.value)).toEqual(['MBT', 'Roth', 'Clear aligners']);
    expect(g[0]!.tiles[0]!.mark).toMatchObject({ badge: 'MB' });
  });

  it("put the dentist's own item in the plan group he chose, or in \"My own\" when the specialty lacks that group; a retired one only while it is held", () => {
    expect(saveWholeItem(draft('Habit breaker'), 'Appliance')).toMatchObject({ ok: true });
    expect(saveWholeItem(draft('Tongue crib'), 'Habit group')).toMatchObject({ ok: true });
    const own = wholeOf(useToothOptions.getState().mine);
    expect(own.map((o) => [o.label.en, o.row])).toEqual([
      ['Habit breaker', 'Appliance'],
      ['Tongue crib', 'Habit group'],
    ]);
    const g = wholeGroups(PLAN, own, []);
    expect(g[0]!.tiles.map((t) => t.pick.value)).toContain('Habit breaker');
    expect(g[0]!.tiles.find((t) => t.pick.value === 'Habit breaker')!.own).toBeTruthy();
    // a group the specialty lacks: "My own", written into the plan's last row
    const mine = g.find((x) => x.row === null)!;
    expect(mine.tiles.map((t) => t.pick)).toEqual([{ row: 'Retention', value: 'Tongue crib' }]);
    retireWholeItem(own[1]!.id);
    const after = wholeOf(useToothOptions.getState().mine);
    expect(wholeGroups(PLAN, after, []).some((x) => x.row === null)).toBe(false);
    expect(wholeGroups(PLAN, after, [{ row: 'Retention', value: 'Tongue crib' }]).some((x) => x.row === null)).toBe(true);
  });

  it('keep what a case holds that no list knows, as a tile in its group', () => {
    const g = wholeGroups(PLAN, [], [{ row: 'Extractions', value: 'Lower 5s only' }]);
    expect(g.find((x) => x.row === 'Extractions')!.tiles.map((t) => t.pick.value)).toContain('Lower 5s only');
  });

  it('search every word in the name or the group, the closest name first', () => {
    const g = wholeGroups(PLAN, [], []);
    expect(searchTiles(g, 'mbt').map((t) => t.pick.value)).toEqual(['MBT']);
    expect(searchTiles(g, 'extra').map((t) => t.pick.value)).toEqual(['Non-extraction', 'Upper 4s only']);
    expect(searchTiles(g, 'upper only').map((t) => t.pick.value)).toEqual(['Upper 4s only']);
    expect(searchTiles(g, 'zzz')).toEqual([]);
    expect(searchTiles(g, '  ')).toEqual([]);
  });

  it("refuse a nameless item, and save an edit under the same id", () => {
    expect(saveWholeItem(draft('  '), 'Appliance')).toEqual({ ok: false, problem: 'name' });
    const r = saveWholeItem(draft('Old name'), 'Appliance');
    if (!r.ok) throw new Error('not saved');
    expect(saveWholeItem(draft('New name'), 'Extractions', r.id)).toEqual({ ok: true, id: r.id });
    expect(wholeOf(useToothOptions.getState().mine)).toMatchObject([{ id: r.id, label: { en: 'New name' }, row: 'Extractions' }]);
  });
});
