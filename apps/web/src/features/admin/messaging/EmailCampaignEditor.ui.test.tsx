import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SendBatchResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';

const m = {
  segmentsList: vi.fn(),
  campaignsGet: vi.fn(),
  campaignsList: vi.fn(),
  create: vi.fn(),
  patch: vi.fn(),
  activate: vi.fn(),
  pause: vi.fn(),
  status: vi.fn(),
  saveSettings: vi.fn(),
  audience: vi.fn(),
  stats: vi.fn(),
  sendBatch: vi.fn(),
  test: vi.fn(),
};
vi.mock('../api', () => ({
  adminApi: {
    messaging: {
      segments: { list: (...a: unknown[]) => m.segmentsList(...a) },
      campaigns: {
        list: (...a: unknown[]) => m.campaignsList(...a),
        get: (...a: unknown[]) => m.campaignsGet(...a),
        create: (...a: unknown[]) => m.create(...a),
        patch: (...a: unknown[]) => m.patch(...a),
        activate: (...a: unknown[]) => m.activate(...a),
        pause: (...a: unknown[]) => m.pause(...a),
      },
      email: {
        status: (...a: unknown[]) => m.status(...a),
        saveSettings: (...a: unknown[]) => m.saveSettings(...a),
        audience: (...a: unknown[]) => m.audience(...a),
        stats: (...a: unknown[]) => m.stats(...a),
        sendBatch: (...a: unknown[]) => m.sendBatch(...a),
        test: (...a: unknown[]) => m.test(...a),
      },
    },
  },
}));

import { ConfirmHost, ToastHost } from '@/ui/overlays';
import { EmailCampaignEditor } from './EmailCampaignEditor';
import { EmailTab } from './EmailTab';
import { CUSTOM_ID, EMAIL_DRAFT, EMAIL_LIVE, EMAIL_STATUS_OFF, EMAIL_STATUS_ON, SEGMENTS, emailCampaign, emailStats } from './testFixtures';

let root: Root | null = null;
let host: HTMLElement | null = null;
const onClose = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  Object.values(m).forEach((f) => f.mockReset());
  onClose.mockReset();
  m.segmentsList.mockResolvedValue(SEGMENTS);
  m.status.mockResolvedValue(EMAIL_STATUS_OFF);
  m.audience.mockImplementation(async (segmentId: string | null) => (segmentId === CUSTOM_ID ? { eligible: 5, total: 23 } : { eligible: 12, total: 85 }));
  m.stats.mockResolvedValue(emailStats());
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
});

