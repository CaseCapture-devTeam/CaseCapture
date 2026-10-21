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

const api = vi.hoisted(() => ({ fetchAnswers: vi.fn(), markAnswersHandled: vi.fn() }));
vi.mock('./api', () => api);
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: toasts.toast }));
const boxes = vi.hoisted(() => new Map<string, unknown>());
vi.mock('./answerBox', () => ({ openAnswer: vi.fn(async (box: string) => boxes.get(box) ?? null) }));

import { PatientAnswers, visitDateLabel } from './PatientAnswers';
import { buildAnswerViews, groupOf, loadEntries, patientLabel, useAnswers, type AnswerEntry } from './answers';

let root: Root | null = null;
let host: HTMLElement | null = null;
const MIN = 60_000;
const NOW = Date.now();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
const realMatchMedia = window.matchMedia;
function mockWidth(phone: boolean) {
  window.matchMedia = ((q: string) => ({ matches: phone ? /max-width/.test(q) : q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
}

let seq = 0;
interface Spec {
  page: string;
  answer: Omit<PatientAnswer, 'at'>;
  ago: number;
  handled?: boolean;
  id?: string;
}
const rowsOf = (specs: Spec[]): PatientAnswerRow[] =>
  specs.map((s) => {
    const id = s.id ?? `00000000-0000-0000-0000-${String(++seq).padStart(12, '0')}`;
    const box = `box-${id}`;
    boxes.set(box, { ...s.answer, at: NOW - s.ago });
    return { id, pageId: s.page, box, urgent: s.answer.kind === 'feel' && s.answer.value === 'call', createdAt: NOW - s.ago, handledAt: s.handled ? NOW : null };
  });

async function addCase(page: string, name: string, specialty = 'ortho', phone?: string) {
  const c: CaseRecord = { ...blankCase(getSpecialty(specialty)), patient: { name, age: '', dob: '', gender: '', cc: '', fileNo: '', ...(phone ? { phone } : {}) }, patientPage: { id: page } as never };
  await db.cases.add(c);
  return c;
}

beforeEach(async () => {
  await i18n.changeLanguage('en');
  mockWidth(false);
  useSession.setState({ online: true });
  localStorage.clear();
  boxes.clear();
  api.fetchAnswers.mockReset();
  api.markAnswersHandled.mockReset().mockResolvedValue(undefined);
  useAnswers.getState().reset();
  await openUserDb('answers-test');
  await db.cases.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  useAnswers.getState().reset();
});

async function mount(rows: PatientAnswerRow[]) {
  api.fetchAnswers.mockResolvedValue({ answers: rows, serverTime: NOW });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><PatientAnswers /></MemoryRouter>));
  for (let i = 0; i < 40 && !host.querySelector('[data-testid="patient-answers"]'); i++) await act(async () => new Promise((r) => setTimeout(r, 25)));
}
const rowEls = () => [...host!.querySelectorAll<HTMLElement>('[data-testid="answer-row"]')];
const names = () => rowEls().map((r) => r.querySelector('p span')!.textContent);
const filterBtn = (f: string) => host!.querySelector<HTMLButtonElement>(`[data-filter="${f}"]`)!;
const btn = (re: RegExp, within: ParentNode = host!) => [...within.querySelectorAll('button')].find((b) => re.test(b.textContent ?? ''))!;
const waLink = (row: HTMLElement) => row.querySelector<HTMLAnchorElement>('a[href^="https://wa.me/"]');

describe('building the rows', () => {
  const c = (name: string, phone?: string) => ({ id: 'c1', specialty: 'ortho', patient: { name, age: '', dob: '', gender: '', cc: '', fileNo: '', ...(phone ? { phone } : {}) } });
  const e = (id: string, ago: number, answer: Omit<PatientAnswer, 'at'>, over: Partial<AnswerEntry['row']> = {}, page = 'pg1'): AnswerEntry => ({
    row: { id, pageId: page, createdAt: NOW - ago, handledAt: null, ...over },
    answer: { ...answer, at: NOW - ago },
    c: c('Nour Ahmed'),
  });

  it('writes the patient as first name and the last initial', () => {
    expect(patientLabel('Nour Ahmed')).toEqual({ label: 'Nour A.', first: 'Nour' });
    expect(patientLabel('  Omar  Khaled  Samy ')).toEqual({ label: 'Omar S.', first: 'Omar' });
    expect(patientLabel('Mona')).toEqual({ label: 'Mona', first: 'Mona' });
    expect(patientLabel('نور أحمد')).toEqual({ label: 'نور أ.', first: 'نور' });
    expect(patientLabel('')).toEqual({ label: '', first: '' });
  });

  it('groups the kinds', () => {
    expect(groupOf('feel', 'call')).toBe('call');
    expect(groupOf('feel', 'pain')).toBe('pain');
    expect(groupOf('feel', 'fine')).toBe('other');
    expect(['confirm', 'other_time', 'late'].map((k) => groupOf(k as never, 'x'))).toEqual(['visit', 'visit', 'visit']);
    expect(groupOf('rating', '5')).toBe('rating');
  });

  it('puts "Please call me" first, then the newest', () => {
    const views = buildAnswerViews([
      e('a', 5 * MIN, { kind: 'confirm', value: 'yes', ref: '2026-11-17' }),
      e('b', 3 * MIN, { kind: 'feel', value: 'pain', ref: 'd1' }, {}, 'pg2'),
      e('c', 90 * MIN, { kind: 'feel', value: 'call', ref: 'd1' }, {}, 'pg3'),
    ]);
    expect(views.map((v) => v.id)).toEqual(['c', 'b', 'a']);
  });

  it('keeps only the newest answer per page, kind and ref, and marks the older ones done together', () => {
    const views = buildAnswerViews([
      e('old', 60 * MIN, { kind: 'rating', value: '2', ref: '1700000000000' }),
      e('new', 5 * MIN, { kind: 'rating', value: '2', ref: '1700000000000', note: 'I waited a long time' }),
      e('conf', 10 * MIN, { kind: 'confirm', value: 'yes', ref: '2026-11-17' }),
      e('conf2', 20 * MIN, { kind: 'confirm', value: 'yes', ref: '2026-11-24' }),
    ]);
    expect(views).toHaveLength(3);
    const rating = views.find((v) => v.kind === 'rating')!;
    expect(rating.id).toBe('new');
    expect(rating.ids.sort()).toEqual(['new', 'old']);
    expect(rating.note).toBe('I waited a long time');
    expect(rating.rating).toBe(2);
  });

  it('a "review" answer is not a row: it adds "sent to Google" to the rating of the same page and ref', () => {
    const views = buildAnswerViews([
      e('r', 10 * MIN, { kind: 'rating', value: '5', ref: '1700' }),
      e('g', 9 * MIN, { kind: 'review', value: 'sent', ref: '1700' }),
      e('r2', 8 * MIN, { kind: 'rating', value: '4', ref: '1800' }),
      e('g2', 7 * MIN, { kind: 'review', value: 'sent', ref: '1999' }),
    ]);
    expect(views.map((v) => v.id)).toEqual(['r2', 'r']);
    expect(views.find((v) => v.id === 'r')).toMatchObject({ sentToReview: true, ids: ['r', 'g'] });
    expect(views.find((v) => v.id === 'r2')!.sentToReview).toBe(false);
  });

  it('the newest row decides whether it is done; a pending done-mark counts too', () => {
    const entries = [e('x', 5 * MIN, { kind: 'confirm', value: 'yes' }, { handledAt: NOW })];
    expect(buildAnswerViews(entries)[0]!.handled).toBe(true);
    expect(buildAnswerViews(entries, new Map([['x', false]]))[0]!.handled).toBe(false);
  });

  it('formats the visit date in the dentist\'s language, with Western digits', () => {
    expect(visitDateLabel('2026-11-17', 'en')).toBe('Tuesday 17 November');
    expect(visitDateLabel('2026-11-17', 'ar')).toMatch(/17/);
    expect(visitDateLabel('d1', 'en')).toBeNull();
    expect(visitDateLabel(undefined, 'en')).toBeNull();
  });

  it('skips rows whose case is not on this device or that cannot be opened', async () => {
    await addCase('mine00000000000', 'Nour Ahmed');
    const rows = rowsOf([
      { page: 'mine00000000000', answer: { kind: 'confirm', value: 'yes' }, ago: MIN },
      { page: 'else00000000000', answer: { kind: 'confirm', value: 'yes' }, ago: MIN },
    ]);
    rows.push({ id: '00000000-0000-0000-0000-999999999999', pageId: 'mine00000000000', box: 'unopenable', urgent: false, createdAt: NOW, handledAt: null });
    const entries = await loadEntries(rows);
    expect(entries.map((x) => x.row.pageId)).toEqual(['mine00000000000']);
  });
});

describe('the list at the top of Cases', () => {
  const PHONE = '01001234567';
  async function six() {
    await addCase('pageNOUR0000000', 'Nour Ahmed', 'endo', PHONE);
    await addCase('pageOMAR0000000', 'Omar Khaled', 'ortho', PHONE);
    await addCase('pageLAILA000000', 'Laila Samy', 'ortho', PHONE);
    await addCase('pageKARIM000000', 'Karim Mostafa', 'implant');
    await addCase('pageMONA0000000', 'Mona Rashed', 'ortho', PHONE);
    await addCase('pageHANA0000000', 'Hana Tarek', 'endo', PHONE);
    return rowsOf([
      { page: 'pageHANA0000000', answer: { kind: 'rating', value: '2', ref: '1', note: 'I waited a long time' }, ago: 26 * 60 * MIN },
      { page: 'pageMONA0000000', answer: { kind: 'rating', value: '5', ref: '1' }, ago: 25 * 60 * MIN },
      { page: 'pageMONA0000000', answer: { kind: 'review', value: 'sent', ref: '1' }, ago: 25 * 60 * MIN - 1000 },
      { page: 'pageKARIM000000', answer: { kind: 'other_time', value: 'later', ref: '2026-11-02' }, ago: 5 * 60 * MIN },
      { page: 'pageLAILA000000', answer: { kind: 'confirm', value: 'yes', ref: '2026-11-17' }, ago: 3 * 60 * MIN },
      { page: 'pageOMAR0000000', answer: { kind: 'feel', value: 'pain', ref: 'd3' }, ago: 60 * MIN },
      { page: 'pageNOUR0000000', answer: { kind: 'feel', value: 'call', ref: 'd1' }, ago: 12 * MIN },
    ]);
  }

  it('shows nothing at all while there are no answers (and none ever came)', async () => {
    api.fetchAnswers.mockResolvedValue({ answers: [], serverTime: NOW });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<MemoryRouter><PatientAnswers /></MemoryRouter>));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(host.innerHTML).toBe('');
  });

  it('shows nothing when the server cannot be reached and the dentist never had answers (no error on every visit)', async () => {
    api.fetchAnswers.mockRejectedValue(new Error('offline'));
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<MemoryRouter><PatientAnswers /></MemoryRouter>));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(host.innerHTML).toBe('');
  });

  it('lists the answers, urgent first, with the header, the pill and the filter counts', async () => {
    await mount(await six());
    expect(host!.querySelector('h2')!.textContent).toBe('Patients’ answers');
    expect(host!.querySelector('[data-testid="answers-need-call"]')!.textContent).toBe('1 needs a call');
    expect(names()).toEqual(['Nour A.', 'Omar K.', 'Laila S.', 'Karim M.', 'Mona R.', 'Hana T.']);
    const count = (f: string) => filterBtn(f).textContent;
    expect(count('all')).toBe('All6');
    expect(count('call')).toBe('Please call me1');
    expect(count('visits')).toBe('Visits2');
    expect(count('ratings')).toBe('Ratings2');
    expect(host!.textContent).toContain('Patients see only their own page. Answers stay between the patient and you.');
    // Chips.
    const t = rowEls().map((r) => r.textContent);
    expect(t[0]).toContain('Please call me');
    expect(t[0]).toContain('Check-in after treatment · day 1');
    expect(t[1]).toContain('Some pain');
    expect(t[2]).toContain('Confirmed');
    expect(t[2]).toContain('Next visit Tuesday 17 November');
    expect(t[3]).toContain('Needs another time: later');
    expect(t[4]).toContain('5 of 5 · sent to Google reviews');
    expect(t[5]).toContain('2 of 5 · private note: “I waited a long time”');
    expect(t[0]).toContain('12 min ago');
    // The urgent row is tinted; a rating of 5 is not an extra row for the review.
    expect(rowEls()[0]!.className).toContain('bg-danger-soft');
  });

  it('filters by Please call me, Visits and Ratings', async () => {
    await mount(await six());
    await act(async () => filterBtn('call').click());
    expect(names()).toEqual(['Nour A.']);
    await act(async () => filterBtn('visits').click());
    expect(names()).toEqual(['Laila S.', 'Karim M.']);
    await act(async () => filterBtn('ratings').click());
    expect(names()).toEqual(['Mona R.', 'Hana T.']);
    await act(async () => filterBtn('all').click());
    expect(names()).toHaveLength(6);
    expect(filterBtn('ratings').getAttribute('aria-pressed')).toBe('false');
    expect(filterBtn('all').getAttribute('aria-pressed')).toBe('true');
  });

  it('opens the WhatsApp chat of the patient with a short message per kind, in the dentist\'s language', async () => {
    await mount(await six());
    const hrefOf = (i: number) => new URL(waLink(rowEls()[i]!)!.href);
    const text = (i: number) => hrefOf(i).searchParams.get('text');
    expect(hrefOf(0).pathname).toBe('/201001234567');
    expect(waLink(rowEls()[0]!)!.textContent).toBe('Call on WhatsApp');
    expect(text(0)).toBe('Hello Nour, I saw your message. I am calling you now.');
    expect(waLink(rowEls()[1]!)!.textContent).toBe('Call on WhatsApp'); // some pain is an early warning, looked after like a call
    expect(text(1)).toContain('I am sorry you have some pain');
    expect(text(2)).toContain('thank you for confirming your visit');
    expect(waLink(rowEls()[4]!)!.textContent).toBe('Say thank you');
    expect(text(4)).toContain('thank you for your kind rating');
    expect(waLink(rowEls()[5]!)!.textContent).toBe('Call on WhatsApp'); // a low rating is an early warning
    expect(text(5)).toContain('I am sorry the visit was not as good as it should be');
    expect(waLink(rowEls()[0]!)!.target).toBe('_blank');
    expect(waLink(rowEls()[0]!)!.rel).toContain('noopener');
  });

  it('a patient with no phone gets a hint that leads to the case instead of the WhatsApp button', async () => {
    await mount(await six());
    const karim = rowEls()[3]!;
    expect(waLink(karim)).toBeNull();
    const hint = [...karim.querySelectorAll('a')].find((a) => a.textContent === 'Add the patient’s phone in the case')!;
    expect(hint.getAttribute('href')).toMatch(/^\/cases\/./);
    expect([...karim.querySelectorAll('a')].some((a) => a.textContent === 'Open case')).toBe(true);
  });

  it('Open case leads to the case', async () => {
    const rows = await six();
    await mount(rows);
    const open = [...rowEls()[0]!.querySelectorAll('a')].find((a) => a.textContent === 'Open case')!;
    expect(open.getAttribute('href')).toMatch(/^\/cases\//);
  });

  it('Done marks every stored row of that answer, hides it, and "Show done" brings it back with Undo', async () => {
    await mount(await six());
    const mona = rowEls()[4]!;
    await act(async () => btn(/^Done$/, mona).click());
    expect(api.markAnswersHandled).toHaveBeenCalledTimes(1);
    const [ids, handled] = api.markAnswersHandled.mock.calls[0]!;
    expect(handled).toBe(true);
    expect(ids).toHaveLength(2); // the 5 stars and the "sent to Google" row
    expect(names()).toEqual(['Nour A.', 'Omar K.', 'Laila S.', 'Karim M.', 'Hana T.']);
    expect(filterBtn('all').textContent).toBe('All5');
    await act(async () => btn(/^Show done$/).click());
    expect(names()).toHaveLength(6);
    const back = rowEls().find((r) => r.textContent!.includes('Mona R.'))!;
    expect(back.dataset.handled).toBe('true');
    await act(async () => btn(/^Undo$/, back).click());
    expect(api.markAnswersHandled).toHaveBeenLastCalledWith(ids, false);
  });

  it('puts the row back and says so when Done could not be saved', async () => {
    api.markAnswersHandled.mockRejectedValue(new Error('offline'));
    await mount(await six());
    await act(async () => btn(/^Done$/, rowEls()[0]!).click());
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(names()[0]).toBe('Nour A.');
    expect(toasts.toast).toHaveBeenCalledWith('Could not save that. Try again.', { tone: 'error' });
  });

  it('the red pill and the count follow Done; an all-done list says so', async () => {
    await mount(await six());
    await act(async () => btn(/^Done$/, rowEls()[0]!).click());
    expect(host!.querySelector('[data-testid="answers-need-call"]')).toBeNull();
    for (let i = 0; i < 5; i++) await act(async () => btn(/^Done$/, rowEls()[0]!).click());
    expect(rowEls()).toHaveLength(0);
    expect(host!.textContent).toContain('Every answer is done.');
  });

  it('shows six rows and a Show more button for the rest', async () => {
    const pages = Array.from({ length: 9 }, (_, i) => `pageMANY${String(i).padStart(7, '0')}`);
    for (const [i, p] of pages.entries()) await addCase(p, `Patient${i} Test`, 'ortho', PHONE);
    await mount(rowsOf(pages.map((page, i) => ({ page, answer: { kind: 'confirm', value: 'yes', ref: '2026-11-17' } as const, ago: (i + 1) * MIN }))));
    expect(rowEls()).toHaveLength(6);
    expect(btn(/^Show more$/)).toBeTruthy();
    await act(async () => btn(/^Show more$/).click());
    expect(rowEls()).toHaveLength(9);
    expect(host!.textContent).not.toContain('Show more');
    // Changing the filter starts again at six.
    await act(async () => filterBtn('call').click());
    expect(rowEls()).toHaveLength(0);
  });

  it('every button is a 44 px target on a touch screen, and rows stack with full-width buttons on a phone', async () => {
    mockWidth(true);
    await mount(await six());
    const row = rowEls()[1]!;
    // the row answers to its own box (a container query), never to the screen: it stacks in a narrow dialog and sits in one line in a wide card
    expect(row.className).toContain('@container');
    expect(row.className).not.toMatch(/(^|\s)sm:flex-row/);
    expect(row.firstElementChild!.className).toContain('flex-col');
    expect(row.firstElementChild!.className).toContain('@3xl:flex-row');
    for (const b of row.querySelectorAll('a, button')) expect(b.className).toMatch(/pointer-coarse:h-11|min-h-11/);
    for (const f of host!.querySelectorAll('[data-filter]')) expect(f.className).toContain('pointer-coarse:h-11');
  });

  it('is in Arabic: words, plural, the visit date and the WhatsApp message', async () => {
    await i18n.changeLanguage('ar');
    await mount(await six());
    expect(host!.querySelector('h2')!.textContent).toBe('ردود المرضى');
    expect(host!.querySelector('[data-testid="answers-need-call"]')!.textContent).toBe('مريض واحد يحتاج اتصالًا');
    expect(filterBtn('call').textContent).toContain('اتصل بي');
    expect(rowEls()[0]!.textContent).toContain('سؤال بعد العلاج · اليوم 1');
    expect(waLink(rowEls()[0]!)!.textContent).toBe('اتصل في واتساب');
    expect(new URL(waLink(rowEls()[0]!)!.href).searchParams.get('text')).toBe('مرحبًا Nour، وصلتني رسالتك. أتصل بك الآن.');
    expect(rowEls()[5]!.textContent).toContain('2 من 5');
    expect(btn(/^تم$/, rowEls()[0]!)).toBeTruthy();
    await i18n.changeLanguage('en');
  });

  it('has no physical left/right spacing classes (RTL safe)', async () => {
    await mount(await six());
    expect(host!.innerHTML).not.toMatch(/class="[^"]*(?:\b(?:ml|mr|pl|pr)-\d|\btext-(?:left|right)\b)/);
  });
});
