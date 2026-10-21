import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PatientAnswer, PatientAnswerRow, PortfolioMineResponse, PortfolioPageDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { blankCase } from '@/features/cases/repo';
import { deriveJourney, markKey } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';

const api = vi.hoisted(() => ({ fetchAnswers: vi.fn(), markAnswersHandled: vi.fn(), fetchReviewSummary: vi.fn() }));
vi.mock('@/features/patientPage/retention/api', () => api);
const portfolioApi = vi.hoisted(() => ({ getMine: vi.fn(), saveFeedback: vi.fn() }));
vi.mock('@/features/portfolio/api', () => portfolioApi);
const boxes = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/features/patientPage/retention/answerBox', () => ({ openAnswer: vi.fn(async (box: string) => boxes.get(box) ?? null) }));

import FeedbackPage from './FeedbackPage';
import { useAnswers } from '@/features/patientPage/retention/answers';
import { usePortfolio } from '@/features/portfolio/store';

let root: Root | null = null;
let host: HTMLElement | null = null;
const NOW = Date.now();
const DAY = 86_400_000;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let seq = 0;
interface Spec {
  page: string;
  answer: Omit<PatientAnswer, 'at'>;
  ago: number;
  handledAfterHours?: number;
}
const rowsOf = (specs: Spec[]): PatientAnswerRow[] =>
  specs.map((s) => {
    const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
    const box = `box-${id}`;
    boxes.set(box, { ...s.answer, at: NOW - s.ago });
    return { id, pageId: s.page, box, urgent: false, createdAt: NOW - s.ago, handledAt: s.handledAfterHours === undefined ? null : NOW - s.ago + s.handledAfterHours * 3_600_000 };
  });
const rate = (page: string, ago: number, stars: number, visit: number, note?: string, share?: boolean, handledAfterHours?: number): Spec => ({
  page,
  ago,
  answer: { kind: 'rating', value: String(stars), ref: `v${visit}`, ...(note ? { note } : {}), ...(share ? { share: true as const } : {}) },
  ...(handledAfterHours !== undefined ? { handledAfterHours } : {}),
});

async function addCase(page: string, name: string, over: Partial<CaseRecord> = {}, specialty = 'ortho') {
  const c: CaseRecord = { ...blankCase(getSpecialty(specialty)), patient: { name, age: '', dob: '', gender: '', cc: '', fileNo: '' }, patientPage: { id: page, createdAt: NOW - 40 * DAY } as never, ...over };
  await db.cases.add(c);
  return c;
}
/** A case whose steps were ticked on the given days (ms ago), one step per day, and one more step still to do (so the treatment is not finished). */
async function addTicked(page: string, name: string, tickedAgo: number[], over: Partial<CaseRecord> = {}) {
  const texts = tickedAgo.map((_, i) => `Step ${i + 1}`);
  const c = await addCase(page, name, { steps: { '0': [...texts, 'A later step'].map((text) => ({ text, hl: false })), '1': [], '2': [] }, ...over });
  const view = deriveJourney(c, getSpecialty('ortho'));
  const marks: Record<string, unknown> = {};
  texts.forEach((text, i) => {
    const stage = view.stages.find((st) => st.steps.some((x) => x.text === text))!;
    marks[markKey(stage.id, text)] = { s: 'done', at: NOW - tickedAgo[i]! };
  });
  await db.cases.update(c.id, { journey: { v: 1, marks } as never });
  return c;
}

const setPlan = (pro: boolean) => useSession.setState({ online: true, user: { id: 'u-feedback' }, licence: { plan: { id: pro ? 'pro' : 'basic', name: pro ? 'Pro' : 'Basic', billing: 'monthly' } } } as never);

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
const mineOf = (page: PortfolioPageDto | null): PortfolioMineResponse => ({ enabled: true, unlock: { done: 12, need: 10, open: true }, page });
let mine: PortfolioMineResponse = mineOf(null);

