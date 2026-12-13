import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { blankCase } from '../repo';
import { addStage, cycleMark, setAddedSteps, setNextVisit, setOwner } from '../journey';
import { CaseMenu } from './CaseMenu';

const events = vi.hoisted(() => ({ trackStatusChanged: vi.fn() }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), ...events }));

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
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;
});
beforeEach(async () => {
  userId = `case-menu-journey-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  events.trackStatusChanged.mockReset();
  const c = blankCase(getSpecialty('ortho'));
  c.steps = { '0': [{ text: 'Extractions', hl: false }] };
  let j = addStage(undefined, getSpecialty('implant'), { newId: () => 'a1' });
  j = setAddedSteps(j, 'x:a1', [{ text: 'Place implant', hl: false }]);
  j = cycleMark(cycleMark(j, 'x:a1', 'Place implant', 5), 'p:0', 'Extractions', 6);
  c.journey = setNextVisit(setOwner(j, 'p:0', 'Dr Sara'), '2026-12-01');
  // the photos of two diagnosis points: one a record wrote, one the dentist typed
  c.pointPhotos = { v: 1, points: { 'i:teeth|caries.deep': [{ id: 'ph1', t: '47' }], 'c:bruxism': [{ id: 'ph2' }] } };
  await db.cases.put(c);
  useEditor.setState({ c, photos: [], past: [], future: [], loading: false, missing: false, save: 'saved' });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><CaseMenu /></MemoryRouter>));
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  closeUserDb();
  await deleteUserDb(userId);
});

const store = () => useEditor.getState().c!;
const wait = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function openItem(label: string) {
  const trigger = host!.querySelector('button')!;
  await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === label)!;
  await act(async () => item.click());
  await wait();
}

describe('case menu: the journey and "Change specialty"', () => {
  it('drops the status and settings of the old phases, keeps the stages added from other specialties with theirs, and the next visit', async () => {
    await openItem('Change specialty');
    const endo = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => /Endodontics/.test(b.textContent ?? ''))!;
    await act(async () => endo.click());
    await wait(200);
    const c = store();
    expect(c.specialty).toBe('endo');
    expect(c.steps).toEqual({});
    expect(c.journey!.added).toHaveLength(1);
    expect(c.journey!.marks).toEqual({ 'x:a1|place implant': { s: 'done', at: 5 } });
    expect(c.journey!.stages).toBeUndefined();
    expect(c.journey!.nextVisit).toBe('2026-12-01');
  });

  it('"Change specialty" clears the records, so the links of what they wrote go; the photos of findings he typed stay with those words', async () => {
    await openItem('Change specialty');
    const endo = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => /Endodontics/.test(b.textContent ?? ''))!;
    await act(async () => endo.click());
    await wait(200);
    expect(store().specialty).toBe('endo');
    expect(store().pointPhotos).toEqual({ v: 1, points: { 'c:bruxism': [{ id: 'ph2' }] } });
  });

  it('the new specialty starts with no case type, never its first one', async () => {
    useEditor.setState({ c: { ...store(), casetype: 'Extraction Case' } });
    await openItem('Change specialty');
    const endo = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => /Endodontics/.test(b.textContent ?? ''))!;
    await act(async () => endo.click());
    await wait(200);
    expect(store().specialty).toBe('endo');
    expect(getSpecialty('endo').caseTypes[0]).toBeTruthy();
    expect(store().casetype).toBe('');
  });

  it('a case with only phase status ends up with no journey at all', async () => {
    const c = { ...store(), journey: cycleMark(undefined, 'p:0', 'Extractions', 1) };
    useEditor.setState({ c });
    await openItem('Change specialty');
    const endo = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => /Endodontics/.test(b.textContent ?? ''))!;
    await act(async () => endo.click());
    await wait(200);
    expect('journey' in store()).toBe(false);
  });

  it('the status control in the case settings still counts a status change', async () => {
    await openItem('Case settings');
    const completed = [...document.querySelectorAll<HTMLElement>('[role="dialog"] [role="radio"]')].find((b) => b.textContent === 'Completed')!;
    await act(async () => completed.click());
    expect(store().status).toBe('completed');
    expect(events.trackStatusChanged).toHaveBeenCalledWith(expect.objectContaining({ id: store().id }), 'completed');
  });
});
