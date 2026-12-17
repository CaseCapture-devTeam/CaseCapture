import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { dismissAllConfirms } from '@/ui/overlays';
import type { CaseRecord } from '@/domain/types';
import { usePagePrompt } from '@/features/patientPage/store';
import { blankCase } from '../repo';
import { deriveJourney } from '../journey';
import { JourneyStep } from './JourneyStep';

/** Track, "…" → "Care after this step…": the dentist says what care the patient page gives after the step, or leaves it to the app (Automatic). */
vi.setConfig({ testTimeout: 20000 });
vi.mock('@/features/specialist/api', () => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  userId = `journey-care-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  applyDir('en');
  Element.prototype.scrollIntoView = vi.fn();
  usePagePrompt.getState().disarm();
});
afterEach(async () => {
  dismissAllConfirms();
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
  await i18n.changeLanguage('en');
  applyDir('en');
});

const sp = getSpecialty('ortho');
function newCase(): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Non-extraction', hl: false }, { text: 'Extractions', hl: false }], '1': [], '2': [] };
  return c;
}
async function show() {
  useEditor.setState({ c: newCase(), photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <JourneyStep mode="track" />
      </MemoryRouter>,
    ),
  );
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const store = () => useEditor.getState().c!;
const rowNamed = (name: string) =>
  [...host!.querySelectorAll<HTMLLIElement>('li')].find((li) => li.querySelector('[data-chip-main] span.text-start')?.textContent === name)!;
const click = (el: Element) => act(() => void (el as HTMLElement).click());
const itemNamed = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === label);
const openMenu = (btn: Element) => act(async () => void btn.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true })));
const choice = (value: string) => document.querySelector<HTMLElement>(`[data-step-care] [data-care-choice="${value}"]`)!;
const careOf = (text: string) => deriveJourney(store(), sp).stages[0]!.steps.find((s) => s.text === text)?.care;

describe('Track: "…" → Care after this step…', () => {
  beforeEach(() => show());

  it('opens a small dialog that says what Automatic gives for this step, and whether it is read from the name', async () => {
    await openMenu(rowNamed('Non-extraction').querySelector('[data-chip-menu]')!);
    await click(itemNamed('Care after this step…')!);
    await settle();
    expect(document.querySelector('[data-step-care]')!.textContent).toContain('Automatic: no care');
    expect(choice('auto').getAttribute('aria-checked')).toBe('true');
    await click(document.querySelector('[data-care-done]')!);
    await settle(300);
    await openMenu(rowNamed('Extractions').querySelector('[data-chip-menu]')!);
    await click(itemNamed('Care after this step…')!);
    await settle();
    expect(document.querySelector('[data-step-care]')!.textContent).toContain('Automatic: Tooth removal');
  });

  it('choosing a care writes it to the step (ONE editor update, so one Undo), Automatic takes it away again', async () => {
    const depth = useEditor.getState().past.length;
    await openMenu(rowNamed('Non-extraction').querySelector('[data-chip-menu]')!);
    await click(itemNamed('Care after this step…')!);
    await settle();
    await click(choice('extraction'));
    expect(careOf('Non-extraction')).toBe('extraction');
    expect(choice('extraction').getAttribute('aria-checked')).toBe('true');
    expect(useEditor.getState().past.length).toBe(depth + 1);
    await click(choice('none'));
    expect(careOf('Non-extraction')).toBe('none');
    await click(choice('auto'));
    expect(careOf('Non-extraction')).toBeUndefined();
    expect(store().journey?.careKind).toBeUndefined();
  });

  it('the line is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await settle();
    await openMenu(rowNamed('Non-extraction')?.querySelector('[data-chip-menu]') ?? host!.querySelector('[data-chip-menu]')!);
    expect(itemNamed('العناية بعد هذه الخطوة…')).toBeTruthy();
  });
});
