import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PatientAnswer, PatientAnswerRow } from '@casecapture/shared';
import i18n from '@/i18n';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { blankCase } from '@/features/cases/repo';
import { deriveJourney, markKey } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';

const api = vi.hoisted(() => ({ fetchAnswers: vi.fn(), markAnswersHandled: vi.fn(), fetchReviewSummary: vi.fn() }));
vi.mock('@/features/patientPage/retention/api', () => api);
const boxes = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/features/patientPage/retention/answerBox', () => ({ openAnswer: vi.fn(async (box: string) => boxes.get(box) ?? null) }));

import { PatientRatingsCard } from './PatientRatingsCard';
import { useAnswers } from '@/features/patientPage/retention/answers';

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
}
const rowsOf = (specs: Spec[]): PatientAnswerRow[] =>
  specs.map((s) => {
    const id = `00000000-0000-0000-0000-${String(++seq).padStart(12, '0')}`;
    const box = `box-${id}`;
    boxes.set(box, { ...s.answer, at: NOW - s.ago });
    return { id, pageId: s.page, box, urgent: false, createdAt: NOW - s.ago, handledAt: null };
  });
const rate = (page: string, ago: number, stars: number, visit: number, note?: string): Spec => ({ page, ago, answer: { kind: 'rating', value: String(stars), ref: `v${visit}`, ...(note ? { note } : {}) } });

async function addCase(page: string, name: string, phone?: string, over: Partial<CaseRecord> = {}) {
  const c: CaseRecord = { ...blankCase(getSpecialty('ortho')), patient: { name, age: '', dob: '', gender: '', cc: '', fileNo: '', ...(phone ? { phone } : {}) }, patientPage: { id: page } as never, ...over };
  await db.cases.add(c);
  return c;
}

const setPlan = (pro: boolean) => useSession.setState({ online: true, licence: { plan: { id: pro ? 'pro' : 'basic', name: pro ? 'Pro' : 'Basic', billing: 'monthly' } } } as never);

beforeEach(async () => {
  await i18n.changeLanguage('en');
  setPlan(true);
  localStorage.clear();
  boxes.clear();
  api.fetchAnswers.mockReset();
  api.markAnswersHandled.mockReset().mockResolvedValue(undefined);
  api.fetchReviewSummary.mockReset().mockResolvedValue({ pro: true, google: 0, facebook: 0 });
  useAnswers.getState().reset();
  await openUserDb('ratings-card-test');
  await db.cases.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useAnswers.getState().reset();
});

async function mount(rows: PatientAnswerRow[]) {
  api.fetchAnswers.mockResolvedValue({ answers: rows, serverTime: NOW });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <PatientRatingsCard />
      </MemoryRouter>,
    ),
  );
  for (let i = 0; i < 40 && !host.querySelector('[data-testid="patient-ratings"]'); i++) await act(async () => new Promise((r) => setTimeout(r, 25)));
  await act(async () => new Promise((r) => setTimeout(r, 60)));
}
const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = () => host!.textContent ?? '';

