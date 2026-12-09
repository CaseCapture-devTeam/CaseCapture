import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PatientAnswer, PatientAnswerRow, PortfolioMineResponse, PortfolioPageDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';

const api = vi.hoisted(() => ({ fetchAnswers: vi.fn(), markAnswersHandled: vi.fn(), fetchReviewSummary: vi.fn() }));
vi.mock('@/features/patientPage/retention/api', () => api);
const portfolioApi = vi.hoisted(() => ({ getMine: vi.fn(), saveFeedback: vi.fn() }));
vi.mock('@/features/portfolio/api', () => portfolioApi);
const boxes = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/features/patientPage/retention/answerBox', () => ({ openAnswer: vi.fn(async (box: string) => boxes.get(box) ?? null) }));

import { PortfolioRatingCard } from './PortfolioRatingCard';
import { useAnswers, refreshAnswers } from '@/features/patientPage/retention/answers';
import { usePatientEngine } from '@/features/patientPage/retention/engine';
import { usePortfolio } from '@/features/portfolio/store';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { blankCase } from '@/features/cases/repo';
import { getSpecialty } from '@/app/stores';

const setPlan = (pro: boolean) => useSession.setState({ online: true, user: { id: 'u-card' }, licence: { plan: { id: pro ? 'pro' : 'basic', name: pro ? 'Pro' : 'Basic', billing: 'monthly' } } } as never);
let root: Root | null = null;
let host: HTMLElement | null = null;
const NOW = Date.now();
const DAY = 86_400_000;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let seq = 0;
/** One rating per patient, so `n` ratings are `n` patients. */
const ratings = (stars: number[]): PatientAnswerRow[] =>
  stars.map((s, i) => {
    const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
    const box = `box-${id}`;
    const answer: PatientAnswer = { kind: 'rating', value: String(s), ref: 'v1', at: NOW - i * DAY };
    boxes.set(box, answer);
    return { id, pageId: `page-${i}`, box, urgent: false, createdAt: NOW - (i + 1) * DAY, handledAt: null };
  });

const pageDto = (over: Partial<PortfolioPageDto> = {}): PortfolioPageDto => ({
  handle: 'dr-sara',
  name: 'Dr. Sara',
  clinic: '',
  city: '',
  specialty: 'ortho',
  whatsappOn: false,
  whatsapp: null,
  published: true,
  takenDown: false,
  openCount: 0,
  createdAt: 1,
  updatedAt: 1,
  handleChangeableAt: null,
  cases: [],
  ratingOn: false,
  rating: null,
  testimonials: [],
  ...over,
});
let mine: PortfolioMineResponse;
const mineOf = (page: PortfolioPageDto): PortfolioMineResponse => ({ enabled: true, unlock: { done: 12, need: 10, open: true }, page });

beforeEach(async () => {
  await i18n.changeLanguage('en');
  // the rating on the public page is part of the patient engine: Pro counts every patient
  setPlan(true);
  usePatientEngine.getState().reset();
  boxes.clear();
  api.fetchAnswers.mockReset();
  api.markAnswersHandled.mockReset();
  mine = mineOf(pageDto());
  portfolioApi.getMine.mockReset().mockImplementation(async () => mine);
  portfolioApi.saveFeedback.mockReset().mockImplementation(async (body: { on: boolean; rating?: { average: number; count: number } | null }) => {
    const page = pageDto({ ratingOn: body.on, rating: body.on ? (body.rating ?? null) : null });
    mine = mineOf(page);
    return page;
  });
  usePortfolio.setState({ userId: 'u-card', mine, loading: false, offline: false, at: Date.now() });
  useAnswers.getState().reset();
  await openUserDb('rating-card-test');
  await db.cases.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useAnswers.getState().reset();
});

async function mount(page: PortfolioPageDto, rows: PatientAnswerRow[], offline = false) {
  api.fetchAnswers.mockResolvedValue({ answers: rows, serverTime: NOW });
  // an answer is only opened for a case this device holds: one case per patient page
  for (const pageId of new Set(rows.map((r) => r.pageId))) await db.cases.add({ ...blankCase(getSpecialty('ortho')), patientPage: { id: pageId, createdAt: 1 } as never });
  mine = mineOf(page);
  usePortfolio.setState({ userId: 'u-card', mine, loading: false, offline: false, at: Date.now() });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <PortfolioRatingCard page={page} offline={offline} />
      </MemoryRouter>,
    ),
  );
  await act(async () => refreshAnswers());
  await act(async () => new Promise((r) => setTimeout(r, 120)));
}
const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const sw = () => host!.querySelector<HTMLButtonElement>('#pf-rating')!;
const click = async (el: Element | null | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await act(async () => new Promise((r) => setTimeout(r, 100)));
};

