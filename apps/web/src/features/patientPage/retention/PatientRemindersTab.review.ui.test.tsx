import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATIENT_REMINDERS_DEFAULT, isFacebookReviewLink, patientRemindersSchema } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, getSpecialty, useSettings } from '@/app/stores';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { blankCase } from '@/features/cases/repo';
import { deriveJourney, markKey } from '@/features/cases/journey';
import SettingsPage from '@/features/settings/SettingsPage';
import { normalizeReminders } from './prefs';
import { usePatientEngine } from './engine';

vi.mock('@/features/auth/AccountTab', () => ({ AccountTab: () => <p>account section</p> }));
vi.mock('@/features/support/SupportCard', () => ({ SupportCard: () => <p>support</p> }));
vi.mock('@/features/issues/ReportProblem', () => ({ ReportProblemCard: () => null }));
vi.mock('@/features/drive/DriveCard', () => ({ DriveCard: () => <p>drive</p> }));

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
const setPlan = (pro: boolean) => useSession.setState({ licence: { plan: { id: pro ? 'pro' : 'basic', name: pro ? 'Pro' : 'Basic', billing: 'monthly' } } } as never);
beforeEach(async () => {
  await i18n.changeLanguage('en');
  localStorage.clear();
  useSettings.setState({ ...DEFAULT_SETTINGS, patientReminders: structuredClone(PATIENT_REMINDERS_DEFAULT), loaded: true });
  usePatientEngine.getState().reset();
  await openUserDb('reminders-review-test');
  await db.cases.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
});

async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/settings/reminders']}>
        <Routes>
          <Route path="/settings/:tab?" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 120)));
}
const q = <T extends Element = HTMLElement>(sel: string): T => host!.querySelector<T>(sel)!;
const prefs = () => useSettings.getState().patientReminders;
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const blur = async (el: HTMLElement) =>
  act(async () => {
    el.focus();
    el.blur();
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });

describe('the Facebook review link', () => {
  it('accepts an https address on facebook.com / fb.com (www, m and other subdomains too), empty, and nothing else', () => {
    for (const ok of ['', 'https://facebook.com/clinic/reviews', 'https://www.facebook.com/dr-yousef/reviews', 'https://m.facebook.com/dr.yousef', 'https://fb.com/clinic', 'https://web.fb.com/clinic']) expect(isFacebookReviewLink(ok), ok).toBe(true);
    for (const bad of ['http://facebook.com/clinic', 'https://notfacebook.com/clinic', 'https://facebook.com.evil.example/x', 'https://evil.example/facebook.com', 'facebook.com/clinic', 'https://g.page/r/abc/review', 'https://facebook.com/a b', 'javascript:alert(1)'])
      expect(isFacebookReviewLink(bad), bad).toBe(false);
    expect(patientRemindersSchema.safeParse({ ...PATIENT_REMINDERS_DEFAULT, reviewFb: 'https://evil.example/x' }).success).toBe(false);
    expect(patientRemindersSchema.safeParse({ ...PATIENT_REMINDERS_DEFAULT, reviewFb: 'https://www.facebook.com/x/reviews' }).success).toBe(true);
    // an older copy of the choices (no Facebook link) is still valid
    const { reviewFb: _drop, ...older } = PATIENT_REMINDERS_DEFAULT;
    void _drop;
    expect(patientRemindersSchema.safeParse(older).success).toBe(true);
    expect(normalizeReminders(older).reviewFb).toBe('');
    expect(normalizeReminders({ ...older, reviewFb: 'https://evil.example' }).reviewFb).toBe('');
    expect(normalizeReminders({ ...older, reviewFb: 'https://fb.com/clinic' }).reviewFb).toBe('https://fb.com/clinic');
  });
});

