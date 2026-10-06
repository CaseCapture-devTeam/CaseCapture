import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DentistMatch } from '@casecapture/shared';
import i18n from '@/i18n';
import type { StageSpecialist } from '@/domain/types';
import { ApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { SpecialistField } from './SpecialistField';

const api = vi.hoisted(() => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));
vi.mock('@/features/specialist/api', () => api);
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/ui/overlays', async (original) => ({ ...(await original<typeof import('@/ui/overlays')>()), toast: toasts.toast }));

const SARA: DentistMatch = { id: 'u-sara', name: 'Dr Sara Hassan', specialty: 'endo', governorate: 'cairo' };
const OMAR: DentistMatch = { id: 'u-omar', name: 'Omar Saad', specialty: null, governorate: null };

const calls = { type: vi.fn(), pick: vi.fn(), clear: vi.fn(), invite: vi.fn(), notified: vi.fn() };

function Harness({ lang = 'en', start = '', picked = null }: { lang?: 'en' | 'ar'; start?: string; picked?: StageSpecialist | null }) {
  const [owner, setOwner] = useState(picked ? picked.name : start);
  const [specialist, setSpecialist] = useState<StageSpecialist | null>(picked);
  return (
    <SpecialistField
      owner={owner}
      specialist={specialist}
      stageTitle="Endodontics"
      me="Dr Mona"
      lang={lang}
      onType={(text) => {
        calls.type(text);
        setOwner(text);
        setSpecialist(null);
      }}
      onPick={(m) => {
        calls.pick(m);
        setOwner(m.name);
        setSpecialist({ userId: m.id, name: m.name, ...(m.specialty ? { specialty: m.specialty } : {}) });
      }}
      onClear={() => {
        calls.clear();
        setOwner('');
        setSpecialist(null);
      }}
      onInvite={calls.invite}
      onNotified={(info) => {
        calls.notified(info);
        setSpecialist((s) => (s && s.userId === info.userId ? { ...s, notifiedAt: info.at } : s));
      }}
    />
  );
}

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  vi.useFakeTimers();
  api.searchDentists.mockReset();
  api.searchDentists.mockResolvedValue([SARA, OMAR]);
  api.sendStageNotice.mockReset();
  api.sendStageNotice.mockResolvedValue(true);
  toasts.toast.mockReset();
  Object.values(calls).forEach((f) => f.mockReset());
  useSession.setState({ status: 'signedIn', online: true });
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useSession.setState({ status: 'signedOut', online: true });
  vi.useRealTimers();
});

