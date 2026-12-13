/**
 * The tree the charts and the exports use: the built-in tree, the owner's published tree on top, and the dentist's own options on top of
 * that. An own option is offered by the picker, draws its mark, prints its path in the tables of the PPTX / PDF / web page, and a case that
 * is opened where the option does not exist any more still shows and exports its label and mark from the chart's own snapshot.
 */
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { defaultContentDoc, flattenTree, type ContentDoc } from '@casecapture/shared';
import i18n from '@/i18n';
import { buildLivePreviewContext } from '@/features/export/context';
import { fakeThumbs, fixtureCase } from '@/features/export/preview/fixtures';
import { buildCaseHTML } from '@/features/export/html/buildCaseHtml';
import { caseHtmlData } from '@/features/export/html';
import { useContent } from '@/features/content/store';
import { widgetCharts } from '../images';
import { widgetPages } from '../slides';
import { $, $$, browseTo, click, mount, searchBox, setupDom, typeInto, unmount } from '../ui.testkit';
import { addOwn, changeOwn, emptyMyToothOptions, retireOwn, setFirst, setHidden, type MyToothOptions } from '../toothOptionsConfig';
import { BUILTIN_TREE } from './builtinTree';
import { APP_BASE_TREE } from './appTree';
import { OptionPicker } from './OptionPicker';
import { applyPlanItem, planItemsFor, type ToothPlanData } from './planModel';
import { applyStatus, type ToothChartData } from './model';
import { toothPrims, SCREEN_PALETTE } from './art';
import { effectiveToothTree, effectiveTreeOf, treeFor, useToothTree } from './options.store';
import { useToothOptions } from './mine.store';

const T0 = 1_790_000_000_000;
const l = (x: string, ar = x) => ({ en: x, ar });

/** Splint (own root with a badge), a gold crown (own sub-option of a built-in root), an own finding, and the plan option "whitening" hidden. */
function mineWith(): MyToothOptions {
  let m = emptyMyToothOptions();
  const named = (side: 'findings' | 'plan', id: string, label: { en: string; ar: string }, mark?: Parameters<typeof changeOwn>[3]['mark']) => {
    m = changeOwn(addOwn(m, side, id, T0), side, id, { label, ...(mark ? { mark } : {}) }, T0 + 1);
  };
  named('plan', 'u_splint01', l('Splint', 'جبيرة'), { badge: 'SP', color: 'violet' });
  named('plan', 'crown.u_gold0001', l('Gold crown', 'تاج ذهبي'));
  named('findings', 'u_erosion1', l('Erosion', 'تآكل'), { badge: 'ER' });
  m = setHidden(m, 'plan', 'whitening', true, T0 + 2);
  return m;
}
const setMine = (m: MyToothOptions) => useToothOptions.setState({ ready: true, mine: m });
const setDoc = (doc: ContentDoc | null) => useContent.setState({ doc, ready: true });

beforeAll(() => setupDom());
beforeEach(async () => {
  await i18n.changeLanguage('en');
  setDoc(null);
  setMine(emptyMyToothOptions());
});
afterEach(() => {
  unmount();
  setDoc(null);
  useToothOptions.getState().clear();
});

