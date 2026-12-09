/**
 * A "shown first" list that a published document (or a dentist's own options) still holds exactly as the app shipped it before the new
 * roots was never a choice: the current built-in list shows instead. Any list that differs in any way stays.
 */
import { describe, expect, it } from 'vitest';
import { withoutUntouchedFirst, type ContentDoc, type ToothOptionTree } from '@casecapture/shared';
import { standardToothTree } from '@/features/content/merge';
import { workingTree } from '@/features/admin/content/ToothOptionsTab';
import { LEGACY_FIRST_BY_SPECIALTY } from './builtinLegacy';
import { FIRST_FINDINGS_BY_SPECIALTY, FIRST_PLAN_BY_SPECIALTY } from './builtinRoots';
import { BUILTIN_TREE } from './builtinTree';
import { effectiveTreeOf } from './options.store';
import { findingsFor } from './model';
import { planItemsFor } from './planModel';
import { emptyMyToothOptions } from '../toothOptionsConfig';

const NEW_FINDINGS = ['pulp', 'periodontal', 'recession', 'wear', 'discoloured', 'enamelDefect', 'malposition', 'developmental', 'trauma', 'appliance', 'sensitive'];
const NEW_PLAN = ['rootResection', 'splint', 'occlusalAdjust', 'denture', 'exposure', 'lesionSurgery', 'replant', 'fluoride', 'recontour'];

/** What the Console saved before the new roots: the old roots, every old "shown first" list, and the owner's changes on top. */
function oldDoc(firstOver: ToothOptionTree['firstBySpecialty'] = {}): ContentDoc {
  const keep = (side: 'findings' | 'plan', gone: string[]) =>
    BUILTIN_TREE[side].filter((n) => !gone.includes(n.id)).map((n) => ({ ...n, children: n.children?.filter((c) => !/\.(arrested|lost|coronectomy)$/.test(c.id)) }));
  const toothOptions: ToothOptionTree = {
    v: 1,
    findings: keep('findings', NEW_FINDINGS) as ToothOptionTree['findings'],
    plan: keep('plan', NEW_PLAN) as ToothOptionTree['plan'],
    firstBySpecialty: { ...structuredClone(LEGACY_FIRST_BY_SPECIALTY), ...firstOver },
  };
  return { toothOptions } as unknown as ContentDoc;
}

describe('the previous built-in lists', () => {
  it('are kept exactly: the same specialties as before, and every id still exists', () => {
    expect(Object.keys(LEGACY_FIRST_BY_SPECIALTY).sort()).toEqual(Object.keys(FIRST_PLAN_BY_SPECIALTY).filter((s) => s !== 'tmd').sort());
    expect(LEGACY_FIRST_BY_SPECIALTY.endo).toEqual({ findings: ['missing', 'caries', 'restoration', 'rct', 'crown'], plan: ['rct', 'retreatment', 'postCore', 'crown', 'onlay', 'restoration', 'extraction'] });
    // every current list differs from its old one (otherwise there would be nothing to replace)
    for (const [sp, old] of Object.entries(LEGACY_FIRST_BY_SPECIALTY)) {
      if (sp !== 'surgery') expect(FIRST_PLAN_BY_SPECIALTY[sp].slice(0, old.plan.length), sp).toEqual(old.plan);
      expect(FIRST_PLAN_BY_SPECIALTY[sp], sp).not.toEqual(old.plan);
      expect(FIRST_FINDINGS_BY_SPECIALTY[sp], sp).not.toEqual(old.findings);
    }
  });
});

