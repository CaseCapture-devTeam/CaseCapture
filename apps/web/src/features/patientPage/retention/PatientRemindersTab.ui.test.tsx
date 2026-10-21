import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATIENT_REMINDERS_DEFAULT } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import SettingsPage from '@/features/settings/SettingsPage';
import { useSession } from '@/features/auth/session';

vi.mock('@/features/auth/AccountTab', () => ({ AccountTab: () => <p>account section</p> }));
vi.mock('@/features/support/SupportCard', () => ({ SupportCard: () => <p>support</p> }));
vi.mock('@/features/issues/ReportProblem', () => ({ ReportProblemCard: () => null }));
vi.mock('@/features/drive/DriveCard', () => ({ DriveCard: () => <p>drive</p> }));

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
const realMatchMedia = window.matchMedia;
function mockWidth(phone: boolean) {
  window.matchMedia = ((q: string) => ({ matches: phone ? /max-width/.test(q) : q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
}
beforeEach(async () => {
  useSession.setState({ licence: { plan: { id: 'pro', name: 'Pro', billing: 'monthly' } } } as never);
  await i18n.changeLanguage('en');
  localStorage.clear();
  useSettings.setState({ ...DEFAULT_SETTINGS, patientReminders: structuredClone(PATIENT_REMINDERS_DEFAULT), loaded: true });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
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
  await act(async () => new Promise((r) => setTimeout(r, 20)));
}

const prefs = () => useSettings.getState().patientReminders;
const q = <T extends Element = HTMLElement>(sel: string): T => host!.querySelector<T>(sel)!;
const sw = (id: string) => q<HTMLButtonElement>(`#${id}`);
const click = async (el: Element) => act(async () => (el as HTMLElement).click());
const row = (g: string) => q(`[data-testid="reminders-row-${g}"]`);
const stepBtn = (g: string, which: 'every' | 'after', dir: 'down' | 'up') => {
  const groups = row(g).querySelectorAll('[role="group"]');
  const group = groups[which === 'every' ? 0 : 1]!;
  return group.querySelectorAll('button')[dir === 'down' ? 0 : 1] as HTMLButtonElement;
};
const stepText = (g: string, which: 'every' | 'after') => row(g).querySelectorAll('[role="group"]')[which === 'every' ? 0 : 1]!.querySelector('[aria-live]')!.textContent;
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

describe('Settings > Patient reminders (desktop)', () => {
  beforeEach(() => mockWidth(false));

  it('shows both cards with the main switch, the five rows and the defaults', async () => {
    await mount();
    expect(host!.textContent).toContain('Patient reminders');
    expect(host!.textContent).toContain('Send reminders to my patients');
    expect(host!.textContent).toContain('How often, by specialty');
    for (const name of ['Orthodontics', 'Endodontics', 'Implants', 'Periodontics', 'General dentistry']) expect(host!.textContent).toContain(name);
    expect(host!.textContent).toContain('Braces and aligners');
    expect(host!.textContent).toContain('What your patients receive');
    for (const label of ['The day before a visit', 'Ask the patient to confirm the visit', 'Check-in after surgery', 'A gentle note when a visit is late', 'When treatment is finished']) expect(host!.textContent).toContain(label);
    expect(stepText('ortho', 'every')).toBe('4 weeks');
    expect(stepText('ortho', 'after')).toBe('5 weeks');
    expect(stepText('endo', 'every')).toBe('1 week');
    expect(sw('reminders-general-on').getAttribute('aria-checked')).toBe('false');
    expect(sw('reminders-ortho-on').getAttribute('aria-checked')).toBe('true');
    expect(sw('reminders-main').getAttribute('aria-checked')).toBe('true');
    // The sidebar has the tab, selected.
    expect([...host!.querySelectorAll('nav button')].some((b) => b.textContent === 'Patient reminders' && b.getAttribute('aria-current') === 'page')).toBe(true);
  });

  it('the steppers change the rhythm, are saved, and stop at the limits (1..52 and 1..60)', async () => {
    await mount();
    await click(stepBtn('ortho', 'every', 'up'));
    expect(prefs().rhythm.ortho.every).toBe(5);
    expect(stepText('ortho', 'every')).toBe('5 weeks');
    await click(stepBtn('ortho', 'after', 'down'));
    expect(prefs().rhythm.ortho.after).toBe(4);
    // The lower limit: the minus button is off at 1.
    expect(stepBtn('endo', 'every', 'down').disabled).toBe(true);
    await click(stepBtn('endo', 'every', 'down'));
    expect(prefs().rhythm.endo.every).toBe(1);
    // The upper limits.
    useSettings.getState().patch({ patientReminders: { ...prefs(), rhythm: { ...prefs().rhythm, perio: { every: 52, after: 60, on: true } } } });
    await act(async () => undefined);
    expect(stepBtn('perio', 'every', 'up').disabled).toBe(true);
    expect(stepBtn('perio', 'after', 'up').disabled).toBe(true);
    expect(stepText('perio', 'after')).toBe('60 weeks');
    // A step never touches the other rows.
    expect(prefs().rhythm.implant).toEqual(PATIENT_REMINDERS_DEFAULT.rhythm.implant);
  });

  it('every stepper button is a 44 px target', async () => {
    await mount();
    for (const b of row('ortho').querySelectorAll('[role="group"] button')) expect(b.className).toMatch(/h-11/);
    for (const b of row('ortho').querySelectorAll('[role="group"] button')) expect(b.className).toMatch(/w-11/);
  });

  it('the specialty switch and the message switches write the preference', async () => {
    await mount();
    await click(sw('reminders-general-on'));
    expect(prefs().rhythm.general.on).toBe(true);
    await click(sw('reminders-ortho-on'));
    expect(prefs().rhythm.ortho.on).toBe(false);
    for (const key of ['dayBefore', 'confirm', 'checkin', 'late', 'finished'] as const) {
      await click(sw(`reminders-msg-${key}`));
      expect(prefs().msgs[key]).toBe(false);
    }
    await click(sw('reminders-msg-late'));
    expect(prefs().msgs.late).toBe(true);
  });

  it('the time of day is chosen with Morning / Afternoon / Evening', async () => {
    await mount();
    const radios = [...host!.querySelectorAll('[role="radio"]')];
    expect(radios.map((r) => r.textContent)).toEqual(['Morning', 'Afternoon', 'Evening']);
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');
    await click(radios[2]!);
    expect(prefs().time).toBe('evening');
    expect(host!.textContent).toContain('Morning is 10 am, afternoon is 4 pm, evening is 7 pm, in your clinic time.');
  });

  it('the review link is saved when valid (trimmed), and refused with a message when it is not https', async () => {
    await mount();
    const input = q<HTMLInputElement>('#reminders-review');
    await type(input, '  https://g.page/r/dr-yousef/review  ');
    await blur(input);
    expect(prefs().review).toBe('https://g.page/r/dr-yousef/review');
    await type(input, 'http://insecure.example/review');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(host!.querySelector('#reminders-review-error')!.textContent).toBe('Use a link that starts with https://');
    await blur(input);
    expect(prefs().review).toBe('https://g.page/r/dr-yousef/review');
    await type(input, 'javascript:alert(1)');
    await blur(input);
    expect(prefs().review).toBe('https://g.page/r/dr-yousef/review');
    // Empty is allowed (no link).
    await type(input, '');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    await blur(input);
    expect(prefs().review).toBe('');
  });

  it('when the main switch is off, everything below is disabled and dimmed, and turning it on brings it back', async () => {
    await mount();
    await click(sw('reminders-main'));
    expect(prefs().on).toBe(false);
    const fieldsets = [...host!.querySelectorAll('fieldset')];
    expect(fieldsets).toHaveLength(2);
    for (const f of fieldsets) {
      expect(f.disabled).toBe(true);
      expect(f.className).toContain('opacity-55');
    }
    // A click on a disabled control changes nothing.
    await click(sw('reminders-msg-late'));
    await click(stepBtn('ortho', 'every', 'up'));
    expect(prefs().msgs.late).toBe(true);
    expect(prefs().rhythm.ortho.every).toBe(4);
    expect(q<HTMLInputElement>('#reminders-review').matches(':disabled')).toBe(true);
    expect(host!.textContent).toContain('Reminders are off.');
    await click(sw('reminders-main'));
    expect(prefs().on).toBe(true);
    expect(fieldsets.every((f) => !f.disabled)).toBe(true);
  });

  it('keeps the whole preference object valid after every change (what the account would accept)', async () => {
    await mount();
    await click(stepBtn('ortho', 'every', 'up'));
    await click(sw('reminders-msg-confirm'));
    const { patientRemindersSchema } = await import('@casecapture/shared');
    expect(patientRemindersSchema.safeParse(prefs()).success).toBe(true);
  });
});

describe('Settings > Patient reminders (phone)', () => {
  beforeEach(() => mockWidth(true));

  it('is a row in the Settings list between "What CaseCapture learned" and "Data & privacy", with its own hint', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () =>
      root!.render(
        <MemoryRouter initialEntries={['/settings']}>
          <Routes>
            <Route path="/settings/:tab?" element={<SettingsPage />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    const links = [...host.querySelectorAll('nav a')].map((a) => a.getAttribute('href'));
    expect(links.indexOf('/settings/reminders')).toBe(links.indexOf('/settings/learning') + 1);
    expect(links.indexOf('/settings/data')).toBe(links.indexOf('/settings/reminders') + 1);
    const a = host.querySelector('a[href="/settings/reminders"]')!;
    expect(a.textContent).toContain('Patient reminders');
    expect(a.textContent).toContain('When your patients are reminded, and what they receive');
  });

  it('stacks each specialty: the name with its switch, then the two steppers full width under their own labels', async () => {
    await mount();
    const r = row('ortho');
    expect(r.className).toContain('flex-col');
    const labels = [...r.querySelectorAll('span.\\@2xl\\:hidden')].map((s) => s.textContent);
    expect(labels).toEqual(['Visit every', 'Gentle reminder after']);
    for (const g of r.querySelectorAll('[role="group"]')) expect(g.className).toContain('w-full');
    // The header row of the table is for wide screens only.
    expect(host!.querySelector('.\\@2xl\\:grid.hidden')).not.toBeNull();
    await click(stepBtn('ortho', 'every', 'up'));
    expect(prefs().rhythm.ortho.every).toBe(5);
  });
});

describe('Settings > Patient reminders (Arabic)', () => {
  beforeEach(async () => {
    mockWidth(false);
    await i18n.changeLanguage('ar');
  });
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('is in Arabic, with the weeks in the right plural form and the link box left-to-right', async () => {
    await mount();
    expect(host!.textContent).toContain('تذكيرات المرضى');
    expect(host!.textContent).toContain('أرسل تذكيرات إلى مرضاي');
    expect(host!.textContent).toContain('تقويم الأسنان');
    expect(stepText('ortho', 'every')).toBe('4 أسابيع');
    expect(stepText('endo', 'every')).toBe('أسبوع');
    await click(stepBtn('endo', 'every', 'up'));
    expect(stepText('endo', 'every')).toBe('أسبوعان');
    expect(q<HTMLInputElement>('#reminders-review').getAttribute('dir')).toBe('ltr');
    expect([...host!.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).toEqual(['صباحًا', 'بعد الظهر', 'مساءً']);
  });

  it('uses logical spacing only (no left/right margins or padding)', async () => {
    await mount();
    const html = host!.querySelector('[data-testid="patient-reminders"]')!.innerHTML;
    expect(html).not.toMatch(/class="[^"]*\b(?:ml|mr|pl|pr)-\d/);
  });
});