describe('the effective tree', () => {
  it('is the built-in tree itself when there is nothing published and nothing of the dentist’s', () => {
    expect(effectiveToothTree('endo')).toBe(APP_BASE_TREE);
    expect(treeFor()).toBe(APP_BASE_TREE);
  });

  it('puts the dentist’s own options on top: a new root, a new sub-option, a hidden option shown as retired, their first-shown list', () => {
    setMine(setFirst(mineWith(), 'endo', 'plan', ['u_splint01', 'crown'], T0 + 3));
    const tree = effectiveToothTree('endo');
    expect(tree.plan.at(-1)).toMatchObject({ id: 'u_splint01', label: l('Splint', 'جبيرة'), mark: { badge: 'SP', color: 'violet' } });
    expect(tree.plan.find((n) => n.id === 'crown')!.children!.some((c) => c.id === 'crown.u_gold0001')).toBe(true);
    expect(tree.plan.find((n) => n.id === 'whitening')!.retired).toBe(true);
    expect(tree.findings.some((n) => n.id === 'u_erosion1')).toBe(true);
    expect(tree.firstBySpecialty.endo!.plan).toEqual(['u_splint01', 'crown']);
    expect(treeFor({ specialty: 'endo' })).toBe(tree); // exports read the very same tree
  });

  it('takes the first-shown list from the dentist, else from the owner, else from the built-in tree', () => {
    const doc = { ...defaultContentDoc(), version: 3, toothOptions: { ...structuredClone(BUILTIN_TREE), firstBySpecialty: { ...BUILTIN_TREE.firstBySpecialty, perio: { ...BUILTIN_TREE.firstBySpecialty.perio, plan: ['observe', 'scaling'] }, ortho: { ...BUILTIN_TREE.firstBySpecialty.ortho, plan: ['observe'] } } } } as ContentDoc;
    setDoc(doc);
    setMine(setFirst(emptyMyToothOptions(), 'ortho', 'plan', ['whitening'], T0));
    const tree = effectiveToothTree();
    expect(tree.firstBySpecialty.ortho!.plan).toEqual(['whitening']); // the dentist's
    expect(tree.firstBySpecialty.perio!.plan).toEqual(['observe', 'scaling']); // the owner's
    expect(tree.firstBySpecialty.endo).toEqual(BUILTIN_TREE.firstBySpecialty.endo); // built in
  });

  it('keeps the dentist’s own options when the owner publishes, and the published options too', () => {
    const published = structuredClone(BUILTIN_TREE);
    published.plan = published.plan.map((n) => (n.id === 'veneer' ? { ...n, children: [...(n.children ?? []), { id: 'veneer.u_owner001', label: l('Owner veneer') }] } : n));
    setDoc({ ...defaultContentDoc(), version: 2, toothOptions: published } as ContentDoc);
    setMine(mineWith());
    const ids = flattenTree(effectiveToothTree().plan).map((f) => f.id);
    expect(ids).toContain('veneer.u_owner001');
    expect(ids).toContain('u_splint01');
  });

  it('is one object per (document, dentist copy), and a new one when the dentist changes something', () => {
    setMine(mineWith());
    const a = effectiveToothTree();
    expect(effectiveToothTree()).toBe(a);
    const m2 = retireOwn(useToothOptions.getState().mine, 'plan', 'u_splint01', true, T0 + 50);
    setMine(m2);
    const b = effectiveToothTree();
    expect(b).not.toBe(a);
    expect(b.plan.find((n) => n.id === 'u_splint01')!.retired).toBe(true);
    expect(effectiveTreeOf(null, null)).toBe(APP_BASE_TREE);
  });

  it('redraws a component that uses it when the dentist’s options change', () => {
    function Probe() {
      const tree = useToothTree('endo');
      return <output>{tree.plan.some((n) => n.id === 'u_splint01') ? 'has' : 'none'}</output>;
    }
    mount(<Probe />);
    expect($('output')!.textContent).toBe('none');
    useToothOptions.setState({ mine: mineWith() });
    // the store update happens outside act: flush it
    return Promise.resolve().then(() => expect($('output')!.textContent).toBe('has'));
  });
});

