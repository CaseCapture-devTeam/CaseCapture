import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useReferral } from '@/features/referral/store';
import { blankCase } from './repo';
import Library from './Library';

const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ online: true });
  await openUserDb('library-test');
  await db.cases.clear();
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useReferral.getState().reset();
});

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={['/cases']}><Library /></MemoryRouter>));
  for (let i = 0; i < 40 && host.querySelectorAll('input[type="checkbox"]').length === 0; i++) await act(async () => new Promise((r) => setTimeout(r, 50)));
}
const chip = () => host!.querySelector<HTMLButtonElement>('[data-invite-chip]');
const buttonByText = (re: RegExp) => [...host!.querySelectorAll('button')].find((b) => re.test(b.textContent ?? ''))!;

describe('Cases page', () => {
  it('has no invite chip beside New case (the chip lives on Home, Plans and the export step)', async () => {
    await db.cases.add(blankCase(getSpecialty('endo')));
    await render();
    expect(chip()).toBeNull();
    expect(buttonByText(/^New case$/i)).toBeTruthy();
  });

  it('shows the Cases / My templates tabs under the header, with Cases open, above the toolbar', async () => {
    await db.cases.add(blankCase(getSpecialty('endo')));
    await render();
    const nav = host!.querySelector('nav[aria-label="Cases sections"]')!;
    expect(nav).toBeTruthy();
    expect([...nav.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([
      ['Cases', '/cases', 'page'],
      ['My templates', '/cases/templates', null],
    ]);
    const h1 = host!.querySelector('h1')!;
    const toolbar = host!.querySelector('input[type="text"], input:not([type])')!.closest('.sticky')!;
    expect(h1.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(nav.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('hides the tabs in the trash (a corner of the case list), and brings them back', async () => {
    await db.cases.add(blankCase(getSpecialty('endo')));
    await render();
    await act(async () => buttonByText(/^Trash$/i).click());
    expect(host!.querySelector('nav[aria-label="Cases sections"]')).toBeNull();
    await act(async () => buttonByText(/^Trash$/i).click());
    expect(host!.querySelector('nav[aria-label="Cases sections"]')).not.toBeNull();
  });
});

describe('Cases page, new design (owner 2026-11-28): numbers where they are used; on a phone ONE Filters button, Select and Trash in sight', () => {
  const realMatchMedia = window.matchMedia;
  const width = (wide: boolean) => {
    window.matchMedia = ((q: string) => ({ matches: wide && q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  };
  beforeEach(() => {
    sessionStorage.setItem('diagnoseProto', 'b');
    width(false);
  });
  afterEach(() => {
    sessionStorage.removeItem('diagnoseProto');
    window.matchMedia = realMatchMedia;
  });

  async function renderProto() {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<MemoryRouter initialEntries={['/cases']}><Library /></MemoryRouter>));
    for (let i = 0; i < 40 && !host.querySelector('[data-testid="cases-tab-count"]'); i++) await act(async () => new Promise((r) => setTimeout(r, 50)));
  }
  const named = (name: string, over: Partial<ReturnType<typeof blankCase>> = {}) => {
    const c = blankCase(getSpecialty('endo'));
    return { ...c, ...over, patient: { ...c.patient, name } };
  };
  const $ = (sel: string) => document.body.querySelector<HTMLElement>(sel);
  const old = Date.now() - 400 * 86_400_000;
  const seed = () => db.cases.bulkAdd([named('Nour Ahmed', { exportedAt: Date.now() }), named('Omar Samy', { createdAt: old, updatedAt: old }), named('Gone Case', { deletedAt: Date.now() })]);

  it('the Cases tab carries how many cases there are (not the trash)', async () => {
    await seed();
    await renderProto();
    expect($('[data-testid="cases-tab-count"]')!.textContent).toBe('2');
  });

  it('a sample case is neither counted nor listed: the chips and the "x of y" line agree', async () => {
    await db.cases.bulkAdd([named('Real Case', { exportedAt: Date.now() }), named('Sample Case', { sample: {} } as Partial<ReturnType<typeof blankCase>>)]);
    await renderProto();
    expect($('[data-testid="cases-tab-count"]')!.textContent).toBe('1');
    expect(host!.textContent).not.toContain('Sample Case');
    await act(async () => $('[data-testid="filters-open"]')!.click());
    expect($('[data-testid="chip-month"]')!.textContent).toBe('This month1');
    expect($('[data-testid="chip-exported"]')!.textContent).toBe('Exported1');
    await act(async () => $('[data-testid="chip-exported"]')!.click());
    await act(async () => $('[data-testid="filters-done"]')!.click());
    expect($('[data-testid="filtered-line"]')!.textContent).toContain('1 of 1 cases');
  });

  it('a phone: search + Filters on one row; Select and Trash always in sight; the filters themselves are only in the sheet', async () => {
    await seed();
    await renderProto();
    expect($('[data-phone-tools]')).not.toBeNull();
    expect($('[data-testid="filters-open"]')!.textContent).toBe('Filters');
    expect($('[data-cases-select]')).not.toBeNull();
    expect($('[data-cases-trash]')!.textContent).toBe('Trash (1)');
    expect($('[data-testid="chip-month"]')).toBeNull();
    expect(host!.querySelector('select')).toBeNull();
  });

  it('the sheet: This month / Exported with their counts; a chip filters, the button counts what is on, a line says "x of y" with Clear', async () => {
    await seed();
    await renderProto();
    for (let i = 0; i < 40 && !host!.textContent!.includes('Omar Samy'); i++) await act(async () => new Promise((r) => setTimeout(r, 50)));
    await act(async () => $('[data-testid="filters-open"]')!.click());
    expect($('[data-testid="filters-sheet"]')).not.toBeNull();
    expect($('[data-testid="chip-month"]')!.textContent).toBe('This month1');
    expect($('[data-testid="chip-exported"]')!.textContent).toBe('Exported1');
    await act(async () => $('[data-testid="chip-exported"]')!.click());
    expect($('[data-testid="chip-exported"]')!.getAttribute('aria-pressed')).toBe('true');
    expect($('[data-testid="filters-done"]')!.textContent).toBe('Show 1 case');
    await act(async () => $('[data-testid="filters-done"]')!.click());
    expect(host!.textContent).toContain('Nour Ahmed');
    expect(host!.textContent).not.toContain('Omar Samy');
    expect($('[data-testid="filters-open"]')!.textContent).toBe('Filters1');
    expect($('[data-testid="filtered-line"]')!.textContent).toContain('1 of 2 cases');
    await act(async () => $('[data-testid="filters-clear"]')!.click());
    expect($('[data-testid="filtered-line"]')).toBeNull();
    expect(host!.textContent).toContain('Omar Samy');
  });

  it('a wide screen keeps the filters in one row with the chips first, Trash beside Select, no Filters button', async () => {
    width(true);
    await seed();
    await renderProto();
    expect($('[data-phone-tools]')).toBeNull();
    expect($('[data-testid="filters-open"]')).toBeNull();
    expect($('[data-filter-row] [data-testid="chip-month"]')).not.toBeNull();
    expect($('[data-cases-trash]')).not.toBeNull();
  });

  it('the trash on a phone: a "← Cases" back link above the title (no bin-icon "Back" button), the same search + Filters, Empty trash in red, chip counts of the trash', async () => {
    await seed();
    await renderProto();
    await act(async () => $('[data-cases-trash]')!.click());
    const back = $('[data-testid="trash-back"]')!;
    expect(back.textContent).toBe('Cases');
    expect(back.querySelector('svg.lucide-arrow-left')).not.toBeNull();
    expect(back.compareDocumentPosition(host!.querySelector('h1')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...host!.querySelectorAll('button')].some((b) => /Back to cases/.test(b.textContent ?? ''))).toBe(false);
    expect($('[data-phone-tools]')).not.toBeNull();
    expect($('[data-testid="filters-open"]')).not.toBeNull();
    expect($('[data-testid="empty-trash"]')!.className).toContain('text-danger');
    await act(async () => $('[data-testid="filters-open"]')!.click());
    expect($('[data-testid="chip-month"]')!.textContent).toBe('This month1');
    expect($('[data-testid="chip-exported"]')!.textContent).toBe('Exported0');
    await act(async () => $('[data-testid="filters-done"]')!.click());
    await act(async () => back.click());
    expect($('[data-testid="trash-back"]')).toBeNull();
    expect($('[data-cases-trash]')).not.toBeNull();
  });
});

