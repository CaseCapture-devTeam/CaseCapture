import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor, useSpecialties } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost, dismissAllConfirms } from '@/ui/overlays';
import { createOwnTemplate, setTemplateHidden } from '@/features/templates/repo';
import { blankCase } from '../repo';
import { JourneyStep } from './JourneyStep';

vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), trackStatusChanged: vi.fn(), trackJourneyMark: vi.fn(), trackJourneyOwner: vi.fn(), trackJourneyStageAdd: vi.fn(), trackJourneyCompleted: vi.fn(), trackFeature: vi.fn(async () => undefined) }));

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
  userId = `journey-own-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useSpecialties.setState({ custom: [] });
  Element.prototype.scrollIntoView = vi.fn();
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
});

const tap = (b: Element | undefined) => act(async () => void (b as HTMLElement).click());
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
const dialogNames = () => [...(dialog()?.querySelectorAll('button') ?? [])].map((b) => b.textContent ?? '');

async function openAddStage() {
  const c = blankCase(getSpecialty('ortho'));
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <>
        <JourneyStep />
        <ConfirmHost />
      </>,
    ),
  );
  await tap([...host.querySelectorAll('button')].find((b) => b.textContent === 'Add stage'));
  await settle();
}

describe('"Add stage" in the treatment journey offers the dentist\'s own templates', () => {
  it('lists an own template next to the standard specialties and adds a stage named after it', async () => {
    const row = await createOwnTemplate({ name: 'Smile lab', icon: 'sparkles', startFrom: 'cosmetic' });
    await openAddStage();
    expect(dialogNames().some((x) => /Smile lab/.test(x))).toBe(true);
    expect(dialogNames().some((x) => /Implantology/.test(x))).toBe(true);
    await tap([...dialog()!.querySelectorAll('button')].find((b) => /Smile lab/.test(b.textContent ?? '')));
    await settle();
    const added = useEditor.getState().c!.journey!.added!;
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ specialty: row.id, title: 'Smile lab' });
  });

  it('does not offer one that is hidden', async () => {
    const row = await createOwnTemplate({ name: 'Smile lab', icon: 'sparkles', startFrom: 'cosmetic' });
    await setTemplateHidden(row.id, true);
    await openAddStage();
    expect(dialogNames().some((x) => /Smile lab/.test(x))).toBe(false);
  });
});