describe('an own option in the picker and on the tooth', () => {
  function Harness({ lang = 'en' as 'en' | 'ar' }) {
    const tree = effectiveToothTree('endo');
    const [plan, setPlan] = useState<ToothPlanData>({ formatVersion: 1, teeth: {} as ToothPlanData['teeth'] });
    const { main } = planItemsFor('endo', tree);
    return (
      <div data-held={(plan.teeth['16']?.plan ?? []).join(',')} data-labels={JSON.stringify(plan.labels ?? {})}>
        <OptionPicker
          nodes={tree.plan}
          labels={plan.labels}
          lang={lang}
          side="plan"
          specialty="endo"
          main={main}
          held={plan.teeth['16']?.plan ?? []}
          onToggle={(id) => setPlan((p) => applyPlanItem(p, ['16'], id, !p.teeth['16']?.plan.includes(id), tree))}
          swatch={(id) => <i data-swatch={id} />}
        />
      </div>
    );
  }

  it('the picker offers an own root (found by search, listed in Other), an own sub-option, and does not offer a hidden option; ticking one snapshots its name and mark', () => {
    setMine(mineWith());
    mount(<Harness />);
    typeInto(searchBox(), 'splint');
    expect($('[data-result][data-option="u_splint01"]')).toBeTruthy();
    typeInto(searchBox(), 'whitening');
    expect($('[data-result][data-option="whitening"]')).toBeNull(); // hidden by the dentist
    expect($('[data-group-tile]')).toBeNull();
    typeInto(searchBox(), '');
    browseTo(document, 'plan', 'u_splint01');
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['other', 'observe', 'u_splint01']);
    click($('[data-option="u_splint01"]'));
    expect($('[data-held]')!.getAttribute('data-held')).toBe('u_splint01');
    expect(JSON.parse($('[data-labels]')!.getAttribute('data-labels')!)).toEqual({ u_splint01: { en: 'Splint', ar: 'جبيرة', mark: { badge: 'SP', color: 'violet' } } });
    // the own sub-option of a built-in root sits one level down
    click($('[data-level-first]'));
    click($('[data-level-first]'));
    browseTo(document, 'plan', 'crown');
    click($('[data-option="crown"]'));
    expect($$('[data-option]').map((b) => b.dataset.option)).toContain('crown.u_gold0001');
    // and the hidden one is not in its group either
    click($('[data-level-first]'));
    click($('[data-level-first]'));
    click($('[data-group-tile="resto"]'));
    expect($$('[data-option]').map((b) => b.dataset.option)).not.toContain('whitening');
  });

  it('a hidden option is still listed when the tooth holds it', () => {
    setMine(mineWith());
    const tree = effectiveToothTree();
    const held = applyPlanItem({ formatVersion: 1, teeth: {} as ToothPlanData['teeth'] }, ['16'], 'whitening', true, tree);
    expect(held.teeth['16']!.plan).toEqual(['whitening']);
    function Held() {
      return <OptionPicker nodes={tree.plan} lang="en" side="plan" specialty="endo" main={['whitening', 'crown']} held={['whitening']} onToggle={() => undefined} swatch={() => null} />;
    }
    mount(<Held />);
    expect($('[data-option="whitening"]')).toBeTruthy();
  });

  it('draws its mark on the tooth (a badge) and a sub-option without a mark draws like its root', () => {
    setMine(mineWith());
    const tree = effectiveToothTree();
    const prims = toothPrims('16', ['u_erosion1'], SCREEN_PALETTE, { tree });
    expect(prims.some((p) => p.t === 'badge' && p.text === 'ER')).toBe(true);
    const root = toothPrims('16', ['crown'], SCREEN_PALETTE, { tree });
    expect(toothPrims('16', ['crown.u_gold0001'], SCREEN_PALETTE, { tree })).toEqual(root);
  });
});

