import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { CaseCard, CaseRow, type CaseActions } from './CaseCard';
import { blankCase } from './repo';
import { addStage, cycleMark, setAddedSteps } from './journey';

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const actions: CaseActions = { duplicate: vi.fn(), template: vi.fn(), trash: vi.fn() };

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `case-card-journey-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES } } as never });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useAppConfig.setState({ config: null });
  closeUserDb();
  await deleteUserDb(userId);
});

const sp = getSpecialty('ortho');
function withSteps(over: Partial<CaseRecord> = {}): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [{ text: 'Debond', hl: false }] };
  return Object.assign(c, over);
}
async function show(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter>{node}</MemoryRouter>));
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
}
const bar = () => host!.querySelector<HTMLElement>('[role="progressbar"]');
/** The footer row of a card: the time of the last change on the left, the photo count on the right. */
const footer = () => host!.querySelector('.tnum')!.closest('.justify-between')!;

describe('the library card and the journey', () => {
  it('shows nothing for a case that never used the journey (no extra element, the footer keeps its place)', async () => {
    await show(<CaseCard c={withSteps()} actions={actions} />);
    expect(bar()).toBeNull();
    expect(footer().className).toContain('mt-auto');
  });

  it('shows a thin bar and "done/total" of stages once a step is marked, with the words for a screen reader, just above the footer', async () => {
    const c = withSteps({ journey: cycleMark(cycleMark(undefined, 'p:0', 'Extractions', 1), 'p:0', 'Bond upper', 1) });
    await show(<CaseCard c={c} actions={actions} />);
    expect(bar()!.getAttribute('aria-label')).toBe('1 of 3 stages done');
    expect(bar()!.getAttribute('aria-valuenow')).toBe('1');
    expect(bar()!.getAttribute('aria-valuemax')).toBe('3');
    expect(host!.textContent).toContain('1/3');
    const below = bar()!.parentElement!.nextElementSibling!;
    expect(below.className).toContain('justify-between');
    expect(below.textContent).toContain('0'); // the photo count
  });

  it('counts an added stage with steps as part of the journey', async () => {
    let j = addStage(undefined, getSpecialty('implant'), { newId: () => 'a' });
    j = setAddedSteps(j, 'x:a', [{ text: 'Place implant', hl: false }]);
    await show(<CaseCard c={withSteps({ journey: j })} actions={actions} />);
    expect(bar()!.getAttribute('aria-label')).toBe('0 of 4 stages done');
    expect(host!.textContent).toContain('0/4');
  });

  it('draws nothing for a journey that only holds an empty added stage (nothing to count yet)', async () => {
    await show(<CaseCard c={withSteps({ steps: {}, journey: addStage(undefined, getSpecialty('implant')) })} actions={actions} />);
    expect(bar()).toBeNull();
  });

  it('is off when the owner switched the journey off for everyone', async () => {
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, journey: false } } as never });
    await show(<CaseCard c={withSteps({ journey: cycleMark(undefined, 'p:0', 'Extractions', 1) })} actions={actions} />);
    expect(bar()).toBeNull();
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show(<CaseCard c={withSteps({ journey: cycleMark(undefined, 'p:0', 'Extractions', 1) })} actions={actions} />);
    expect(bar()!.getAttribute('aria-label')).toBe('0 من 3 مراحل منجزة');
  });

  it('the list row has the same small bar, and none for an untouched case', async () => {
    await show(
      <>
        <CaseRow c={withSteps({ journey: cycleMark(cycleMark(undefined, 'p:0', 'Extractions', 1), 'p:0', 'Bond upper', 1) })} actions={actions} />
        <CaseRow c={withSteps()} actions={actions} />
      </>,
    );
    expect(host!.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
    expect(bar()!.getAttribute('aria-label')).toBe('1 of 3 stages done');
  });
});
