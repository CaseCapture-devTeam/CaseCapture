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
import type { CaseRecord } from '@/domain/types';

const api = vi.hoisted(() => ({ fetchAnswers: vi.fn(), markAnswersHandled: vi.fn(), fetchReviewSummary: vi.fn() }));
vi.mock('@/features/patientPage/retention/api', () => api);
const boxes = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/features/patientPage/retention/answerBox', () => ({ openAnswer: vi.fn(async (box: string) => boxes.get(box) ?? null) }));
const call = vi.hoisted(() => ({ authedCall: vi.fn() }));
vi.mock('@/features/auth/api', async (orig) => ({ ...(await orig<typeof import('@/features/auth/api')>()), authedCall: call.authedCall }));

import { PatientFeedbackRow } from './PatientFeedbackRow';
import { useAnswers } from '@/features/patientPage/retention/answers';
import { usePatientEngine } from '@/features/patientPage/retention/engine';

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

async function addCase(page: string, name: string) {
  const c: CaseRecord = { ...blankCase(getSpecialty('ortho')), patient: { name, age: '', dob: '', gender: '', cc: '', fileNo: '' }, patientPage: { id: page } as never };
  await db.cases.add(c);
  return c;
}

const setPlan = (pro: boolean) => useSession.setState({ online: true, licence: { plan: { id: pro ? 'pro' : 'basic', name: pro ? 'Pro' : 'Basic', billing: 'monthly' } } } as never);
const engine = (pageIds: string[], free = 3, pro = false) => {
  call.authedCall.mockResolvedValue({ pro, free, pageIds });
  usePatientEngine.setState({ status: 'ready', serverPro: pro, free, pageIds });
};

beforeEach(async () => {
  await i18n.changeLanguage('en');
  setPlan(true);
  localStorage.clear();
  boxes.clear();
  api.fetchAnswers.mockReset();
  call.authedCall.mockReset().mockResolvedValue({ pro: false, free: 3, pageIds: [] });
  useAnswers.getState().reset();
  usePatientEngine.getState().reset();
  await openUserDb('feedback-row-test');
  await db.cases.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useAnswers.getState().reset();
  usePatientEngine.getState().reset();
});

async function mount(rows: PatientAnswerRow[]) {
  api.fetchAnswers.mockResolvedValue({ answers: rows, serverTime: NOW });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <PatientFeedbackRow />
      </MemoryRouter>,
    ),
  );
  for (let i = 0; i < 40 && !host.querySelector('[data-testid="patient-feedback-row"]'); i++) await act(async () => new Promise((r) => setTimeout(r, 25)));
  await act(async () => new Promise((r) => setTimeout(r, 60)));
}
const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = () => host!.textContent ?? '';

describe('the Home "Patient feedback" row', () => {
  it('is not there for a dentist with no patient page', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    api.fetchAnswers.mockResolvedValue({ answers: [], serverTime: NOW });
    await act(async () => root!.render(<MemoryRouter><PatientFeedbackRow /></MemoryRouter>));
    await act(async () => new Promise((r) => setTimeout(r, 80)));
    expect(q('patient-feedback-row')).toBeNull();
  });

  it('is ONE slim row that opens the Patient feedback page: stars, the average, the count, the line, no notes and no review text', async () => {
    await addCase('pg1', 'Basmallah Samy');
    await addCase('pg2', 'Omar Khaled');
    await mount(rowsOf([rate('pg1', 1 * DAY, 5, 1, 'The wait was long'), rate('pg2', 2 * DAY, 4, 1), rate('pg2', 40 * DAY, 3, 1)]));
    const link = q('feedback-row-link') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/feedback');
    expect(q('feedback-row-average')!.textContent).toContain('4.5');
    expect(q('feedback-row-average')!.textContent).toContain('from 2 ratings');
    expect(q('feedback-row-average')!.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('4.5 of 5');
    expect(text()).not.toContain('The wait was long');
    expect(text()).not.toContain('Basmallah');
    expect(q('feedback-row-ok')!.textContent).toContain('All well');
    expect(q('feedback-row-alert')).toBeNull();
    expect(host!.querySelectorAll('[data-testid="answer-row"]')).toHaveLength(0);
  });

  it('says there is no rating yet, kindly', async () => {
    await addCase('pg1', 'Basmallah Samy');
    await mount([]);
    expect(q('feedback-row-empty')!.textContent).toContain('No ratings yet');
    expect(q('feedback-row-average')).toBeNull();
  });

  it('puts a warm chip first when somebody needs a look (a low rating), and counts them', async () => {
    await addCase('pg1', 'Basmallah Samy');
    await addCase('pg2', 'Omar Khaled');
    await mount(rowsOf([rate('pg1', 1 * DAY, 2, 3, 'I waited an hour'), rate('pg2', 1 * DAY, 5, 1)]));
    expect(q('feedback-row-alert')!.textContent).toContain('1 needs a look');
    expect(q('feedback-row-ok')).toBeNull();
  });

  it('shows the free-cases meter ("Free: 2 of 3 cases") for a dentist without Pro and the Pro mark for Pro', async () => {
    setPlan(false);
    engine(['pg1', 'pg2'], 3);
    await addCase('pg1', 'Basmallah Samy');
    await mount(rowsOf([rate('pg1', 1 * DAY, 5, 1)]));
    const meter = q('feedback-row-meter')!;
    expect(meter.textContent).toContain('Free: 2 of 3 cases');
    expect(meter.getAttribute('aria-label')).toBe('2 of 3 free cases used');
    expect(meter.getAttribute('data-pro')).toBeNull();
    setPlan(true);
    await act(async () => new Promise((r) => setTimeout(r, 40)));
    expect(q('feedback-row-meter')!.getAttribute('data-pro')).toBe('1');
    expect(q('feedback-row-meter')!.textContent).toContain('Pro');
  });

  it('is written in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await addCase('pg1', 'Basmallah Samy');
    await mount(rowsOf([rate('pg1', 1 * DAY, 2, 1)]));
    expect(text()).toContain('آراء المرضى');
    expect(text()).toContain('يحتاج نظرة');
    await i18n.changeLanguage('en');
  });
});

describe('the Home "Patient feedback" row in the new design (owner 2026-11-28: "not worth the space")', () => {
  beforeEach(() => sessionStorage.setItem('diagnoseProto', 'b'));
  afterEach(() => sessionStorage.removeItem('diagnoseProto'));

  it('is not on Home: the menu counts the waiting answers beside Patient feedback instead', async () => {
    await addCase('pg1', 'Nour Ahmed');
    engine(['pg1'], 3, true);
    await mount(rowsOf([rate('pg1', 2 * DAY, 5, 1), rate('pg1', 40 * DAY, 2, 2, 'it hurt')]));
    expect(q('patient-feedback-row')).toBeNull();
  });
});