describe('the Home "Patient ratings" card', () => {
  it('is not there for a dentist with no patient page, or when the feature is off', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    api.fetchAnswers.mockResolvedValue({ answers: [], serverTime: NOW });
    await act(async () => root!.render(<MemoryRouter><PatientRatingsCard /></MemoryRouter>));
    await act(async () => new Promise((r) => setTimeout(r, 80)));
    expect(q('patient-ratings')).toBeNull();
  });

  it('says there is no rating yet, kindly, when the dentist has a page but nobody rated', async () => {
    await addCase('pg1', 'Basmallah Samy');
    await mount([]);
    expect(q('ratings-empty')!.textContent).toContain('No ratings yet');
    expect(q('ratings-average')).toBeNull();
    expect(q('ratings-alerts')).toBeNull();
  });

  it('shows the average of the last 90 days, this month against last month with a trend, and the latest private notes', async () => {
    await addCase('pg1', 'Basmallah Samy', '+201001234567');
    await addCase('pg2', 'Omar Khaled');
    await addCase('pg3', 'Nour Ahmed');
    await mount(rowsOf([rate('pg1', 1 * DAY, 5, 1), rate('pg2', 2 * DAY, 4, 1), rate('pg3', 3 * DAY, 3, 2, 'The wait was long')]));
    expect(q('ratings-average-value')!.textContent).toBe('4.0 of 5');
    expect(q('ratings-average')!.textContent).toContain('from 3 ratings');
    expect(q('ratings-notes')!.textContent).toContain('“The wait was long”');
    expect(q('ratings-notes')!.textContent).toContain('Nour');
    // the stars are the one star component: its accessible name carries the real number
    expect(q('ratings-average')!.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('4 of 5');
    expect(q('ratings-months')).not.toBeNull();
    expect(q('ratings-trend')!.getAttribute('data-trend')).toMatch(/up|down|same|none/);
  });

  it('raises the early warning for a low rating (with the patient, the visit and the stars) with Call on WhatsApp / Open case / Done, and not for a high one', async () => {
    await addCase('pg1', 'Basmallah Samy', '+201001234567');
    await addCase('pg2', 'Omar Khaled', '+201002345678');
    await mount(rowsOf([rate('pg1', 1 * DAY, 2, 3, 'I waited an hour'), rate('pg2', 1 * DAY, 5, 1)]));
    const alerts = q('ratings-alerts')!;
    expect(alerts).not.toBeNull();
    expect(q('ratings-alert-count')!.textContent).toContain('1 to look at');
    const rows = alerts.querySelectorAll('[data-testid="answer-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('Basmallah S.');
    expect(rows[0]!.textContent).toContain('Rated visit 3');
    expect(rows[0]!.textContent).toContain('2 of 5');
    expect(rows[0]!.textContent).toContain('I waited an hour');
    const wa = rows[0]!.querySelector<HTMLAnchorElement>('a[href^="https://wa.me/"]')!;
    expect(wa.textContent).toBe('Call on WhatsApp');
    expect(new URL(wa.href).pathname).toBe('/201001234567');
    expect([...rows[0]!.querySelectorAll('a')].some((a) => a.textContent === 'Open case')).toBe(true);
    // Done clears it from the warning and tells the server
    const done = [...rows[0]!.querySelectorAll('button')].find((b) => b.textContent === 'Done')!;
    await act(async () => done.click());
    expect(api.markAnswersHandled).toHaveBeenCalledTimes(1);
    expect(q('ratings-alerts')).toBeNull();
  });

  it('shows a Pro dentist the review invitations opened this month, from the insights taps', async () => {
    await addCase('pg1', 'Basmallah Samy');
    api.fetchReviewSummary.mockResolvedValue({ pro: true, google: 3, facebook: 1 });
    await mount(rowsOf([rate('pg1', 1 * DAY, 5, 1)]));
    expect(q('ratings-reviews-line')!.textContent).toBe('Google 3 · Facebook 1');
    expect(q('ratings-reviews')!.textContent).toContain('this month');
    expect(q('ratings-reviews-locked')).toBeNull();
    // the count is asked since the start of this calendar month on the device
    const since = api.fetchReviewSummary.mock.calls[0]![0] as number;
    expect(since).toBe(new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime());
  });

  it('shows a Basic dentist a locked teaser with how many patients finished this month, and Upgrade; it never asks the server for the counts', async () => {
    setPlan(false);
    // one case finished this month (its only step ticked today) and one that is not finished
    const finished = await addCase('pg1', 'Basmallah Samy', undefined, {
      steps: { '0': [{ text: 'Bond upper', hl: false }], '1': [], '2': [] },
    });
    await addCase('pg2', 'Omar Khaled');
    const view = deriveJourney(finished, getSpecialty('ortho'));
    const stage = view.stages.find((st) => st.steps.some((x) => x.text === 'Bond upper'))!;
    await db.cases.update(finished.id, { journey: { v: 1, marks: { [markKey(stage.id, 'Bond upper')]: { s: 'done', at: Date.now() - 1000 } } } as never });
    await mount(rowsOf([rate('pg1', 1 * DAY, 4, 1)]));
    expect(q('ratings-reviews')).toBeNull();
    expect(q('ratings-reviews-locked')).not.toBeNull();
    expect(q('ratings-missed')!.textContent).toContain('1 patient finished this month');
    expect(q('ratings-upgrade')).not.toBeNull();
    expect(api.fetchReviewSummary).not.toHaveBeenCalled();
    // the private ratings are still there for everyone
    expect(q('ratings-average-value')!.textContent).toBe('4.0 of 5');
  });

  it('says it kindly when the answers cannot be loaded, with a retry', async () => {
    await addCase('pg1', 'Basmallah Samy');
    api.fetchAnswers.mockRejectedValue(new Error('offline'));
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<MemoryRouter><PatientRatingsCard /></MemoryRouter>));
    await act(async () => new Promise((r) => setTimeout(r, 120)));
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('Could not load');
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Try again')).toBe(true);
  });

  it('is written in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await addCase('pg1', 'Basmallah Samy');
    await mount(rowsOf([rate('pg1', 1 * DAY, 2, 1)]));
    expect(text()).toContain('تقييمات المرضى');
    expect(text()).toContain('تحتاج نظرة');
    await i18n.changeLanguage('en');
  });
});
