import { describe, expect, it } from 'vitest';
import { TOOTH_OPTION_ID_RE, cleanMark, walkOrder } from '@casecapture/shared';
import { getSpecialty } from '@/app/stores';
import { STARTER_TREATMENTS } from '@/features/cases/cycle/problemTreatments';
import { MOUTH_FIRST, buildMouthCatalog } from './mouthItems';
import { ORTHO_GROUPS, orthoItem } from './orthoMouthCatalog';

const plan = (id: string) => getSpecialty(id).plan;
const ortho = () => buildMouthCatalog({ specialty: 'ortho', plan: plan('ortho'), own: [], extra: [] });
const PLAN_ROWS = ['Appliance', 'Extractions', 'Anchorage', 'Special procedure', 'Additional dental TTT', 'Retention'];

describe('the orthodontic whole-mouth catalogue', () => {
  it('has the 13 groups of the owner, in order, and every item has an English and an Arabic name, a real mark and a plan row of the Orthodontics plan', () => {
    const groups = ORTHO_GROUPS.filter((g) => !g.alignerOnly);
    expect(groups.map((g) => g.en)).toEqual([
      'Appliance system', 'Extraction pattern', 'Space gaining', 'Anchorage', 'Expansion (transverse)', 'Growth modification', 'Vertical control',
      'Elastics & mechanics', 'Habits & function', 'Impacted / missing teeth', 'Surgery & team', 'Finishing & detailing', 'Retention',
    ]);
    const seen = new Set<string>();
    const targets = new Set<string>();
    for (const g of ORTHO_GROUPS) {
      expect(g.en.trim() && g.ar.trim(), g.id).toBeTruthy();
      expect(PLAN_ROWS).toContain(g.row);
      expect(g.items.length, g.id).toBeLessThanOrEqual(16);
      for (const i of g.items) {
        expect(seen.has(i.id), `duplicate id ${i.id}`).toBe(false);
        seen.add(i.id);
        expect(i.en.trim() && /[؀-ۿ]/.test(i.ar), i.id).toBeTruthy();
        const t = orthoItem(i.id)!;
        expect(PLAN_ROWS, i.id).toContain(t.row);
        expect(targets.has(`${t.row}|${t.value}`), `same plan line twice: ${t.row}|${t.value}`).toBe(false);
        targets.add(`${t.row}|${t.value}`);
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(110);
  });

  it('the picker tree has every group as a root with its items as kinds: valid ids, marks that draw, the group order of the owner', () => {
    const c = ortho();
    expect(c.groups.ortho).toEqual(MOUTH_FIRST.ortho);
    expect(c.groups.ortho).toHaveLength(13);
    for (const id of walkOrder(c.nodes)) {
      expect(TOOTH_OPTION_ID_RE.test(id), id).toBe(true);
      const n = c.nodes.flatMap((r) => [r, ...(r.children ?? [])]).find((x) => x.id === id)!;
      expect(n.label.en.trim() && n.label.ar.trim(), id).toBeTruthy();
      expect(cleanMark(n.mark, 'plan'), id).toBeDefined();
    }
    expect(c.nodes.find((n) => n.id === 'mAppliance')!.children!.map((k) => k.label.en).slice(0, 3)).toEqual(['Conventional brackets (MBT)', 'Roth', 'Self-ligating']);
  });

  it('every item keeps its plan-row target; the old presets keep their spelling and none of them is lost', () => {
    const c = ortho();
    expect(c.pickOf('mExtraction.fours')).toEqual({ row: 'Extractions', value: 'UR4 / UL4 / LR4 / LL4' });
    expect(c.pickOf('mAppliance.mbt')).toEqual({ row: 'Appliance', value: 'MBT' });
    expect(c.pickOf('mSurgery.orthognathic')).toEqual({ row: 'Additional dental TTT', value: 'Orthognathic referral' });
    expect(c.pickOf('mRetention.hawley')).toEqual({ row: 'Retention', value: 'Hawley retainer' });
    const have = new Set(ORTHO_GROUPS.flatMap((g) => g.items.map((i) => orthoItem(i.id)!)).map((t) => `${t.row}|${t.value}`));
    const aside = ['None', 'Upper Hawley + lower bonded', 'Crown / veneer', 'Whitening', 'Miniscrew', 'Surgical exposure', 'TPA'];
    for (const r of plan('ortho')) for (const p of r.presets) if (!aside.includes(p)) expect(have.has(`${r.label}|${p}`), `${r.label}|${p}`).toBe(true);
  });

  it('every starter rule names catalogue items that exist', () => {
    for (const list of Object.values(STARTER_TREATMENTS)) for (const r of list) for (const id of [...r.growing, ...r.adult]) expect(orthoItem(id), id).toBeDefined();
  });

  it('the aligner specialty shares them, its own group and Clear aligners / IPR first, and keeps its own plan rows as roots of their own', () => {
    const c = buildMouthCatalog({ specialty: 'aligner', plan: plan('aligner'), own: [], extra: [] });
    expect(c.groups.ortho!.slice(0, 3)).toEqual(['mAligner', 'mAppliance', 'mSpace']);
    expect(c.nodes.find((n) => n.id === 'mAligner')!.children!.map((k) => k.label.en)).toEqual(['Attachments', 'Refinement aligners', 'Precision cuts / elastics']);
    expect(c.nodes.find((n) => n.id === 'mAppliance')!.children![0]!.label.en).toBe('Clear aligners');
    expect(c.nodes.find((n) => n.id === 'mSpace')!.children![0]!.label.en).toBe('Interproximal reduction (IPR)');
    expect(c.nodes.some((n) => n.label.en === 'System' && n.children?.some((k) => k.label.en === 'Invisalign'))).toBe(true);
    expect(c.pickOf(c.idOf({ row: 'System', value: 'Invisalign' }))).toEqual({ row: 'System', value: 'Invisalign' });
    // the plain Orthodontics specialty has no aligner-only group
    expect(ortho().nodes.some((n) => n.id === 'mAligner')).toBe(false);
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