async function show(props: { lang?: 'en' | 'ar'; start?: string; picked?: StageSpecialist | null } = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Harness {...props} />));
}
const input = () => host!.querySelector<HTMLInputElement>('input[role="combobox"]')!;
const listbox = () => host!.querySelector<HTMLElement>('[role="listbox"]');
const options = () => [...host!.querySelectorAll<HTMLElement>('[role="option"]')];
const status = () => host!.querySelector('[role="status"]')!.textContent;
const invite = () => host!.querySelector<HTMLAnchorElement>('a[data-invite]');
async function type(value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    set.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const key = (k: string) => act(async () => void input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
async function typeAndSearch(value: string) {
  await show();
  await act(async () => input().focus());
  await type(value);
  await wait(300);
}

describe('the Specialist combobox', () => {
  it('is a labelled ARIA combobox with the help line, closed until there is something to pick', async () => {
    await show();
    expect(host!.querySelector('label')!.textContent).toBe('Specialist');
    expect(input().getAttribute('role')).toBe('combobox');
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(input().getAttribute('aria-autocomplete')).toBe('list');
    expect(input().placeholder).toBe('You (leave empty)');
    expect(input().maxLength).toBe(60);
    expect(host!.textContent).toContain('Nothing is sent unless you tap Invite.');
    expect(input().getAttribute('aria-describedby')).toBeTruthy();
    expect(listbox()).toBeNull();
  });

  it('looks nobody up for fewer than 2 characters', async () => {
    await show();
    await type('S');
    await wait(1000);
    expect(api.searchDentists).not.toHaveBeenCalled();
    expect(listbox()).toBeNull();
    expect(calls.type).toHaveBeenLastCalledWith('S');
  });

  it('waits 300 ms after the last key, then asks once with the text', async () => {
    await show();
    await act(async () => input().focus());
    await type('Sa');
    await wait(200);
    await type('Sar');
    await wait(200);
    await type('Sara');
    await wait(299);
    expect(api.searchDentists).not.toHaveBeenCalled();
    await wait(1);
    expect(api.searchDentists).toHaveBeenCalledTimes(1);
    expect(api.searchDentists).toHaveBeenCalledWith('Sara');
  });

  it('lists "use as typed" first, then the colleagues with initials, specialty, governorate and the on-CaseCapture badge', async () => {
    await typeAndSearch('Sa');
    expect(input().getAttribute('aria-expanded')).toBe('true');
    expect(input().getAttribute('aria-controls')).toBe(listbox()!.id);
    const list = options();
    expect(list).toHaveLength(3);
    expect(list[0]!.textContent).toBe('Use “Sa” as typed');
    expect(list[1]!.textContent).toContain('Dr Sara Hassan');
    expect(list[1]!.textContent).toContain('Endodontics · Cairo');
    expect(list[1]!.textContent).toContain('On CaseCapture');
    expect(list[1]!.textContent).toContain('SH');
    expect(list[2]!.textContent).toContain('Omar Saad');
    expect(list[2]!.textContent).not.toContain('·');
    expect(status()).toBe('2 colleagues found');
  });

  it('typed text is kept as it is when it is not picked: no chip, the box still holds the text', async () => {
    await typeAndSearch('Sami');
    await key('Escape');
    expect(listbox()).toBeNull();
    expect(input().value).toBe('Sami');
    expect(host!.querySelector('[data-specialist-chip]')).toBeNull();
    expect(calls.pick).not.toHaveBeenCalled();
  });

  it('picking a colleague (click) shows a chip with their name and a clear button', async () => {
    await typeAndSearch('Sa');
    await act(async () => void options()[1]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
    expect(calls.pick).toHaveBeenCalledWith(SARA);
    const chip = host!.querySelector('[data-specialist-chip]')!;
    expect(chip.textContent).toContain('Dr Sara Hassan');
    expect(chip.textContent).toContain('Endodontics · On CaseCapture');
    expect(host!.querySelector('input[role="combobox"]')).toBeNull();
    expect(host!.querySelector('[data-invite]')).toBeNull();
    const clear = chip.querySelector('button')!;
    expect(clear.getAttribute('aria-label')).toBe('Remove Dr Sara Hassan as specialist');
  });

  it('the clear button gives the plain, empty box back and moves focus into it', async () => {
    await typeAndSearch('Sa');
    await act(async () => void options()[1]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
    await act(async () => void host!.querySelector<HTMLButtonElement>('[data-specialist-chip] button')!.click());
    await wait(20);
    expect(calls.clear).toHaveBeenCalledTimes(1);
    expect(host!.querySelector('[data-specialist-chip]')).toBeNull();
    expect(input().value).toBe('');
    expect(document.activeElement).toBe(input());
  });

  it('keyboard: arrows move through the options and set aria-activedescendant, Enter picks, Escape closes, Arrow reopens', async () => {
    await typeAndSearch('Sa');
    expect(input().getAttribute('aria-activedescendant')).toBeNull();
    await key('ArrowDown');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[0]!.id);
    expect(options()[0]!.getAttribute('aria-selected')).toBe('true');
    await key('ArrowDown');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[1]!.id);
    await key('ArrowDown');
    await key('ArrowDown');
    // wraps from the last back to the first
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[0]!.id);
    await key('ArrowUp');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[2]!.id);
    await key('Escape');
    expect(listbox()).toBeNull();
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(input().getAttribute('aria-activedescendant')).toBeNull();
    await key('ArrowDown');
    expect(listbox()).not.toBeNull();
    await key('ArrowDown');
    await key('Enter');
    expect(calls.pick).toHaveBeenCalledWith(SARA);
  });

  it('Enter on "use as typed" (or with nothing highlighted) only closes the list: nothing is picked', async () => {
    await typeAndSearch('Sa');
    await key('ArrowDown');
    await key('Enter');
    expect(calls.pick).not.toHaveBeenCalled();
    expect(listbox()).toBeNull();
    expect(input().value).toBe('Sa');
    await type('Sam');
    await wait(300);
    await key('Enter');
    expect(calls.pick).not.toHaveBeenCalled();
  });

  it('only the answer to the latest text is shown (a late answer to an older word is thrown away)', async () => {
    let first!: (v: DentistMatch[]) => void;
    api.searchDentists.mockImplementationOnce(() => new Promise<DentistMatch[]>((r) => (first = r)));
    api.searchDentists.mockImplementationOnce(() => Promise.resolve([OMAR]));
    await show();
    await type('Sa');
    await wait(300);
    await type('Om');
    await wait(300);
    expect(options().map((o) => o.textContent)).toEqual([expect.stringContaining('Use “Om” as typed'), expect.stringContaining('Omar Saad')]);
    await act(async () => first([SARA]));
    expect(options().map((o) => o.textContent).join('|')).not.toContain('Sara');
  });

  it('says "looking for colleagues" while the answer is on its way', async () => {
    api.searchDentists.mockImplementation(() => new Promise(() => undefined));
    await show();
    await act(async () => input().focus());
    await type('Sa');
    await wait(300);
    expect(listbox()!.textContent).toContain('Looking for colleagues…');
    expect(status()).toBe('Looking for colleagues…');
    expect(options()).toHaveLength(1);
  });

  it('nobody found, or an error: no list, the name stays as typed, and a quiet line says so for a screen reader', async () => {
    api.searchDentists.mockResolvedValueOnce([]);
    await typeAndSearch('Zed');
    expect(listbox()).toBeNull();
    expect(input().value).toBe('Zed');
    expect(status()).toBe('No colleague with that name on CaseCapture. The name stays as you typed it.');
    api.searchDentists.mockRejectedValueOnce(new Error('network'));
    await type('Zeda');
    await wait(300);
    expect(listbox()).toBeNull();
    expect(input().value).toBe('Zeda');
    expect(status()).toBe('Could not look for colleagues right now. The name stays as you typed it.');
  });

  it('offline (the device or the app says so): no look-up at all, plain text', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    await show();
    await type('Sara');
    await wait(1000);
    expect(api.searchDentists).not.toHaveBeenCalled();
    expect(listbox()).toBeNull();
    expect(status()).toBe('You are offline, so the name stays as you typed it.');
    expect(input().value).toBe('Sara');

    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    useSession.setState({ online: false });
    await type('Sarah');
    await wait(1000);
    expect(api.searchDentists).not.toHaveBeenCalled();
  });

  it('signed out: no look-up either', async () => {
    useSession.setState({ status: 'signedOut' });
    await show();
    await type('Sara');
    await wait(1000);
    expect(api.searchDentists).not.toHaveBeenCalled();
    expect(listbox()).toBeNull();
  });

  it('Invite appears next to a typed name and opens WhatsApp with the ready line (no patient data), and is counted on tap', async () => {
    await show({ start: 'Dr Karim' });
    const a = invite()!;
    expect(a.textContent).toBe('Invite');
    expect(a.getAttribute('aria-label')).toBe('Invite Dr Karim on WhatsApp');
    expect(a.target).toBe('_blank');
    expect(a.rel).toContain('noopener');
    const text = decodeURIComponent(a.href.split('?text=')[1]!);
    expect(a.href.startsWith('https://wa.me/?text=')).toBe(true);
    expect(text).toBe(`Dr Mona named you specialist for the Endodontics stage of a case on CaseCapture. Create your free account: ${window.location.origin}/register?src=invite_step`);
    await act(async () => void a.addEventListener('click', (e) => e.preventDefault()));
    await act(async () => void a.click());
    expect(calls.invite).toHaveBeenCalledTimes(1);
  });

  it('Invite is not shown for an empty box', async () => {
    await show();
    expect(invite()).toBeNull();
    await type('K');
    expect(invite()).not.toBeNull();
    await type('');
    expect(invite()).toBeNull();
  });

  it('Arabic and right-to-left: Arabic words, names of the specialty and governorate in Arabic, the Arabic invite line', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show({ lang: 'ar' });
    await act(async () => input().focus());
    await type('سا');
    await wait(300);
    expect(host!.querySelector('label')!.textContent).toBe('الأخصائي');
    expect(input().placeholder).toBe('أنت (اتركه فارغاً)');
    const list = options();
    expect(list[0]!.textContent).toBe('استخدم «سا» كما كُتب');
    expect(list[1]!.textContent).toContain('Dr Sara Hassan');
    expect(list[1]!.textContent).toContain('القاهرة');
    expect(list[1]!.textContent).toContain('على CaseCapture');
    const text = decodeURIComponent(invite()!.href.split('?text=')[1]!);
    expect(text).toBe(`د. Mona اختارك أخصائياً لمرحلة Endodontics في حالة على CaseCapture. أنشئ حسابك المجاني: ${window.location.origin}/register?src=invite_step`);
    // logical positions only: nothing in the field is placed with left/right
    expect(host!.innerHTML).not.toMatch(/\b(?:ml|mr|pl|pr|left|right)-\d/);
    expect(host!.innerHTML).not.toMatch(/text-(?:left|right)/);
  });
});