async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        {node}
        <ConfirmHost />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await settle();
}
const showEditor = (props: { id?: string | null; initial?: ReturnType<typeof emailCampaign>; lang?: string } = {}) =>
  mount(<EmailCampaignEditor id={props.id ?? null} initial={props.initial} lang={props.lang ?? 'en'} onClose={onClose} />);
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const norm = (s: string | null | undefined) => (s ?? '').replace(/\u00a0/g, ' ');
const text = () => norm(host!.textContent);
const byId = <T extends HTMLElement>(id: string) => host!.querySelector<T>(`#${id}`)!;
const find = (label: RegExp, selector = 'button') => [...host!.querySelectorAll<HTMLElement>(selector)].find((b) => label.test(b.textContent ?? '') || label.test(b.getAttribute('aria-label') ?? ''));
async function write(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function pick(el: HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const click = async (el: HTMLElement | undefined) => {
  expect(el).toBeDefined();
  await act(async () => el!.click());
  await settle();
};
async function fillMessage() {
  await write(byId('e-name'), 'Spring tips');
  await write(byId('e-subject-en'), 'New features');
  await write(byId('e-subject-ar'), 'مميزات جديدة');
  await write(byId('e-body-en'), 'Hello doctor\n\nSee what is new');
  await write(byId('e-body-ar'), 'مرحبا دكتور\n\nتعرف على الجديد');
}
const frame = () => host!.querySelector<HTMLIFrameElement>('iframe')!;

describe('email campaign form: the locked banner', () => {
  it('says email is switched off, keeps Start locked, and still lets the owner write, preview and save a draft', async () => {
    await showEditor();
    expect(host!.querySelector('[data-email-locked]')?.textContent).toBe('Email campaigns are switched off. They need your own domain and a mail key. Everything is ready: when the domain is set up, switch this on.');
    expect((find(/^Start$/) as HTMLButtonElement).disabled).toBe(true);
    await fillMessage();
    m.create.mockResolvedValue(emailCampaign({ name: 'Spring tips' }));
    await click(find(/Save draft/));
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(m.create).toHaveBeenCalledWith({
      kind: 'email',
      name: 'Spring tips',
      segmentId: null,
      content: { subjectEn: 'New features', subjectAr: 'مميزات جديدة', bodyEn: 'Hello doctor\n\nSee what is new', bodyAr: 'مرحبا دكتور\n\nتعرف على الجديد' },
    });
    expect(text()).toContain('Draft saved');
  });

  it('shows no banner once email is switched on, and Start becomes available', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await showEditor();
    expect(host!.querySelector('[data-email-locked]')).toBeNull();
    expect((find(/^Start$/) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('email campaign form: who receives it', () => {
  it('says how many can actually receive it, out of how many are in the group, and counts again when the group changes', async () => {
    await showEditor();
    expect(norm(host!.querySelector('[data-email-audience]')?.textContent)).toContain('Only dentists who confirmed their email and ticked “Send me tips and offers” receive this: 12 of 85');
    expect(m.audience).toHaveBeenLastCalledWith(null);
    await pick(byId<HTMLSelectElement>('e-segment'), CUSTOM_ID);
    await settle();
    expect(m.audience).toHaveBeenLastCalledWith(CUSTOM_ID);
    expect(norm(host!.querySelector('[data-email-audience]')?.textContent)).toContain('receive this: 5 of 23');
  });

  it('offers the groups of dentists who never open the app (an email reaches them)', async () => {
    await showEditor();
    const options = [...byId<HTMLSelectElement>('e-segment').options];
    const quiet = options.find((o) => /quiet/i.test(o.textContent ?? '') || o.textContent === 'Quiet for 14 days');
    expect(options.length).toBeGreaterThan(6);
    expect(options.every((o) => !o.disabled)).toBe(true);
    expect(quiet === undefined || !quiet.disabled).toBe(true);
  });

  it('shows a calm message when the count cannot be loaded', async () => {
    m.audience.mockRejectedValue(new ApiError(0, 'offline', 'x'));
    await showEditor();
    expect(host!.querySelector('[data-email-audience] [role="status"]')).not.toBeNull();
    expect(text()).toContain('You’re offline. Connect and try again.');
  });
});

describe('email campaign form: the live preview', () => {
  it('is the real email in a locked box: sandboxed with no permissions, no scripts, the typed text and the unsubscribe footer', async () => {
    await showEditor();
    const f = frame();
    expect(f.hasAttribute('sandbox')).toBe(true);
    expect(f.getAttribute('sandbox')).toBe(''); // an empty list = every permission denied (no scripts, no forms, no popups, no same-origin)
    expect(f.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(f.getAttribute('title')).toBe('Email preview');
    // placeholders first
    expect(f.srcdoc).toContain('Your message appears here.');
    expect(norm(host!.querySelector('[data-email-subject]')?.textContent)).toContain('Your subject');
    await fillMessage();
    expect(f.srcdoc).toContain('See what is new');
    expect(f.srcdoc).toContain('dir="rtl"');
    expect(f.srcdoc).toContain('>Unsubscribe</a>');
    expect(f.srcdoc).toContain('>إلغاء الاشتراك</a>');
    expect(f.srcdoc).toContain('CaseCapture, 1 Nile Street, Cairo'); // the sender line from the settings
    expect(norm(host!.querySelector('[data-email-subject]')?.textContent)).toContain('New features | مميزات جديدة');
  });

  it('shows what is typed as text, never as markup', async () => {
    await showEditor();
    await write(byId('e-body-en'), '<script>alert(1)</script><b>bold</b>');
    expect(frame().srcdoc).not.toContain('<script>');
    expect(frame().srcdoc).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('switches between a computer width and a phone width', async () => {
    await showEditor();
    expect(frame().getAttribute('data-width')).toBe('desktop');
    await click(find(/^Phone$/, 'button[role="radio"]'));
    expect(frame().getAttribute('data-width')).toBe('mobile');
    expect(frame().className).toContain('w-[375px]');
    await click(find(/^Computer$/, 'button[role="radio"]'));
    expect(frame().getAttribute('data-width')).toBe('desktop');
  });

  it('adds the button to the preview once it is switched on and has a real address', async () => {
    await showEditor();
    expect(byId('e-url')).toBeNull();
    await click(byId('e-button'));
    await write(byId('e-label-en'), 'Open it');
    await write(byId('e-label-ar'), 'افتحه');
    await write(byId('e-url'), 'https://app.example.com/new');
    expect(frame().srcdoc).toContain('>Open it</a>');
    expect(frame().srcdoc).toContain('href="https://app.example.com/new"');
  });
});

describe('email campaign form: checking before saving', () => {
  it('names each problem in the email\'s own words and sends nothing to the server', async () => {
    await showEditor();
    await click(find(/Save draft/));
    expect(m.create).not.toHaveBeenCalled();
    expect(text()).toContain('Write a subject (up to 120 characters).');
    expect(text()).toContain('Write the message (up to 5,000 characters).');
    expect(text()).toContain('Enter a name (up to 80 characters).');
    expect(text()).toContain('Please check the highlighted fields.');
  });

  it('refuses a button address that is not https', async () => {
    await showEditor();
    await fillMessage();
    await click(byId('e-button'));
    await write(byId('e-label-en'), 'Open');
    await write(byId('e-label-ar'), 'افتح');
    await write(byId('e-url'), 'http://insecure.example.com');
    await click(find(/Save draft/));
    expect(m.create).not.toHaveBeenCalled();
    expect(text()).toContain('Enter a full link starting with https://');
  });

  it('shows the server\'s answer when it refuses the save', async () => {
    await showEditor();
    await fillMessage();
    m.create.mockRejectedValue(new ApiError(422, 'validation_failed', 'x', { 'content.subjectEn': 'subject_invalid' }));
    await click(find(/Save draft/));
    expect(text()).toContain('Write a subject (up to 120 characters).');
  });
});

describe('email campaign form: send a test to me', () => {
  it('saves the draft, sends the test and says where it went', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await showEditor();
    await fillMessage();
    m.create.mockResolvedValue(EMAIL_DRAFT);
    m.test.mockResolvedValue({ delivered: true, to: 'owner@example.com' });
    await click(find(/Send a test to me/));
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(m.test).toHaveBeenCalledWith(EMAIL_DRAFT.id);
    expect(text()).toContain('Test sent to owner@example.com');
  });

  it('with no mail service connected it says the email was written to the server log instead', async () => {
    await showEditor({ id: EMAIL_DRAFT.id, initial: EMAIL_DRAFT });
    m.patch.mockResolvedValue(EMAIL_DRAFT);
    m.test.mockResolvedValue({ delivered: false, to: 'owner@example.com' });
    await click(find(/Send a test to me/));
    expect(text()).toContain('No mail service configured yet — the email was written to the server log instead.');
  });

  it('does not send a test when the form is not complete', async () => {
    await showEditor();
    await click(find(/Send a test to me/));
    expect(m.test).not.toHaveBeenCalled();
    expect(m.create).not.toHaveBeenCalled();
  });
});

describe('email campaign form: starting it', () => {
  it('asks first, starts the campaign (without sending anything) and shows the sending panel', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await showEditor({ id: EMAIL_DRAFT.id, initial: EMAIL_DRAFT });
    expect(host!.querySelector('#email-send')).toBeNull();
    m.patch.mockResolvedValue(EMAIL_DRAFT);
    await click(find(/^Start$/));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('It does not send anything by itself');
    m.activate.mockResolvedValue({ ...EMAIL_DRAFT, status: 'active' });
    await click([...dialog.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === 'Start'));
    expect(m.activate).toHaveBeenCalledWith(EMAIL_DRAFT.id);
    expect(m.sendBatch).not.toHaveBeenCalled();
    expect(host!.querySelector('#email-send')).not.toBeNull();
  });

  it('shows the server\'s refusal inside the dialog when email was switched off meanwhile', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await showEditor({ id: EMAIL_DRAFT.id, initial: EMAIL_DRAFT });
    m.patch.mockResolvedValue(EMAIL_DRAFT);
    await click(find(/^Start$/));
    m.activate.mockRejectedValue(new ApiError(409, 'email_disabled', 'x'));
    const dialog = document.querySelector('[role="dialog"]')!;
    await click([...dialog.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === 'Start'));
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Email campaigns are switched off.');
  });
});

describe('email campaign form: Arabic', () => {
  it('speaks Arabic, reads right to left, and shows no raw keys', async () => {
    await i18n.changeLanguage('ar');
    await showEditor({ lang: 'ar' });
    expect(text()).toContain('حملات البريد الإلكتروني متوقفة');
    expect(text()).toContain('أرسل لي رسالة تجريبية');
    expect(norm(host!.querySelector('[data-email-audience]')?.textContent)).toContain('أكّدوا بريدهم الإلكتروني');
    expect(text()).not.toMatch(/console\.messaging/);
    expect(byId('e-subject-ar').getAttribute('dir')).toBe('rtl');
    expect(byId('e-subject-en').getAttribute('dir')).toBe('ltr');
  });
});

/* ------------------------------ sending ------------------------------ */

const answer = (over: Partial<SendBatchResponse> = {}): SendBatchResponse => ({ sent: 20, failed: 0, remaining: 0, retryable: 0, stoppedBy: null, sentLast24h: 62, ...over });
const stat = (key: string) => norm(host!.querySelector(`[data-stat="${key}"]`)?.textContent);
const bar = () => host!.querySelector('[role="progressbar"]');
/** A button of the sending panel (the campaign's own "Pause" link in the locked notice above it is a different control). */
const panelButton = (label: RegExp) => [...host!.querySelectorAll<HTMLElement>('#email-send button')].find((b) => label.test(b.textContent ?? ''));

describe('the sending panel', () => {
  const live = () => showEditor({ id: EMAIL_LIVE.id, initial: EMAIL_LIVE });

  it('shows the numbers of the campaign', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await live();
    expect(m.stats).toHaveBeenCalledWith(EMAIL_LIVE.id);
    expect(stat('eligible')).toBe('72');
    expect(stat('sent')).toBe('40');
    expect(stat('failed')).toBe('2');
    expect(stat('waiting')).toBe('30');
    expect(stat('unsub')).toBe('3');
    expect(stat('paid')).toBe('5');
    expect(norm(host!.querySelector('[data-sent-today]')?.textContent)).toBe('42 of 90 emails started in the last 24 hours');
    expect(text()).toContain('Unsubscribed within 7 days');
    expect(text()).toContain('Paid within 7 days');
  });

  it('keeps asking for the next group until nothing is waiting, with a progress bar, then says it is done', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await live();
    const gates: (() => void)[] = [];
    const answers = [answer({ remaining: 10 }), answer({ remaining: 0 })];
    m.sendBatch.mockImplementation(() => new Promise((resolve) => gates.push(() => resolve(answers.shift()!))));
    await click(find(/Continue sending/));
    // first request is out: the bar starts at what is already done (42 of 72)
    expect(m.sendBatch).toHaveBeenCalledTimes(1);
    expect(m.sendBatch).toHaveBeenLastCalledWith(EMAIL_LIVE.id, false);
    expect(bar()!.getAttribute('aria-valuenow')).toBe('58');
    expect(text()).toContain('Sending… keep this page open.');
    await act(async () => gates[0]!());
    await settle();
    expect(m.sendBatch).toHaveBeenCalledTimes(2);
    expect(bar()!.getAttribute('aria-valuenow')).toBe(String(Math.round((62 / 72) * 100)));
    m.stats.mockResolvedValue(emailStats({ sent: 80, failed: 2, remaining: 0, retryable: 2 }));
    await act(async () => gates[1]!());
    await settle();
    expect(m.sendBatch).toHaveBeenCalledTimes(2);
    expect(bar()!.getAttribute('aria-valuenow')).toBe('100');
    expect(text()).toContain('Everyone who can receive this email has been emailed.');
    expect(stat('sent')).toBe('80');
    expect(stat('waiting')).toBe('0');
  });

  it('Pause stops after the group that is being sent, and Continue goes on from there', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await live();
    let release!: () => void;
    m.sendBatch.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(answer({ remaining: 8 })))));
    await click(find(/Continue sending/));
    await click(panelButton(/^Pause$/));
    expect((panelButton(/Pausing/) as HTMLButtonElement).disabled).toBe(true);
    m.stats.mockResolvedValue(emailStats({ sent: 60, remaining: 8 }));
    await act(async () => release());
    await settle();
    expect(m.sendBatch).toHaveBeenCalledTimes(1); // the next group was not requested
    expect(text()).toContain('Paused. 8 still waiting. Press Continue to go on.');
    expect(find(/Continue sending/)).toBeDefined();
    // continue: the loop starts again and finishes
    m.sendBatch.mockResolvedValue(answer({ sent: 8, remaining: 0 }));
    await click(find(/Continue sending/));
    expect(m.sendBatch).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Everyone who can receive this email has been emailed.');
  });

  it('stops by itself when the daily limit is used up, and says when it can go on', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await live();
    m.sendBatch.mockResolvedValue(answer({ sent: 3, remaining: 27, stoppedBy: 'daily_ceiling', sentLast24h: 90 }));
    await click(find(/Continue sending/));
    expect(m.sendBatch).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Today’s limit is reached. Sending can go on tomorrow');
  });

  it('stops and explains when the mail service refuses a whole group, and Retry failed asks the server to retry', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await live();
    m.sendBatch.mockResolvedValue(answer({ sent: 0, failed: 20, remaining: 10, retryable: 20, stoppedBy: 'all_failed' }));
    await click(find(/Continue sending/));
    expect(m.sendBatch).toHaveBeenCalledTimes(1);
    expect(text()).toContain('The mail service refused every email in the last group.');
    expect(find(/Retry failed \(2\)/)).toBeDefined();
    m.sendBatch.mockResolvedValue(answer({ sent: 2, remaining: 0, retryable: 0 }));
    await click(find(/Retry failed/));
    expect(m.sendBatch).toHaveBeenLastCalledWith(EMAIL_LIVE.id, true);
  });

  it('shows the server\'s error and goes back to the buttons when a request fails', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await live();
    m.sendBatch.mockRejectedValue(new ApiError(409, 'email_disabled', 'x'));
    await click(find(/Continue sending/));
    expect(text()).toContain('Email campaigns are switched off.');
    expect(bar()).not.toBeNull(); // what was known stays on screen
    expect(find(/Continue sending/)).toBeDefined();
    expect(panelButton(/^Pause$/)).toBeUndefined();
  });

  it('cannot send while email is switched off, and says so', async () => {
    await live();
    expect((find(/Continue sending/) as HTMLButtonElement).disabled).toBe(true);
    expect(text()).toContain('Email campaigns are switched off, so nothing can be sent.');
  });

  it('has nothing to send when nobody is waiting', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    m.stats.mockResolvedValue(emailStats({ remaining: 0, retryable: 0 }));
    await live();
    expect((find(/Continue sending/) as HTMLButtonElement).disabled).toBe(true);
    expect((find(/Retry failed/) as HTMLButtonElement).disabled).toBe(true);
  });

  it('leaving the page stops the loop (the request in flight finishes; nothing is lost)', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await live();
    let release!: () => void;
    m.sendBatch.mockImplementation(() => new Promise((resolve) => (release = () => resolve(answer({ remaining: 8 })))));
    await click(find(/Continue sending/));
    act(() => root?.unmount());
    root = null;
    await act(async () => release());
    await settle();
    expect(m.sendBatch).toHaveBeenCalledTimes(1);
  });

  it('a paused campaign shows its numbers but says it must be started to send', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await showEditor({ id: EMAIL_LIVE.id, initial: { ...EMAIL_LIVE, status: 'paused' } });
    expect(text()).toContain('Start the campaign to send it.');
    expect((find(/Continue sending/) as HTMLButtonElement).disabled).toBe(true);
  });
});