beforeEach(async () => {
  await i18n.changeLanguage('en');
  setPlan(true);
  localStorage.clear();
  boxes.clear();
  api.fetchAnswers.mockReset();
  api.markAnswersHandled.mockReset().mockResolvedValue(undefined);
  api.fetchReviewSummary.mockReset().mockResolvedValue({ pro: true, google: 3, facebook: 1 });
  mine = mineOf(null);
  portfolioApi.getMine.mockReset().mockImplementation(async () => mine);
  portfolioApi.saveFeedback.mockReset().mockImplementation(async (body: { on: boolean; rating?: unknown; testimonials?: { sourceId: string; text: string; month: string }[] }) => {
    const page = pageDto({ ratingOn: body.on, testimonials: (body.testimonials ?? []).map((t, i) => ({ id: `t${i}`, ...t })) });
    mine = mineOf(page);
    return page;
  });
  usePortfolio.setState({ userId: null, mine: null, loading: true, offline: false, at: 0 });
  useAnswers.getState().reset();
  await openUserDb('feedback-page-test');
  await db.cases.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useAnswers.getState().reset();
});

async function mount(rows: PatientAnswerRow[], wait = 'feedback-page') {
  api.fetchAnswers.mockResolvedValue({ answers: rows, serverTime: NOW });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <FeedbackPage />
      </MemoryRouter>,
    ),
  );
  for (let i = 0; i < 60 && !host.querySelector(`[data-testid="${wait}"]`); i++) await act(async () => new Promise((r) => setTimeout(r, 25)));
  await act(async () => new Promise((r) => setTimeout(r, 120)));
}
const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...host!.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const text = () => host!.textContent ?? '';
const click = async (el: Element | null | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await act(async () => new Promise((r) => setTimeout(r, 60)));
};

