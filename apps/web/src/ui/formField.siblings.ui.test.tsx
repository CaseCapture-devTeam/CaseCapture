/**
 * Round 24, phase 2b (R5): the forms that used to draw their own label / box / hint / message now use the shared anatomy
 * (`FormFields` + `FieldBlock`, the value box, the option group). One alignment check each: the field is a block of label, control and ONE note line,
 * inside a container whose columns follow its own width; the old hooks (ids, labels, aria links) are still there.
 */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, type SettingsResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { PerioChart } from '@/features/specialties/widgets/PerioChart';
import { ReviewRow } from '@/features/specialties/widgets/cephRead/ReviewRow';
import { ClinicalNumInput } from '@/features/templates/ClinicalNumInput';
import { TextField } from '@/features/admin/content/ui';
import { MoneyInput } from '@/features/admin/ui/MoneyInput';
import { PatientStep } from '@/features/cases/editor/PatientStep';
import { $, $$, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));
const put = vi.fn();
vi.mock('@/features/admin/api', () => ({ adminApi: { settings: { put: (...args: unknown[]) => put(...args) } } }));

import { EngagementGroup } from '@/features/admin/pages/settings/groups';

/** The shape every converted field must have. */
function expectBlock(block: Element, o: { label?: string; control?: string; alone?: boolean } = {}) {
  expect(block.hasAttribute('data-field-block')).toBe(true);
  expect(block.querySelector('.cc-f-label')).not.toBeNull();
  expect(block.querySelector('.cc-f-control')).not.toBeNull();
  expect($$('[data-slot="note"]', block)).toHaveLength(1);
  if (o.label) expect(block.querySelector('.cc-f-label')!.textContent).toContain(o.label);
  if (o.control) expect(block.querySelector(o.control)).not.toBeNull();
  // the grid it sits in follows the width of its own container, not the screen (a field shown on its own has no grid)
  if (o.alone) return;
  expect(block.closest('[data-fields]')).not.toBeNull();
  expect(block.closest('[data-fields]')!.parentElement!.className).toContain('cc-form');
}

beforeAll(() => {
  setupDom();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  unmount();
  document.documentElement.dir = 'ltr';
});

describe('the Patient step', () => {
  let root: Root | null = null;
  let host: HTMLElement | null = null;
  afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    host?.remove();
    root = host = null;
    useEditor.setState({ c: null, photos: [], past: [], future: [] });
  });
  it('draws every field of the patient card as a block on the shared grid, with its ids and its hints', async () => {
    const c = { ...blankCase(getSpecialty('endo')), id: 'c1' };
    useEditor.setState({ c, photos: [], loading: false, missing: false, save: 'idle', past: [], future: [], flush: async () => undefined });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<MemoryRouter>{<PatientStep />}</MemoryRouter>));
    await act(async () => void (await new Promise((r) => setTimeout(r, 60))));
    const blocks = $$('[data-field-block]', host);
    expect(blocks.length).toBeGreaterThanOrEqual(7);
    for (const b of blocks) expectBlock(b);
    // the ids and the label links of the older form are intact
    for (const id of ['p-name', 'p-file', 'p-phone', 'p-age', 'p-dob', 'p-doctor']) {
      const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
      expect(input, id).toBeTruthy();
      expect(host.querySelector(`label[for="${id}"]`), id).toBeTruthy();
    }
    // the name takes the whole line (with the picture beside the box), the others share the columns
    expect(host.querySelector('#p-name')!.closest('[data-field-block]')!.className).toContain('cc-wide');
    expect(host.querySelector('#p-phone')!.closest('[data-field-block]')!.querySelector('[data-slot="note"]')!.textContent).not.toBe('');
  });
});

describe('the gum chart: grade and extent', () => {
  it('has its two whole numbers as blocks with the unit inside the box, and its choices as the shared option group', async () => {
    await openUserDb('siblings-test');
    await kvSet('pref.toothNumbering', 'FDI');
    const c = blankCase(getSpecialty('perio'));
    c.patient = { ...c.patient, age: '60', gender: 'male' };
    useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
    function Harness() {
      const [v, setV] = useState<unknown>(undefined);
      return <PerioChart value={v} onChange={setV} specialty="perio" />;
    }
    mount(<Harness />);
    const panel = $('[data-assessment]')!;
    const blocks = $$('[data-field-block]', panel);
    expect(blocks).toHaveLength(2);
    for (const b of blocks) expectBlock(b, { control: '.cc-valuebox input' });
    expect($('[data-unit]', blocks[0]!)!.textContent).toBe('%');
    expect($('input', blocks[0]!)!.className).toContain('text-end');
    for (const name of ['grade', 'extent']) expect($(`[data-proposal="${name}"] [role="radiogroup"]`, panel)!.className).toMatch(/cc-opts|cc-seg/);
    await deleteUserDb('siblings-test');
  });
});