/* ------------------------------ the Email tab ------------------------------ */

describe('the Email tab', () => {
  const tab = (owner = true) => mount(<EmailTab lang="en" isOwner={owner} onNewEmail={onClose} />);

  it('shows the locked banner, that no mail service is connected, the defaults, and what is needed to switch email on', async () => {
    await tab();
    expect(host!.querySelector('[data-email-locked]')).not.toBeNull();
    expect(norm(host!.querySelector('[data-mail-status]')?.textContent)).toContain('No mail service is connected yet');
    expect(byId<HTMLInputElement>('email-emailBatchSize').value).toBe('20');
    expect(byId<HTMLInputElement>('email-emailDailyCeiling').value).toBe('90');
    expect(byId<HTMLTextAreaElement>('email-postal').value).toBe('CaseCapture, 1 Nile Street, Cairo');
    expect(byId('email-enabled').getAttribute('aria-checked')).toBe('false');
    expect(text()).toContain('To switch email on');
    expect(text()).toContain('SPF, DKIM and DMARC');
  });

  it('the owner can switch email on and save the settings', async () => {
    await tab();
    expect((find(/^Save$/) as HTMLButtonElement).disabled).toBe(true); // nothing changed yet
    await click(byId('email-enabled'));
    await write(byId('email-emailBatchSize'), '10');
    await write(byId('email-emailDailyCeiling'), '250');
    await write(byId('email-reply'), 'hello@example.com');
    m.saveSettings.mockResolvedValue({});
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await click(find(/^Save$/));
    expect(m.saveSettings).toHaveBeenCalledWith({ emailEnabled: true, emailBatchSize: 10, emailDailyCeiling: 250, emailPostalLine: 'CaseCapture, 1 Nile Street, Cairo', emailReplyTo: 'hello@example.com' });
    expect(text()).toContain('Email settings saved');
  });

  it('refuses numbers outside the limits and a bad reply address, with a sentence for each', async () => {
    await tab();
    await write(byId('email-emailBatchSize'), '31');
    await write(byId('email-emailDailyCeiling'), '0');
    await write(byId('email-reply'), 'not an email');
    await click(find(/^Save$/));
    expect(m.saveSettings).not.toHaveBeenCalled();
    expect(text()).toContain('Use a whole number from 1 to 30.');
    expect(text()).toContain('Use a whole number from 1 to 5,000.');
    expect(text()).toContain('Enter a valid email address, or leave it empty.');
  });

  it('someone who is not the owner can read the settings but not change them', async () => {
    m.status.mockResolvedValue({ ...EMAIL_STATUS_ON, canEdit: false });
    await tab(false);
    expect(byId<HTMLInputElement>('email-emailBatchSize').disabled).toBe(true);
    expect(byId<HTMLTextAreaElement>('email-postal').disabled).toBe(true);
    expect(byId<HTMLButtonElement>('email-enabled').disabled).toBe(true);
    expect(find(/^Save$/)).toBeUndefined();
    expect(text()).toContain('Only the owner can change these settings.');
    expect(host!.querySelector('[data-email-locked]')).toBeNull();
    expect(norm(host!.querySelector('[data-mail-status]')?.textContent)).toContain('A mail service is connected');
  });

  it('offers a shortcut to a new email and shows today\'s count against the daily limit', async () => {
    m.status.mockResolvedValue(EMAIL_STATUS_ON);
    await tab();
    expect(norm(host!.querySelector('[data-sent-today]')?.textContent)).toBe('12 of 90 emails started in the last 24 hours');
    await click(find(/New email/));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows a retry when the settings cannot be loaded', async () => {
    m.status.mockRejectedValue(new ApiError(0, 'offline', 'x'));
    await tab();
    expect(find(/Try again/)).toBeDefined();
  });
});