describe('Patient feedback: the numbers', () => {
  it('shows a Pro dentist the average, the last 3 months, the month line, the breakdowns, who answers, the warnings handled and the review taps', async () => {
    const a = await addTicked('pg1', 'Basmallah Samy', [30 * DAY, 10 * DAY, 3 * DAY]);
    await addCase('pg2', 'Omar Khaled', {}, 'endo');
    await addCase('pg3', 'Nour Ahmed');
    void a;
    await mount(
      rowsOf([
        rate('pg1', 20 * DAY, 5, 1),
        rate('pg1', 9 * DAY, 2, 2, 'The wait was long', false, 3),
        rate('pg2', 5 * DAY, 4, 1),
        rate('pg3', 4 * DAY, 3, 2, undefined, false, 30),
        rate('pg3', 2 * DAY, 5, 3),
      ]),
    );
    // summary
    expect(q('fb-average-value')!.textContent).toBe('3.8 of 5');
    expect(q('fb-average')!.textContent).toContain('from 5 ratings');
    expect(q('fb-recent-value')!.textContent).toBe('3.8 of 5');
    expect(q('fb-alerts')!.textContent).toContain('Nobody right now');
    // the month line is drawn with a table of numbers for screen readers
    expect(q('fb-trend')!.querySelector('svg')).not.toBeNull();
    expect(q('fb-trend')!.querySelector('table')!.textContent).toMatch(/\d\.\d/);
    // by visit: visit 1 has 2 ratings (5 and 4), visit 2 has 2 (2 and 3), visit 3 has 1
    const byVisit = q('fb-by-visit')!.textContent!;
    expect(byVisit).toContain('Visit 1');
    expect(byVisit).toContain('4.5★');
    expect(byVisit).toContain('Visit 2');
    expect(byVisit).toContain('2.5★');
    // by specialty: ortho (4 ratings) and endo (1)
    expect(q('fb-by-specialty')!.textContent).toContain('Orthodontics');
    expect(q('fb-by-specialty')!.textContent).toContain('3.8★');
    // who answers: pg1 was ticked on 3 days (page made 40 days ago, so 3 visits asked), 2 answered
    expect(q('fb-response-line')!.textContent).toBe('2 of 3 visits were rated');
    // warnings: the 2-star and the 3-star ones are both handled (3 hours and 30 hours), nothing is open
    expect(q('fb-warnings-total')!.textContent).toContain('2 early warnings');
    expect(q('fb-warnings-open')!.textContent).toBe('0 still open');
    expect(q('fb-warnings-handled')!.textContent).toBe('2 marked Done');
    expect(q('fb-warnings-median')!.textContent).toContain('17 hours');
    expect(q('fb-warnings-day')!.textContent).toBe('1 within a day');
    // review taps: asked for the last 90 days
    expect(q('fb-reviews-line')!.textContent).toBe('Google 3 · Facebook 1');
    const since = api.fetchReviewSummary.mock.calls[0]![0] as number;
    expect(Math.abs(Date.now() - 90 * DAY - since)).toBeLessThan(60_000);
    // Pro sees no lock and no Upgrade
    expect(q('fb-locked')).toBeNull();
    expect(q('fb-upgrade')).toBeNull();
    expect(text()).toContain('What patients wrote');
  });

  it('shows a Basic dentist the average, the count, the last 3 months and the words, and a locked preview with Upgrade instead of the details; it never asks for the review counts', async () => {
    setPlan(false);
    await addCase('pg1', 'Basmallah Samy');
    await mount(rowsOf([rate('pg1', 3 * DAY, 4, 1, 'Very kind doctor'), rate('pg1', 1 * DAY, 5, 2)]));
    expect(q('fb-average-value')!.textContent).toBe('4.5 of 5');
    expect(q('fb-average')!.textContent).toContain('from 2 ratings');
    expect(q('fb-recent-value')).not.toBeNull();
    expect(q('fb-trend')).not.toBeNull();
    // the line is 3 months for Basic (a Pro dentist sees 6)
    expect(q('fb-trend')!.textContent).toContain('Last 3 months');
    expect(q('fb-trend')!.textContent).toContain('Pro shows all 6 months');
    expect(q('fb-notes')!.textContent).toContain('Very kind doctor');
    // the details are locked, never an empty hole
    expect(q('fb-locked')).not.toBeNull();
    expect(q('fb-locked-sketch')).not.toBeNull();
    expect(q('fb-upgrade')).not.toBeNull();
    for (const id of ['fb-by-visit', 'fb-by-specialty', 'fb-by-casetype', 'fb-response', 'fb-warnings', 'fb-reviews']) expect(q(id), id).toBeNull();
    expect(api.fetchReviewSummary).not.toHaveBeenCalled();
  });

  it('names the visit that feels worst when it is clearly lower and has at least 3 ratings', async () => {
    await addCase('pg1', 'A One');
    await addCase('pg2', 'B Two');
    await addCase('pg3', 'C Three');
    const visit1 = ['pg1', 'pg2', 'pg3'].map((p, i) => rate(p, (10 + i) * DAY, 5, 1));
    const visit2 = ['pg1', 'pg2', 'pg3'].map((p, i) => rate(p, (5 + i) * DAY, 3, 2));
    await mount(rowsOf([...visit1, ...visit2]));
    expect(q('fb-worst-visit')!.textContent).toBe('Visit 2 feels the worst, 3.0 of 5. A look at what happens then may help.');
  });

  it('has an empty state for a dentist with a page but no answers', async () => {
    await addCase('pg1', 'Basmallah Samy');
    await mount([], 'fb-empty');
    expect(q('fb-empty')!.textContent).toContain('No ratings yet');
    expect(q('fb-summary')).toBeNull();
  });

  it('says it kindly when the answers cannot be loaded, with a retry', async () => {
    await addCase('pg1', 'Basmallah Samy');
    api.fetchAnswers.mockRejectedValue(new Error('offline'));
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<MemoryRouter><FeedbackPage /></MemoryRouter>));
    await act(async () => new Promise((r) => setTimeout(r, 160)));
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('Could not load');
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Try again')).toBe(true);
  });

  it('is written in Arabic too, with the numbers and the Pro labels', async () => {
    await i18n.changeLanguage('ar');
    await addCase('pg1', 'Basmallah Samy');
    await mount(rowsOf([rate('pg1', 3 * DAY, 4, 1, 'دكتورة لطيفة جدًا')]));
    expect(text()).toContain('آراء المرضى');
    expect(text()).toContain('متوسطك');
    expect(text()).toContain('ما كتبه المرضى');
    await i18n.changeLanguage('en');
  });
});

