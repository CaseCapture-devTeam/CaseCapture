import { describe, expect, it } from 'vitest';
import { TOOTH_OPTION_ID_RE, cleanMark, walkOrder } from '@casecapture/shared';
import { STARTER_TREATMENTS } from '@/features/cases/cycle/problemTreatments';
import { getSpecialty } from '@/app/stores';
import { MOUTH_FIRST, ORTHO_SEEDS, buildMouthCatalog } from './mouthItems';

const plan = (id: string) => getSpecialty(id).plan;
const ortho = () => buildMouthCatalog({ specialty: 'ortho', plan: plan('ortho'), own: [], extra: [] });

describe('whole-mouth treatments (the catalogue of the problem pop-up)', () => {
  it('Orthodontics has the whole-mouth items in its group, in the order of the plan rows, each with a name in both languages and a real mark', () => {
    const c = ortho();
    expect(c.groups.ortho).toEqual(['mAppliance', 'mExtraction', 'mAnchorage', 'mExpansion', 'mElastics', 'mSurgical', 'mRetention', 'mAdditional']);
    expect(MOUTH_FIRST.ortho).toEqual(c.groups.ortho);
    const ids = walkOrder(c.nodes);
    expect(ids.length).toBeGreaterThan(30);
    for (const id of ids) {
      expect(TOOTH_OPTION_ID_RE.test(id), id).toBe(true);
      const n = c.nodes.flatMap((r) => [r, ...(r.children ?? [])]).find((x) => x.id === id)!;
      expect(n.label.en.trim() && n.label.ar.trim(), id).toBeTruthy();
      expect(cleanMark(n.mark, 'plan'), id).toBeDefined();
    }
    expect(c.nodes.find((n) => n.id === 'mAppliance')!.children!.map((k) => k.label.en)).toEqual(['Roth', 'MBT', 'Self-ligating', 'Damon', 'Lingual', 'Clear aligners']);
    expect(c.nodes.find((n) => n.id === 'mElastics')!.children!.map((k) => k.label.en)).toEqual(['Class II', 'Class III']);
  });

  it('every item keeps its plan-row target, and it is a row and a preset the ortho plan has (or a new value in a row it has)', () => {
    const c = ortho();
    const rows = plan('ortho');
    const seen = new Set<string>();
    for (const s of ORTHO_SEEDS) for (const i of s.items) {
      const t = c.pickOf(`${s.id}.${i.id}`)!;
      const row = rows.find((r) => r.label === t.row);
      expect(row, `${s.id}.${i.id}: ${t.row}`).toBeDefined();
      seen.add(`${t.row}|${t.value}`);
    }
    expect(c.pickOf('mExtraction.fours')).toEqual({ row: 'Extractions', value: 'UR4 / UL4 / LR4 / LL4' });
    expect(c.pickOf('mAppliance.mbt')).toEqual({ row: 'Appliance', value: 'MBT' });
    expect(c.pickOf('mSurgical.orthognathic')).toEqual({ row: 'Additional dental TTT', value: 'Orthognathic referral' });
    // a preset of the ortho plan rows is never lost: every one is an item (except None, and the ones only a combined retainer names)
    for (const r of rows) for (const p of r.presets) if (p !== 'None' && p !== 'Upper Hawley + lower bonded' && p !== 'Crown / veneer' && p !== 'Whitening') expect(seen.has(`${r.label}|${p}`), `${r.label}|${p}`).toBe(true);
  });

  it('every starter suggestion of Orthodontics is an item of the catalogue (never a letters-only stand-in)', () => {
    const c = ortho();
    for (const list of STARTER_TREATMENTS.ortho ?? []) for (const [row, value] of list.picks) expect(c.idOf({ row, value }), `${row}|${value}`).toMatch(/^mAppliance|^mExtraction|^mAnchorage|^mExpansion|^mSurgical|^mRetention|^mAdditional/);
  });

  it('the aligner specialty shares them and keeps its own plan rows as roots of their own', () => {
    const c = buildMouthCatalog({ specialty: 'aligner', plan: plan('aligner'), own: [], extra: [] });
    expect(c.groups.ortho).toContain('mAppliance');
    expect(c.nodes.some((n) => n.label.en === 'System' && n.children?.some((k) => k.label.en === 'Invisalign'))).toBe(true);
    expect(c.pickOf(c.idOf({ row: 'System', value: 'Invisalign' }))).toEqual({ row: 'System', value: 'Invisalign' });
  });

  it('a specialty with no catalogue gets one root per plan row, in its own group', () => {
    const c = buildMouthCatalog({ specialty: 'endo', plan: plan('endo'), own: [], extra: [] });
    expect(c.groups.endo?.length).toBeGreaterThan(0);
    expect(c.groups.ortho).toBeUndefined();
    const first = c.nodes[0]!;
    expect(first.label.en).toBe(plan('endo')[0]!.label);
    expect(c.pickOf(first.children![0]!.id)).toEqual({ row: first.label.en, value: first.children![0]!.label.en });
  });

  it('his own treatments (mine.whole) are root items in "My own"; a retired one is offered only while a pick uses it; what no item stands for is nameable', () => {
    const own = [
      { id: 'u_aaaa1111', label: { en: 'Habit breaker', ar: 'Habit breaker' }, mark: { badge: 'HB' }, row: 'appliance' },
      { id: 'u_bbbb2222', label: { en: 'Old one', ar: 'Old one' }, retired: true as const },
    ];
    const c = buildMouthCatalog({ specialty: 'ortho', plan: plan('ortho'), own, extra: [{ row: 'Anchorage', value: 'Typed by hand' }] });
    expect([...c.ownIds]).toEqual(['u_aaaa1111']);
    expect(c.pickOf('u_aaaa1111')).toEqual({ row: 'Appliance', value: 'Habit breaker' });
    expect(c.idOf({ row: 'Appliance', value: 'Habit breaker' })).toBe('u_aaaa1111');
    const orphan = c.idOf({ row: 'Anchorage', value: 'Typed by hand' });
    expect(orphan).toMatch(/^mz/);
    expect(c.labels[orphan]).toMatchObject({ en: 'Typed by hand' });
    const held = buildMouthCatalog({ specialty: 'ortho', plan: plan('ortho'), own, extra: [{ row: 'Retention', value: 'Old one' }] });
    expect(held.ownIds.has('u_bbbb2222')).toBe(true);
    expect(c.rows).toEqual(plan('ortho').map((r) => r.label));
  });
});