describe('an untouched published list gives way to the current built-in one', () => {
  it('app: findings and plan, e.g. endo and perio', () => {
    const tree = standardToothTree(oldDoc(), BUILTIN_TREE);
    expect(findingsFor('endo', tree).main).toEqual([...FIRST_FINDINGS_BY_SPECIALTY.endo]);
    expect(findingsFor('perio', tree).main).toEqual([...FIRST_FINDINGS_BY_SPECIALTY.perio]);
    expect(planItemsFor('endo', tree).main).toEqual([...FIRST_PLAN_BY_SPECIALTY.endo]);
    expect(planItemsFor('perio', tree).main).toEqual([...FIRST_PLAN_BY_SPECIALTY.perio]);
    expect(planItemsFor('surgery', tree).main).toEqual([...FIRST_PLAN_BY_SPECIALTY.surgery]);
  });

  it('a customised list wins (any difference: one id, the order, a missing id), per specialty and per side', () => {
    const doc = oldDoc({
      endo: { findings: ['caries', 'missing', 'restoration', 'rct', 'crown'], plan: LEGACY_FIRST_BY_SPECIALTY.endo.plan }, // endo findings reordered, plan untouched
      perio: { findings: LEGACY_FIRST_BY_SPECIALTY.perio.findings, plan: LEGACY_FIRST_BY_SPECIALTY.perio.plan.slice(0, 4) }, // perio plan shortened, findings untouched
    });
    const tree = standardToothTree(doc, BUILTIN_TREE);
    expect(findingsFor('endo', tree).main).toEqual(['caries', 'missing', 'restoration', 'rct', 'crown']);
    expect(planItemsFor('endo', tree).main).toEqual([...FIRST_PLAN_BY_SPECIALTY.endo]);
    expect(planItemsFor('perio', tree).main).toEqual(['scaling', 'perioSurgery', 'extraction', 'implant']);
    expect(findingsFor('perio', tree).main).toEqual([...FIRST_FINDINGS_BY_SPECIALTY.perio]);
  });

  it('a list for a specialty that never had a built-in list is always a custom one, and no list at all uses the current built-in one', () => {
    const doc = oldDoc({ tmd: { findings: ['restoration', 'missing', 'caries'] }, mine: { plan: ['crown'] } });
    const tree = standardToothTree(doc, BUILTIN_TREE);
    expect(findingsFor('tmd', tree).main).toEqual(['restoration', 'missing', 'caries']);
    expect(tree.firstBySpecialty.tmd.findings).toEqual(['restoration', 'missing', 'caries']);
    expect(tree.firstBySpecialty.mine).toEqual({ plan: ['crown'] });
    const noLists = standardToothTree({ toothOptions: { ...oldDoc().toothOptions!, firstBySpecialty: {} } } as unknown as ContentDoc, BUILTIN_TREE);
    expect(planItemsFor('endo', noLists).main).toEqual([...FIRST_PLAN_BY_SPECIALTY.endo]);
    expect(findingsFor('cosmetic', noLists).main).toEqual([...FIRST_FINDINGS_BY_SPECIALTY.cosmetic]);
  });

  it('the Console tab sees the same lists as the app', () => {
    for (const doc of [oldDoc(), oldDoc({ endo: { plan: ['crown', 'rct'] } })]) {
      const app = standardToothTree(doc, BUILTIN_TREE);
      const console_ = workingTree(doc);
      expect(console_.firstBySpecialty).toEqual(app.firstBySpecialty);
    }
  });

  it('a dentist’s own saved list is treated the same way', () => {
    const mine = { ...emptyMyToothOptions(), firstBySpecialty: { endo: { plan: LEGACY_FIRST_BY_SPECIALTY.endo.plan }, perio: { plan: ['crown'] } }, updatedAt: 1 };
    const tree = effectiveTreeOf(null, mine);
    expect(planItemsFor('endo', tree).main).toEqual([...FIRST_PLAN_BY_SPECIALTY.endo]);
    expect(planItemsFor('perio', tree).main).toEqual(['crown']);
  });
});

describe('withoutUntouchedFirst', () => {
  it('drops only identical lists, keeps everything else, and does not change its input', () => {
    const input = { endo: { plan: [...LEGACY_FIRST_BY_SPECIALTY.endo.plan], findings: ['x'] }, perio: { plan: [...LEGACY_FIRST_BY_SPECIALTY.perio.plan] }, '__proto__x': { plan: ['a'] } };
    const copy = structuredClone(input);
    expect(withoutUntouchedFirst(input, LEGACY_FIRST_BY_SPECIALTY)).toEqual({ endo: { findings: ['x'] }, '__proto__x': { plan: ['a'] } });
    expect(input).toEqual(copy);
    expect(withoutUntouchedFirst({ constructor: { plan: ['a'] } }, LEGACY_FIRST_BY_SPECIALTY)).toEqual({ constructor: { plan: ['a'] } });
  });
});