describe('Patient feedback: the patients words', () => {
  it('filters the words: all, need a look (1-3 stars), happy (4-5) and allowed to show', async () => {
    await addCase('pg1', 'Basmallah Samy');
    await addCase('pg2', 'Omar Khaled');
    await addCase('pg3', 'Nour Ahmed');
    await mount(rowsOf([rate('pg1', 3 * DAY, 2, 1, 'Waited too long'), rate('pg2', 2 * DAY, 5, 1, 'Wonderful and gentle', true), rate('pg3', 1 * DAY, 4, 1, 'Nice and clean')]));
    expect(all('fb-note')).toHaveLength(3);
    await click(host!.querySelector('[data-filter="low"]'));
    expect(all('fb-note').map((n) => n.textContent)).toEqual([expect.stringContaining('Waited too long')]);
    await click(host!.querySelector('[data-filter="happy"]'));
    expect(all('fb-note')).toHaveLength(2);
    await click(host!.querySelector('[data-filter="allowed"]'));
    expect(all('fb-note').map((n) => n.textContent)).toEqual([expect.stringContaining('Wonderful and gentle')]);
    // only the allowed one carries the badge
    expect(all('fb-note-allowed')).toHaveLength(1);
  });

  it('a note the patient did NOT allow has no "Show on my portfolio" at all; an allowed one says what is missing when the portfolio is off', async () => {
    await addCase('pg1', 'Basmallah Samy');
    await addCase('pg2', 'Omar Khaled');
    mine = mineOf(pageDto({ ratingOn: false }));
    await mount(rowsOf([rate('pg1', 2 * DAY, 5, 1, 'Private praise'), rate('pg2', 1 * DAY, 5, 1, 'Public praise', true)]));
    const notes = all('fb-note');
    const priv = notes.find((n) => n.textContent!.includes('Private praise'))!;
    const pub = notes.find((n) => n.textContent!.includes('Public praise'))!;
    expect(priv.querySelector('[data-testid="fb-note-show"]')).toBeNull();
    expect(priv.querySelector('[data-testid="fb-note-allowed"]')).toBeNull();
    expect(pub.querySelector('[data-testid="fb-note-show"]')).toBeNull();
    expect(pub.querySelector('[data-testid="fb-note-reason"]')!.textContent).toContain('Switch on “Show my patient rating”');
  });

  it('picking an allowed note: shows the original, lets the dentist shorten it (not rewrite it, not leave the patient name in), and sends the chosen words with the month', async () => {
    mine = mineOf(pageDto({ ratingOn: true }));
    await addCase('pg1', 'Nour Hassan');
    await mount(rowsOf([rate('pg1', 2 * DAY, 5, 1, 'Dr was gentle and kind. Thank you from Nour Hassan.', true)]));
    await click(q('fb-note-show'));
    const dialog = q('pick-dialog')!;
    expect(dialog).not.toBeNull();
    expect(q('pick-original')!.textContent).toBe('Dr was gentle and kind. Thank you from Nour Hassan.');
    // the patient's name is in the words: refused until it is cut out
    expect(q('pick-problem')!.textContent).toContain('patient’s name');
    expect((q('pick-confirm') as HTMLButtonElement).disabled).toBe(true);
    const set = async (value: string) => {
      const area = q('pick-text') as HTMLTextAreaElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
        area.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    // a rewrite is refused
    await set('Dr was wonderful and kind');
    expect(q('pick-problem')!.textContent).toContain('not the patient’s words');
    expect((q('pick-confirm') as HTMLButtonElement).disabled).toBe(true);
    // a shortening is fine
    await set('Dr was gentle and kind.');
    expect(q('pick-problem')!.textContent).toBe('');
    expect((q('pick-confirm') as HTMLButtonElement).disabled).toBe(false);
    expect(q('pick-preview')!.textContent).toContain('Dr was gentle and kind.');
    expect(q('pick-preview')!.textContent).toMatch(/A patient · \S+ \d{4}/);
    await click(q('pick-confirm'));
    expect(portfolioApi.saveFeedback).toHaveBeenCalledTimes(1);
    const body = portfolioApi.saveFeedback.mock.calls[0]![0] as { on: boolean; testimonials: { sourceId: string; text: string; month: string }[] };
    expect(body.on).toBe(true);
    expect(body.testimonials).toEqual([{ sourceId: expect.stringMatching(/^00000000-0000-4000-8000-/), text: 'Dr was gentle and kind.', month: expect.stringMatching(/^\d{4}-\d{2}$/) }]);
    // nothing about the patient travels
    expect(JSON.stringify(body)).not.toMatch(/Nour|Hassan|pg1/);
  });

  it('a chosen note shows as shown on the portfolio and can be taken off at once', async () => {
    await addCase('pg1', 'Nour Hassan');
    const rows = rowsOf([rate('pg1', 2 * DAY, 5, 1, 'Gentle and kind', true)]);
    mine = mineOf(pageDto({ ratingOn: true, testimonials: [{ id: 't1', sourceId: rows[0]!.id, text: 'Gentle and kind', month: '2026-10' }] }));
    await mount(rows);
    expect(q('fb-note-chosen')!.textContent).toContain('Shown on your portfolio');
    expect(q('fb-note-show')).toBeNull();
    await click(q('fb-note-remove'));
    expect(portfolioApi.saveFeedback).toHaveBeenCalledWith(expect.objectContaining({ on: true, testimonials: [] }));
  });
});