describe('the cephalometric read dialog row', () => {
  it('has the value in the shared box with the unit as a quiet suffix, and keeps its hooks', () => {
    mount(
      <ul>
        <ReviewRow fieldKey="sna" reading={undefined} text="82" ticked={false} now={undefined} docs={[]} strips={{} as never} lang="en" canMove={false} onText={() => {}} onToggle={() => {}} onChip={() => {}} onMove={() => {}} />
      </ul>,
    );
    const row = $('[data-reading="sna"]')!;
    const box = $('.cc-valuebox', row)!;
    expect($('#ceph-val-sna', box)).not.toBeNull();
    expect($('[data-unit]', box)!.textContent).toBe('°');
    expect($('#ceph-val-sna', box)!.className).toContain('text-end');
    expect($('#ceph-val-sna')!.getAttribute('aria-label')).toContain('SNA');
  });
});

describe('the template norms editor', () => {
  it('draws a norm as a block with its hint (linked by aria-describedby) and replaces the hint by the message when there is one', () => {
    mount(
      <ClinicalNumInput label="Mean" ariaLabel="SNA: Mean" value={82} unit="°" hint="Standard: 82" error="Must be below the spread" onCommit={() => {}} />,
    );
    const block = $('[data-field-block]')!;
    expectBlock(block, { label: 'Mean', control: 'input', alone: true });
    const input = $('input', block)!;
    expect(input.getAttribute('aria-label')).toBe('SNA: Mean');
    expect($('[role="alert"]', block)!.textContent).toBe('Must be below the spread');
    unmount();
    mount(<ClinicalNumInput label="Mean" value={82} hint="Standard: 82" onCommit={() => {}} />);
    const hint = $('[data-slot="note"] p')!;
    expect(hint.textContent).toBe('Standard: 82');
    expect($('input')!.getAttribute('aria-describedby')).toBe(hint.id);
  });
});

describe('the tooth options editor and the console content forms', () => {
  it('a text field has its counter at the end of the name line and its problem in the note line (linked by aria-describedby)', () => {
    mount(<TextField id="t1" label="Name" value="abc" onChange={() => {}} path="a.b" issues={{ 'a.b': 'too_long' }} maxLen={30} dir="ltr" hint="A hint" />);
    const block = $('[data-field-block]')!;
    expectBlock(block, { label: 'Name', control: 'input', alone: true });
    expect($('.cc-f-label', block)!.textContent).toContain('3/30');
    const alert = $('[role="alert"]', block)!;
    expect(alert.id).toBe('t1-issue');
    expect($('input', block)!.getAttribute('aria-describedby')).toBe('t1-issue');
    expect(block.textContent).not.toContain('A hint');
  });
});

describe('the Owner Console settings', () => {
  it('draws the money box and the grids of fields on the shared anatomy', () => {
    mount(<MoneyInput id="m1" label="Price per case" hint="In pounds" value={25000} onChange={() => {}} />);
    const block = $('[data-field-block]')!;
    expect($('label', block)!.getAttribute('for')).toBe('m1');
    expect($('[data-slot="note"]', block)!.textContent).toBe('In pounds');
    unmount();
    mount(<MoneyInput id="m1" label="Price per case" value={25000} error="Too high" onChange={() => {}} />);
    expect($('[role="alert"]')!.textContent).toBe('Too high');
  });
  it('the gifts form: the referral, streak and weekly numbers are blocks of container-driven grids, not screen breakpoints', async () => {
    const settings = { engagement: DEFAULT_ENGAGEMENT_SETTINGS, trial: { cases: 1, features: {} }, rules: { countRule: 'export', offlineGraceDays: 14 } } as unknown as SettingsResponse;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    function Page() {
      const [s, setS] = useState(settings);
      return <EngagementGroup settings={s} onSaved={setS} canEdit />;
    }
    await act(async () => root.render(<Page />));
    for (const id of ['ref-inviter', 'ref-invitee', 'ref-cap', 'streak-weeks', 'streak-gift', 'weekly-cases', 'weekly-gift']) {
      const input = host.querySelector(`#${id}`)!;
      expect(input, id).toBeTruthy();
      expectBlock(input.closest('[data-field-block]')!, { control: 'input' });
    }
    // the referral cap line takes the whole row; the grids carry no screen-width column classes any more
    expect(host.querySelector('#ref-cap')!.closest('[data-field-block]')!.className).toContain('cc-wide');
    expect(host.querySelector('[data-fields]')!.className).not.toMatch(/sm:grid-cols|lg:grid-cols/);
    act(() => root.unmount());
    host.remove();
  });
});
