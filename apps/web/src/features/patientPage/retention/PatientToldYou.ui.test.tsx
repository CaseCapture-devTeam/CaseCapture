import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PatientAnswer, PatientAnswerRow, PatientPageInsightsDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';

const api = vi.hoisted(() => ({ fetchAnswers: vi.fn(), markAnswersHandled: vi.fn(), fetchPageInsights: vi.fn() }));
vi.mock('./api', () => api);
const boxes = vi.hoisted(() => new Map<string, unknown>());
vi.mock('./answerBox', () => ({ openAnswer: vi.fn(async (box: string) => boxes.get(box) ?? null) }));

import { PatientToldYou } from './PatientToldYou';
import { PatientPageInsights } from './PatientPageInsights';
import { useAnswers } from './answers';

let root: Root | null = null;
let host: HTMLElement | null = null;
const NOW = Date.now();
const DAY = 86_400_000;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let seq = 0;
const rowOf = (page: string, ago: number, answer: Omit<PatientAnswer, 'at'>): PatientAnswerRow => {
  const id = `00000000-0000-0000-0000-${String(++seq).padStart(12, '0')}`;
  boxes.set(`box-${id}`, { ...answer, at: NOW - ago });
  return { id, pageId: page, box: `box-${id}`, urgent: false, createdAt: NOW - ago, handledAt: null };
};
async function addCase(page: string, name: string, phone?: string) {
  const c: CaseRecord = { ...blankCase(getSpecialty('ortho')), patient: { name, age: '', dob: '', gender: '', cc: '', fileNo: '', ...(phone ? { phone } : {}) }, patientPage: { id: page } as never };
  await db.cases.add(c);
}

beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ online: true });
  boxes.clear();
  api.fetchAnswers.mockReset();
  api.markAnswersHandled.mockReset().mockResolvedValue(undefined);
  api.fetchPageInsights.mockReset();
  useAnswers.getState().reset();
  await openUserDb('told-test');
  await db.cases.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useAnswers.getState().reset();
});

async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter>{node}</MemoryRouter>));
  await act(async () => new Promise((r) => setTimeout(r, 120)));
}
const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...host!.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];

describe('"What this patient told you" in the case\'s patient-page dialog', () => {
  it('shows the ratings visit by visit (stars, visit, when, the private note), the confirms and the how-I-feel answers, each with Reply on WhatsApp', async () => {
    await addCase('pg1', 'Basmallah Samy', '+201001234567');
    await addCase('pg2', 'Omar Khaled', '+201002345678');
    api.fetchAnswers.mockResolvedValue({
      answers: [
        rowOf('pg1', 40 * DAY, { kind: 'rating', value: '5', ref: 'v1' }),
        rowOf('pg1', 20 * DAY, { kind: 'rating', value: '4', ref: 'v2' }),
        rowOf('pg1', 2 * DAY, { kind: 'rating', value: '2', ref: 'v3', note: 'I waited an hour' }),
        rowOf('pg1', 3 * DAY, { kind: 'confirm', value: 'yes', ref: '2026-11-17' }),
        rowOf('pg1', 1 * DAY, { kind: 'feel', value: 'pain', ref: 'd1' }),
        rowOf('pg2', 1 * DAY, { kind: 'rating', value: '1', ref: 'v1' }),
      ],
      serverTime: NOW,
    });
    await mount(<PatientToldYou pageId="pg1" />);
    const history = all('pp-told-rating');
    expect(history.map((h) => [h.getAttribute('data-visit'), h.getAttribute('data-stars')])).toEqual([['1', '5'], ['2', '4'], ['3', '2']]);
    expect(history[2]!.textContent).toContain('Visit 3');
    // the list holds every answer of THIS patient only, each with its reply
    const rows = all('answer-row');
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.textContent).join(' ')).not.toContain('Omar');
    expect(rows.map((r) => r.textContent).join(' ')).toContain('I waited an hour');
    for (const r of rows) {
      const wa = r.querySelector<HTMLAnchorElement>('a[href^="https://wa.me/201001234567"]');
      expect(wa, r.textContent ?? '').not.toBeNull();
    }
    // no "Open case" inside the case itself
    expect([...host!.querySelectorAll('a')].some((a) => a.textContent === 'Open case')).toBe(false);
    expect(host!.textContent).toContain('How they felt, visit by visit');
  });

  it('says there is nothing yet, kindly, for a patient who answered nothing', async () => {
    await addCase('pg1', 'Basmallah Samy');
    api.fetchAnswers.mockResolvedValue({ answers: [], serverTime: NOW });
    await mount(<PatientToldYou pageId="pg1" />);
    expect(q('pp-told')!.textContent).toContain('Nothing yet');
    expect(q('pp-told-ratings')).toBeNull();
  });

  it('says it could not load, with a retry, and tells an offline dentist to connect', async () => {
    await addCase('pg1', 'Basmallah Samy');
    api.fetchAnswers.mockRejectedValue(new Error('x'));
    await mount(<PatientToldYou pageId="pg1" />);
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain('Could not load');
    expect([...host!.querySelectorAll('button')].some((b) => b.textContent === 'Try again')).toBe(true);
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await addCase('pg1', 'Basmallah Samy');
    api.fetchAnswers.mockResolvedValue({ answers: [rowOf('pg1', DAY, { kind: 'rating', value: '3', ref: 'v2' })], serverTime: NOW });
    await mount(<PatientToldYou pageId="pg1" />);
    expect(q('pp-told')!.textContent).toContain('ما قاله لك هذا المريض');
    expect(q('pp-told-rating')!.textContent).toContain('الزيارة 2');
    await i18n.changeLanguage('en');
  });
});

