import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { blankCase } from '../repo';
import { PhotoActionsSheet } from './PhotoActionsSheet';
import { PhotoCard } from './PhotoCard';
import { StepLinkMenu } from './StepLinkMenu';

const events = vi.hoisted(() => ({ trackJourneyStepPhoto: vi.fn() }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), ...events }));
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: object) => (b ? 'blob:thumb' : undefined) }));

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
  userId = `step-link-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  events.trackJourneyStepPhoto.mockReset();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

const sp = getSpecialty('ortho');
const cats = photoCategoriesFor(sp);
const photo = (id: string, category = 'steps'): PhotoRecord =>
  ({ id, caseId: 'case', name: `${id}.jpg`, category, order: 0, cover: false, w: 4, h: 3, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1 }) as PhotoRecord;
function newCase(over: Partial<CaseRecord> = {}): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }] };
  return Object.assign(c, over);
}
async function mount(node: React.ReactNode, c: CaseRecord = newCase(), photos: PhotoRecord[] = []) {
  useEditor.setState({ c, photos, past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
}
const store = () => useEditor.getState().c!;
const select = () => host!.querySelector<HTMLSelectElement>('[data-step-link] select')!;
const choose = (value: string) =>
  act(async () => {
    select().value = value;
    select().dispatchEvent(new Event('change', { bubbles: true }));
  });
const radios = () => [...host!.querySelectorAll<HTMLElement>('[data-step-link] [role="radio"]')];

describe('"Which step?" for a step photo', () => {
  it('lists the steps by stage, with "Not linked" first, and shows no role until a step is chosen', async () => {
    await mount(<StepLinkMenu photoId="a1" />);
    const groups = [...select().querySelectorAll('optgroup')];
    expect(groups.map((g) => g.label)).toEqual(['Initial', 'In progress']);
    expect([...groups[0]!.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Extractions', 'Bond upper']);
    expect(select().options[0]!.textContent).toBe('Not linked to a step');
    expect(select().value).toBe('');
    expect(radios()).toHaveLength(0);
    expect(host!.querySelector('label')!.textContent).toBe('Which step?');
  });

  it('links the photo to the chosen step (During first), then changes what it shows, and unlinks it again', async () => {
    await mount(<StepLinkMenu photoId="a1" />);
    await choose('p:0|bond upper');
    expect(store().journey!.photos).toEqual({ 'p:0|bond upper': [{ id: 'a1', r: 'd' }] });
    expect(events.trackJourneyStepPhoto).toHaveBeenCalledTimes(1);
    expect(select().value).toBe('p:0|bond upper');
    expect(radios().map((r) => [r.textContent, r.getAttribute('aria-checked')])).toEqual([['Before', 'false'], ['During', 'true'], ['After', 'false']]);
    await act(async () => void radios()[2]!.click());
    expect(store().journey!.photos).toEqual({ 'p:0|bond upper': [{ id: 'a1', r: 'a' }] });
    // moving to another step keeps the role
    await choose('p:1|space closure');
    expect(store().journey!.photos).toEqual({ 'p:1|space closure': [{ id: 'a1', r: 'a' }] });
    await choose('');
    expect(store().journey).toBeUndefined();
    expect(radios()).toHaveLength(0);
  });

  it('shows nothing when the journey has no steps', async () => {
    await mount(<StepLinkMenu photoId="a1" />, newCase({ steps: {} }));
    expect(host!.querySelector('[data-step-link]')).toBeNull();
  });

  it('reads right to left, in Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    const c = newCase();
    c.journey = { v: 1, photos: { 'p:0|extractions': [{ id: 'a1', r: 'b' }] } };
    await mount(<StepLinkMenu photoId="a1" />, c);
    expect(host!.querySelector('label')!.textContent).toBe('أي خطوة؟');
    expect(radios().map((r) => r.textContent)).toEqual(['قبل', 'أثناء', 'بعد']);
    expect(radios()[0]!.getAttribute('aria-checked')).toBe('true');
  });
});

describe('where the chooser appears in the Photos step', () => {
  const c = newCase();
  const card = (p: PhotoRecord) => <PhotoCard p={p} c={c} cats={cats} flash={false} canPair={false} onOpen={vi.fn()} onEdit={vi.fn()} onEditPicture={vi.fn()} onBeforeAfter={vi.fn()} />;

  it('is on the tile of a Treatment-step photo, and not on any other tile', async () => {
    await mount(<>{card(photo('a1', 'steps'))}</>, c);
    expect(host!.querySelector('[data-step-link]')).not.toBeNull();
    await act(async () => root!.render(<>{card(photo('a2', 'intraoral'))}</>));
    expect(host!.querySelector('[data-step-link]')).toBeNull();
  });

  it('is in the phone panel of a Treatment-step photo', async () => {
    const p = photo('a1', 'steps');
    await mount(<PhotoActionsSheet photo={p} c={c} cats={cats} canPair={false} onClose={vi.fn()} onOpen={vi.fn()} onEdit={vi.fn()} onEditPicture={vi.fn()} onBeforeAfter={vi.fn()} />, c);
    const sheet = document.querySelector('[role="dialog"]')!;
    expect(sheet.querySelector('[data-step-link]')).not.toBeNull();
    expect(sheet.querySelector('[data-step-link] label')!.textContent).toBe('Which step?');
  });
});