describe('Settings -> Patient reminders: the review links', () => {
  it('a Pro dentist saves a Google and a Facebook link (trimmed); a link on another site or http is refused with a message', async () => {
    setPlan(true);
    await mount();
    expect(q('#reminders-review-fb')).not.toBeNull();
    expect(host!.querySelector('[data-testid="reminders-review-missed"]')).toBeNull();
    expect(q<HTMLInputElement>('#reminders-review-fb').readOnly).toBe(false);
    const fb = q<HTMLInputElement>('#reminders-review-fb');
    await type(fb, '  https://www.facebook.com/dr-yousef/reviews  ');
    await blur(fb);
    expect(prefs().reviewFb).toBe('https://www.facebook.com/dr-yousef/reviews');
    await type(fb, 'https://evil.example/facebook');
    expect(fb.getAttribute('aria-invalid')).toBe('true');
    expect(q('#reminders-review-fb-error').textContent).toBe('Use a link on facebook.com or fb.com that starts with https://');
    await blur(fb);
    expect(prefs().reviewFb).toBe('https://www.facebook.com/dr-yousef/reviews');
    // emptied = removed
    await type(fb, '');
    await blur(fb);
    expect(prefs().reviewFb).toBe('');
    // the hint no longer promises that only happy patients are sent to a public review
    expect(host!.textContent).not.toContain('4 or 5 stars');
    expect(host!.textContent).toContain('whatever their private ratings were');
  });

  async function twoCases() {
    // two cases with a live page: one finished this month, one not finished
    const sp = getSpecialty('ortho');
    const done = { ...blankCase(sp), patientPage: { id: 'pg1' } as never, steps: { '0': [{ text: 'Bond upper', hl: false }], '1': [], '2': [] } };
    const open = { ...blankCase(sp), patientPage: { id: 'pg2' } as never, steps: { '0': [{ text: 'Bond upper', hl: false }], '1': [], '2': [] } };
    await db.cases.add(done);
    await db.cases.add(open);
    const stage = deriveJourney(done, sp).stages.find((st) => st.steps.some((x) => x.text === 'Bond upper'))!;
    await db.cases.update(done.id, { journey: { v: 1, marks: { [markKey(stage.id, 'Bond upper')]: { s: 'done', at: Date.now() - 1000 } } } as never });
  }
  const engine = (free: number, pageIds: string[]) => usePatientEngine.setState({ status: 'ready', serverPro: false, free, pageIds });

  it('with no free case at all (owner sets 0) a Basic dentist sees both fields read only with the Pro badge, can change nothing, and the locked card says what Pro would do for the patients who finished, with Upgrade', async () => {
    setPlan(false);
    engine(0, []);
    await twoCases();
    await mount();
    for (const id of ['#reminders-review', '#reminders-review-fb']) {
      const input = q<HTMLInputElement>(id);
      expect(input.readOnly).toBe(true);
      await type(input, 'https://facebook.com/x');
      await blur(input);
    }
    expect(prefs().reviewFb ?? '').toBe('');
    expect(prefs().review).toBe('');
    const badges = [...host!.querySelectorAll('span')].filter((s) => s.textContent === 'Pro');
    expect(badges.length).toBeGreaterThanOrEqual(2);
    const lock = host!.querySelector('[data-testid="reminders-lock"]')!;
    expect(lock.textContent).toContain('This is part of Pro');
    expect(lock.textContent).toContain('1 patient finished this month: Pro would invite them to review you.');
    expect(lock.textContent).toContain('Patients can always rate their visits');
    expect(host!.querySelector('[data-testid="reminders-lock-upgrade"]')!.getAttribute('href')).toBe('/subscription');
  });

  it('while a free case is left the fields are open, the meter says "Free: 1 of 3 cases" and there is no lock; when the 3 are used the card names the silent patients and asks for Pro', async () => {
    setPlan(false);
    engine(3, ['pg9']);
    await twoCases();
    await mount();
    expect(q<HTMLInputElement>('#reminders-review').readOnly).toBe(false);
    expect(q('[data-testid="reminders-meter"]').textContent).toContain('Free: 1 of 3 cases');
    expect(host!.querySelector('[data-testid="reminders-lock"]')).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    engine(3, ['pg7', 'pg8', 'pg9']);
    await mount();
    const lock = host!.querySelector('[data-testid="reminders-lock"]')!;
    expect(lock.textContent).toContain('Your 3 free cases are used');
    expect(lock.textContent).toContain('Reminders, check-ins after surgery, patient phone notifications and review buttons work on your first 3 cases');
    expect(q<HTMLInputElement>('#reminders-review').readOnly).toBe(false);
  });

  it('a Pro dentist sees the Pro mark and no lock', async () => {
    setPlan(true);
    await mount();
    expect(q('[data-testid="reminders-meter"]').getAttribute('data-pro')).toBe('1');
    expect(host!.querySelector('[data-testid="reminders-lock"]')).toBeNull();
  });

  it('says it with the gain when nobody finished this month, and in Arabic too', async () => {
    setPlan(false);
    engine(0, []);
    await mount();
    expect(host!.querySelector('[data-testid="reminders-lock"]')!.textContent).toContain('Pro reminds late patients for you');
    act(() => root?.unmount());
    host?.remove();
    await i18n.changeLanguage('ar');
    await mount();
    expect(host!.textContent).toContain('رابط تقييم صفحة فيسبوك');
    expect(host!.querySelector('[data-testid="reminders-lock"]')!.textContent).toContain('برو يذكّر المرضى المتأخرين');
  });
});