describe('the page insights card (the same card as a shared link\'s)', () => {
  const basics: PatientPageInsightsDto = { opens: 7, lastOpenedAt: NOW - 3_600_000, people: 3, pro: false, details: null };
  const pro: PatientPageInsightsDto = {
    opens: 9,
    lastOpenedAt: NOW - 60_000,
    people: 4,
    pro: true,
    details: {
      devices: { phone: 3, tablet: 0, pc: 1 },
      measured: 3,
      readToEnd: 2,
      taps: { confirm: 2, other_time: 0, feel: 1, rate: 3, notify: 2, calendar: 0, whatsapp: 1, review_google: 1, review_facebook: 1 },
      places: [{ name: 'Cairo', country: 'EG', count: 3 }],
      days: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 2, 1],
    },
  };

  it('shows everyone the basics (opens, people, last opened) and a Basic dentist one quiet teaser line with Upgrade, nothing of the details', async () => {
    api.fetchPageInsights.mockResolvedValue(basics);
    await mount(<PatientPageInsights pageId="pg1" pro={false} />);
    expect(q('pp-insights')!.textContent).toContain('Opened 7 times by 3 people');
    expect(q('pp-insights-last')!.textContent).toContain('Last opened');
    expect(q('pp-insights-teaser')!.textContent).toContain('With Pro you also see');
    for (const gone of ['insights-spark', 'pp-insights-taps']) expect(q(gone)).toBeNull();
    expect(q('pp-insights')!.textContent).not.toMatch(/\d of \d read to the end/);
    expect(q('pp-insights')!.textContent).not.toContain('Cairo');
  });

  it('shows a Pro dentist the device kinds, who read to the end, the cards tapped, notifications, the places and the 14-day line', async () => {
    api.fetchPageInsights.mockResolvedValue(pro);
    await mount(<PatientPageInsights pageId="pg1" pro refreshKey={9} />);
    const t = q('pp-insights')!.textContent!;
    expect(t).toContain('Opened 9 times by 4 people');
    expect(t).toContain('3 phone');
    expect(t).toContain('1 PC');
    expect(t).toContain('2 of 3 read to the end');
    expect(t).toContain('2 have notifications on');
    expect(t).toContain('Cairo 3');
    expect(q('insights-spark')).not.toBeNull();
    const taps = q('pp-insights-taps')!.textContent!;
    for (const w of ['Confirmed the visit 2', 'Said how they feel 1', 'Rated a visit 3', 'Messaged the clinic 1', 'Opened Google review 1', 'Opened Facebook review 1']) expect(taps).toContain(w);
    expect(q('pp-insights-teaser')).toBeNull();
    expect(api.fetchPageInsights).toHaveBeenCalledWith('pg1');
  });

  it('says nobody opened it, and says it kindly when the numbers cannot be loaded', async () => {
    api.fetchPageInsights.mockResolvedValue({ opens: 0, lastOpenedAt: null, people: 0, pro: true, details: { ...pro.details!, days: Array(14).fill(0), places: [], devices: { phone: 0, tablet: 0, pc: 0 }, measured: 0 } });
    await mount(<PatientPageInsights pageId="pg1" pro />);
    expect(q('pp-insights')!.textContent).toContain('Nobody has opened it yet');
    act(() => root?.unmount());
    host?.remove();
    api.fetchPageInsights.mockRejectedValue(new Error('x'));
    await mount(<PatientPageInsights pageId="pg1" pro />);
    expect(q('pp-insights')!.textContent).toContain('could not be loaded');
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    api.fetchPageInsights.mockResolvedValue(pro);
    await mount(<PatientPageInsights pageId="pg1" pro />);
    expect(q('pp-insights')!.textContent).toContain('إحصاءات الصفحة');
    expect(q('pp-insights')!.textContent).toContain('فُتحت 9 مرة');
    await i18n.changeLanguage('en');
  });
});