describe('an own option in the exports', () => {
  function ctxOf(specialty: string, widgets: Record<string, unknown>, lang: 'en' | 'ar' = 'en') {
    const f = fixtureCase(specialty, { lang });
    f.c.widgets = { ...f.c.widgets, ...widgets };
    return buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
  }
  /** A chart the way the app stores it after the dentist ticked their own options. */
  function chartWithOwn(): { findings: ToothChartData; plan: ToothPlanData } {
    const tree = effectiveToothTree();
    let findings: ToothChartData = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: {} };
    findings = applyStatus(findings, ['16'], 'u_erosion1', true, tree);
    let plan: ToothPlanData = { formatVersion: 1, teeth: {} as ToothPlanData['teeth'] };
    plan = applyPlanItem(plan, ['16'], 'crown.u_gold0001', true, tree);
    plan = applyPlanItem(plan, ['26'], 'u_splint01', true, tree);
    return { findings, plan };
  }

  it('prints its path in the tables (slides and PDF) and the web page, in English and Arabic', async () => {
    setMine(mineWith());
    const { findings, plan } = chartWithOwn();
    const ctx = ctxOf('endo', { teeth: findings, teethPlan: plan });
    expect(widgetPages(ctx, 'teeth')[0].table.rows).toContainEqual(['Erosion', '16']);
    const rows = widgetPages(ctx, 'teethPlan')[0].table.rows;
    expect(rows).toContainEqual(['Crown · Gold crown', '16']);
    expect(rows).toContainEqual(['Splint', '26']);
    const charts = widgetCharts(ctx.c, ctx.sp);
    expect(charts.teeth.svg).toContain('>ER</text>');
    expect(charts.teethPlan.svg).toContain('>SP</text>');
    expect(charts.teethPlan.svg).toContain('Crown · Gold crown');
    const html = buildCaseHTML(await caseHtmlData(ctx)) as string;
    expect(html).toContain('Crown · Gold crown');
    expect(html).toContain('Erosion');
    const ar = ctxOf('endo', { teeth: findings, teethPlan: plan }, 'ar');
    expect(widgetPages(ar, 'teethPlan')[0].table.rows.map((r) => r[0])).toEqual(expect.arrayContaining(['تاج · تاج ذهبي', 'جبيرة']));
  });

  it('still shows and exports the label and mark of an option the tree no longer has (another device, retired, settings gone), from the chart’s own snapshot', () => {
    setMine(mineWith());
    const { findings, plan } = chartWithOwn();
    expect(plan.labels!['u_splint01']).toMatchObject({ en: 'Splint', mark: { badge: 'SP' } });
    // opened where the dentist's options are not there
    setMine(emptyMyToothOptions());
    expect(flattenTree(effectiveToothTree().plan).some((f) => f.id === 'u_splint01')).toBe(false);
    const ctx = ctxOf('endo', { teeth: findings, teethPlan: plan });
    expect(widgetPages(ctx, 'teeth')[0].table.rows).toContainEqual(['Erosion', '16']);
    expect(widgetPages(ctx, 'teethPlan')[0].table.rows).toContainEqual(['Splint', '26']);
    const charts = widgetCharts(ctx.c, ctx.sp);
    expect(charts.teeth.svg).toContain('>ER</text>');
    expect(charts.teethPlan.svg).toContain('>SP</text>');
    expect(charts.teethPlan.svg).toContain('Splint');
  });

  it('an option the dentist retired, or a built-in one they hid, is still exported for a tooth that holds it', () => {
    setMine(mineWith());
    const { plan } = chartWithOwn();
    const held = applyPlanItem(plan, ['36'], 'whitening', true, effectiveToothTree());
    setMine(retireOwn(useToothOptions.getState().mine, 'plan', 'u_splint01', true, T0 + 80));
    const ctx = ctxOf('endo', { teethPlan: held });
    const rows = widgetPages(ctx, 'teethPlan')[0].table.rows;
    expect(rows).toContainEqual(['Whitening', '36']);
    expect(rows).toContainEqual(['Splint', '26']);
  });

  it('exports a case with nothing of the dentist’s exactly as before', () => {
    const old = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 16: { status: ['caries', 'crown'] } } };
    const before = widgetPages(ctxOf('endo', { teeth: old }), 'teeth')[0].table.rows;
    setMine(mineWith());
    expect(widgetPages(ctxOf('endo', { teeth: old }), 'teeth')[0].table.rows).toEqual(before);
  });
});
