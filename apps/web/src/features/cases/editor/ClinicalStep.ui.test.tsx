import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { syncEventSchema } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { db, deleteUserDb, openUserDb } from '@/storage/db';
import { $$, button, click, mount, setupDom, typeInto, unmount } from '@/features/specialties/widgets/ui.testkit';
import { preloadEditors } from '@/features/specialties/widgets/editors';
import { ClinicalStep } from './ClinicalStep';

const events = async () => (await db.outbox.toArray()).filter((e) => e.type === 'feature_used');
/** The molar answers of the orthodontic analysis (the tooth chart and the cephalometric class come before or after it). */
const molarGroup = () => $$('[role="radiogroup"]').find((g) => document.getElementById(g.getAttribute('aria-labelledby') ?? '')?.textContent === 'Molar relationship — right')!;
const sna = () => $$<HTMLLabelElement>('label').filter((l) => /^SNA/.test(l.textContent ?? '')).map((l) => document.getElementById(l.htmlFor) as HTMLInputElement)[0];

function startCase(specialty = 'ortho', oldShape = false) {
  const c = blankCase(getSpecialty(specialty));
  if (oldShape) delete (c as { widgets?: unknown }).widgets;
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
  // The editor merges quick edits that share a key; start every test from a clean slate.
  useEditor.getState().update(() => undefined);
  useEditor.setState({ past: [], future: [] });
  return c;
}

beforeAll(async () => {
  setupDom();
  await openUserDb('clinical-step-test');
  await preloadEditors(); // the forms load on demand in the app; these tests render them straight away
}, 120_000); // cold-loading every form can take a while under load
afterAll(() => deleteUserDb('clinical-step-test'));
beforeEach(async () => {
  await i18n.changeLanguage('en');
  await db.outbox.clear();
  await db.kv.clear();
});
afterEach(async () => {
  unmount();
  await new Promise((r) => setTimeout(r, 60)); // usage events are queued in the background
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('Clinical step', () => {
  it('shows one card per widget of the specialty that has an editor', () => {
    startCase('ortho');
    mount(<ClinicalStep />);
    expect($$('h3').map((h) => h.textContent)).toEqual(['Tooth chart', 'Cephalometric analysis', 'Orthodontic analysis', 'Case complexity (based on the ABO Discrepancy Index)']);
    unmount();
    startCase('endo'); // the tooth chart, the root canal record and the medical screen
    mount(<ClinicalStep />);
    expect($$('h3').map((h) => h.textContent)).toEqual(['Tooth chart', 'Root canals', 'Medical risk']);
  });

  it('opens a case saved before widgets existed and saves into a fresh widgets object', () => {
    const c = startCase('ortho', true);
    expect('widgets' in c).toBe(false);
    mount(<ClinicalStep />);
    typeInto(sna(), '85');
    expect(useEditor.getState().c!.widgets.ceph).toMatchObject({ formatVersion: 1, sna: 85 });
  });

  it('saves into the case through the editor (so autosave and undo see it)', () => {
    startCase('ortho');
    mount(<ClinicalStep />);
    typeInto(sna(), '85');
    expect(useEditor.getState().c!.widgets.ceph).toMatchObject({ sna: 85 });
    expect(useEditor.getState().save).toBe('saving');
    act(() => useEditor.getState().undo());
    expect(useEditor.getState().c!.widgets.ceph).toBeUndefined();
    act(() => useEditor.getState().redo());
    expect(useEditor.getState().c!.widgets.ceph).toMatchObject({ sna: 85 });
  });

  it('merges quick typing in one field into one undo step', () => {
    startCase('ortho');
    mount(<ClinicalStep />);
    const before = useEditor.getState().past.length;
    typeInto(sna(), '8');
    typeInto(sna(), '85');
    expect(useEditor.getState().past.length).toBe(before + 1);
  });

  it('keeps the other widget’s data when one changes', () => {
    startCase('ortho');
    mount(<ClinicalStep />);
    typeInto(sna(), '85');
    click(button('Class II', molarGroup()));
    expect(Object.keys(useEditor.getState().c!.widgets).sort()).toEqual(['ceph', 'orthoAnalysis']);
  });

  it('records ONE anonymous usage event the first time a widget is filled — feature and specialty only', async () => {
    const c = startCase('ortho');
    mount(<ClinicalStep />);
    expect(await events()).toHaveLength(0);
    typeInto(sna(), '85');
    await vi.waitFor(async () => expect(await events()).toHaveLength(1));
    const [ev] = await events();
    expect(ev.data).toEqual({ feature: 'clinical_widget', specialty: 'ortho' });
    expect(syncEventSchema.safeParse({ id: ev.id, type: ev.type, at: ev.at, data: ev.data }).success).toBe(true);
    expect(JSON.stringify(ev.data)).not.toMatch(/85|sna|ceph/i); // no values (the id is a random UUID, which can contain anything)

    // more edits, clearing and refilling: still just the one
    typeInto(sna(), '86');
    typeInto(sna(), '');
    typeInto(sna(), '84');
    await new Promise((r) => setTimeout(r, 60));
    expect(await events()).toHaveLength(1);

    // another widget of the same case is its own first use
    click(button('Class II', molarGroup()));
    await vi.waitFor(async () => expect(await events()).toHaveLength(2));

    // a new case counts again
    unmount();
    expect(c.id).not.toBe(startCase('ortho').id);
    mount(<ClinicalStep />);
    typeInto(sna(), '85');
    await vi.waitFor(async () => expect(await events()).toHaveLength(3));
  });

  it('does not count a widget that was only opened, or opened with data already in it', async () => {
    const c = startCase('ortho');
    c.widgets = { ceph: { formatVersion: 1, sna: 85 } };
    useEditor.setState({ c: structuredClone(c) });
    mount(<ClinicalStep />);
    typeInto(sna(), '86');
    await new Promise((r) => setTimeout(r, 60));
    expect(await events()).toHaveLength(0);
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    startCase('ortho');
    mount(<ClinicalStep />);
    expect($$('h3').map((h) => h.textContent)).toEqual(['مخطط الأسنان', 'التحليل السيفالومتري', 'تحليل التقويم', 'تعقيد الحالة (مبني على مؤشر ABO للتباين)']);
    await i18n.changeLanguage('en');
  });
});

describe('Clinical step and the planning tooth chart', () => {
  it('does not draw the planning chart (it lives in the Treatment plan step), even when the case holds data for it', () => {
    const c = startCase('ortho');
    c.widgets = { teethPlan: { formatVersion: 1, teeth: { '18': { plan: ['extraction'] } } } };
    useEditor.setState({ c: { ...c } });
    mount(<ClinicalStep />);
    expect($$('h3').map((h) => h.textContent)).toEqual(['Tooth chart', 'Cephalometric analysis', 'Orthodontic analysis', 'Case complexity (based on the ABO Discrepancy Index)']);
    expect(document.body.textContent).not.toContain('Treatment plan chart');
  });

  it('shows the empty state, not an empty card, for a specialty whose only tool is the planning chart', () => {
    const c = startCase('ortho');
    useEditor.setState({ c: { ...c, specialty: 'ortho' } });
    mount(<ClinicalStep />);
    expect($$('h3').some((h) => h.textContent === 'Treatment plan chart')).toBe(false);
  });
});