describe('Notify (a colleague picked from CaseCapture)', () => {
  const PICKED: StageSpecialist = { userId: 'u-sara', name: 'Dr Sara Hassan', specialty: 'endo' };
  const notifyBtn = () => host!.querySelector<HTMLButtonElement>('button[data-notify]');
  const notified = () => host!.querySelector<HTMLElement>('[data-notified]');
  const tap = () => act(async () => void notifyBtn()!.click());

  it('shows a Notify button with a bell beside the chip, 44 px high, named for the colleague; a typed name has no Notify', async () => {
    await show({ picked: PICKED });
    const b = notifyBtn()!;
    expect(b.textContent).toBe('Notify');
    expect(b.getAttribute('aria-label')).toBe('Notify Dr Sara Hassan on CaseCapture');
    expect(b.className).toContain('h-11');
    expect(b.querySelector('svg')).not.toBeNull();
    expect(b.disabled).toBe(false);
    expect(host!.querySelector('[data-specialist-chip] [data-notify]')).toBeNull(); // beside the chip, not inside it
    expect(host!.textContent).toContain('Notify sends Dr Sara Hassan a notice in the app with your name and this stage’s name');
    await act(async () => void host!.querySelector<HTMLButtonElement>('[data-specialist-chip] button')!.click());
    await type('Dr Kamal');
    expect(notifyBtn()).toBeNull();
  });

  it('tapping it sends ONLY the colleague id and the stage title, then the button becomes a quiet "Notified" and tells the editor when', async () => {
    await show({ picked: PICKED });
    await tap();
    expect(api.sendStageNotice).toHaveBeenCalledTimes(1);
    expect(api.sendStageNotice).toHaveBeenCalledWith('u-sara', 'Endodontics');
    expect(calls.notified).toHaveBeenCalledWith({ userId: 'u-sara', at: expect.any(Number), sent: true });
    expect(notifyBtn()).toBeNull();
    expect(notified()!.textContent).toBe('Notified');
    expect(status()).toBe('Dr Sara Hassan was notified');
    expect(toasts.toast).not.toHaveBeenCalled();
  });

  it('an already-notified-today answer (nothing new sent) reads "Notified" too', async () => {
    api.sendStageNotice.mockResolvedValue(false);
    await show({ picked: PICKED });
    await tap();
    expect(calls.notified).toHaveBeenCalledWith({ userId: 'u-sara', at: expect.any(Number), sent: false });
    expect(notified()).not.toBeNull();
  });

  it('a stage that was notified before starts as "Notified" (no button to tap again)', async () => {
    await show({ picked: { ...PICKED, notifiedAt: 1_700_000_000_000 } });
    expect(notifyBtn()).toBeNull();
    expect(notified()!.textContent).toBe('Notified');
  });

  it('while the notice is on its way the button is disabled and busy, so a second tap sends nothing', async () => {
    let finish: (sent: boolean) => void = () => {};
    api.sendStageNotice.mockReturnValue(new Promise<boolean>((resolve) => (finish = resolve)));
    await show({ picked: PICKED });
    await tap();
    expect(notifyBtn()!.disabled).toBe(true);
    expect(notifyBtn()!.getAttribute('aria-busy')).toBe('true');
    await act(async () => void notifyBtn()!.click());
    expect(api.sendStageNotice).toHaveBeenCalledTimes(1);
    await act(async () => finish(true));
    expect(notified()).not.toBeNull();
  });

  it('offline: the button is disabled, a hint says why, and nothing is sent', async () => {
    useSession.setState({ status: 'signedIn', online: false });
    await show({ picked: PICKED });
    expect(notifyBtn()!.disabled).toBe(true);
    const hint = host!.querySelector('#' + CSS.escape(notifyBtn()!.getAttribute('aria-describedby')!))!;
    expect(hint.textContent).toBe('Connect to the internet to notify Dr Sara Hassan.');
    await act(async () => void notifyBtn()!.click());
    expect(api.sendStageNotice).not.toHaveBeenCalled();
  });

  it('the device being offline (navigator.onLine) disables it as well', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    await show({ picked: PICKED });
    expect(notifyBtn()!.disabled).toBe(true);
  });

  it.each([
    ['dentist_not_found', 404, 'Dr Sara Hassan can no longer be found on CaseCapture. The name stays on the stage.'],
    ['stage_notice_limit', 429, 'You have notified the most colleagues allowed for today. Please try again tomorrow.'],
    ['rate_limited', 429, 'Too many taps in a row. Please wait a minute and try again.'],
    ['offline', 0, 'Could not notify Dr Sara Hassan right now. Check your connection and try again.'],
    ['unknown', 500, 'Could not notify Dr Sara Hassan right now. Check your connection and try again.'],
  ])('a %s answer shows a plain toast, keeps the button so it can be tried again, and records nothing', async (code, httpStatus, sentence) => {
    api.sendStageNotice.mockRejectedValue(new ApiError(httpStatus, code));
    await show({ picked: PICKED });
    await tap();
    expect(toasts.toast).toHaveBeenCalledTimes(1);
    expect(toasts.toast).toHaveBeenCalledWith(sentence, { tone: 'error' });
    expect(calls.notified).not.toHaveBeenCalled();
    expect(notifyBtn()!.disabled).toBe(false);
    expect(notified()).toBeNull();
  });

  it('a failure that is not an API error (a thrown string) is the same calm sentence', async () => {
    api.sendStageNotice.mockRejectedValue('boom');
    await show({ picked: PICKED });
    await tap();
    expect(toasts.toast).toHaveBeenCalledWith('Could not notify Dr Sara Hassan right now. Check your connection and try again.', { tone: 'error' });
  });

  it('Arabic: the words, the label and the toast are Arabic, and nothing is placed with left/right', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show({ lang: 'ar', picked: PICKED });
    expect(notifyBtn()!.textContent).toBe('إشعار');
    expect(notifyBtn()!.getAttribute('aria-label')).toBe('إرسال إشعار إلى Dr Sara Hassan على CaseCapture');
    expect(host!.textContent).toContain('لا شيء عن المريض أو الحالة');
    api.sendStageNotice.mockRejectedValue(new ApiError(404, 'dentist_not_found'));
    await tap();
    expect(toasts.toast).toHaveBeenCalledWith('لم يعد Dr Sara Hassan موجودًا على CaseCapture. يبقى الاسم على المرحلة.', { tone: 'error' });
    api.sendStageNotice.mockResolvedValue(true);
    await tap();
    expect(notified()!.textContent).toBe('تم الإشعار');
    expect(host!.innerHTML).not.toMatch(/\b(?:ml|mr|pl|pr|left|right)-\d/);
    expect(host!.innerHTML).not.toMatch(/text-(?:left|right)/);
  });
});