describe('"Show my patient rating" on the portfolio screen', () => {
  it('is OFF by default and says what it would show, in plain words', async () => {
    await mount(pageDto(), ratings([5, 5, 5, 5, 5, 4]));
    expect(sw().getAttribute('aria-checked')).toBe('false');
    expect(host!.textContent).toContain('Nothing else from the ratings is ever public');
    expect(q('portfolio-rating-preview')).toBeNull();
    expect(portfolioApi.saveFeedback).not.toHaveBeenCalled();
  });

  it('switching it on sends the rating this device worked out (per patient, from 5 patients) and shows "what visitors see"', async () => {
    await mount(pageDto(), ratings([5, 5, 5, 5, 4, 4]));
    await click(sw());
    expect(portfolioApi.saveFeedback).toHaveBeenCalledWith({ on: true, rating: { average: 4.7, count: 6 } });
    expect(sw().getAttribute('aria-checked')).toBe('false');
  });

  it('with fewer than 5 patients it switches on without a rating and says when the average will show', async () => {
    await mount(pageDto({ ratingOn: true }), ratings([5, 4, 5]));
    expect(q('portfolio-rating-none')!.textContent).toBe('Not yet: your average shows once 5 patients have rated you (3 so far).');
    expect(q('portfolio-rating-comments')!.textContent).toBe('No comments chosen yet');
    expect(portfolioApi.saveFeedback).not.toHaveBeenCalled();
  });

  it('when on, shows the line visitors see and the number of chosen comments, and switching off sends only the off', async () => {
    await mount(
      pageDto({ ratingOn: true, rating: { average: 4.8, count: 37 }, testimonials: [{ id: 't1', sourceId: '11111111-1111-4111-8111-111111111111', text: 'Gentle', month: '2026-10' }] }),
      ratings([5, 5, 5, 5, 5]),
    );
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(q('portfolio-rating-line')!.textContent).toBe('4.8★ from 37 patients');
    expect(q('portfolio-rating-comments')!.textContent).toBe('1 comment chosen');
    expect(q('portfolio-rating-choose')!.getAttribute('href')).toBe('/feedback');
    await click(sw());
    expect(portfolioApi.saveFeedback).toHaveBeenCalledWith({ on: false });
  });

  it('cannot be switched on before the page is published, and nothing changes offline', async () => {
    await mount(pageDto({ published: false }), []);
    expect(sw().disabled).toBe(true);
    expect(host!.textContent).toContain('Publish your page first');
    await act(async () => root!.unmount());
    root = null;
    host!.remove();
    await mount(pageDto(), [], true);
    expect(sw().disabled).toBe(true);
  });

  it('is written in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await mount(pageDto({ ratingOn: true, rating: { average: 4.8, count: 37 } }), ratings([5, 5, 5, 5, 5]));
    expect(host!.textContent).toContain('إظهار تقييم مرضاي');
    expect(q('portfolio-rating-line')!.textContent).toBe('4.8★ من 37 مريض');
    await i18n.changeLanguage('en');
  });

  it('is part of the patient engine: a dentist without Pro whose free cases cover fewer patients than the badge needs sees the lock, a progress line and Upgrade, and cannot switch it on', async () => {
    setPlan(false);
    usePatientEngine.setState({ status: 'ready', serverPro: false, free: 3, pageIds: ['page-0', 'page-1'] });
    await mount(pageDto(), ratings([5, 5, 5, 5, 5, 4]));
    expect(q('badge-progress')!.getAttribute('data-state')).toBe('locked');
    expect(q('badge-locked')!.textContent).toContain('Your free cases cover 3 patients and the badge needs 5');
    expect(q('badge-upgrade')!.getAttribute('href')).toBe('/subscription');
    expect(sw().disabled).toBe(true);
    expect(portfolioApi.saveFeedback).not.toHaveBeenCalled();
  });

  it('counts only the cases that used the free engine when the owner allows 5 or more, and shows "2 of 5" progress', async () => {
    setPlan(false);
    usePatientEngine.setState({ status: 'ready', serverPro: false, free: 6, pageIds: ['page-0', 'page-1'] });
    await mount(pageDto(), ratings([5, 5, 5, 5, 5, 4]));
    expect(q('badge-progress')!.getAttribute('data-state')).toBe('progress');
    expect(q('badge-line')!.textContent).toBe('2 of 5 patients have rated you');
    expect(sw().disabled).toBe(false);
  });

  it('shows the progress for a Pro dentist from every patient: "5 of 5" is ready', async () => {
    await mount(pageDto(), ratings([5, 5, 5, 5, 5, 4]));
    expect(q('badge-progress')!.getAttribute('data-state')).toBe('ready');
    expect(q('badge-line')!.textContent).toContain('Ready: 6 patients have rated you');
  });
});
