import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';

const reg = vi.hoisted(() => ({ register: vi.fn() }));
vi.mock('./session', () => ({
  useSession: (sel: (s: unknown) => unknown) => sel({ register: reg.register, notice: null, clearNotice: () => undefined }),
}));
vi.mock('@/features/agreement/agreement', () => ({ recordAgreement: vi.fn() }));

import RegisterPage from './RegisterPage';
import { recordAgreement } from '@/features/agreement/agreement';
import { clearStoredReferralCode } from '@/features/referral/refCode';
import { clearStoredSignupSource } from './signupSource';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  reg.register.mockReset().mockResolvedValue(undefined);
  clearStoredReferralCode();
  clearStoredSignupSource();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  clearStoredReferralCode();
  clearStoredSignupSource();
});

async function open(search: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={[`/register${search}`]}><RegisterPage /></MemoryRouter>));
}

/** Type into a React input the way a person does (a plain `.value =` would be ignored by React). */
async function type(name: string, value: string) {
  const input = host!.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function fillAndSubmit() {
  await type('name', 'Dr Sara Hassan');
  await type('phone', '01012345678');
  await type('email', 'sara@example.com');
  await type('password', 'a-long-password-1');
  await act(async () => host!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((b) => b.click()));
  await act(async () => host!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
}

describe('Register page: where the sign-up started (?src=)', () => {
  it('sends src=share with the account details, and forgets it afterwards', async () => {
    await open('?src=share');
    expect(sessionStorage.getItem('cc.src')).toBe('share');
    await fillAndSubmit();
    expect(reg.register).toHaveBeenCalledTimes(1);
    expect(reg.register.mock.calls[0]![0]).toMatchObject({ email: 'sara@example.com', src: 'share' });
    expect(reg.register.mock.calls[0]![0]).not.toHaveProperty('ref');
    expect(sessionStorage.getItem('cc.src')).toBeNull();
  });

  it('sends src=file, and an invite code next to it', async () => {
    await open('?ref=ACDEF34&src=file');
    await fillAndSubmit();
    expect(reg.register.mock.calls[0]![0]).toMatchObject({ src: 'file', ref: 'ACDEF34' });
  });

  it('sends src=invite_step from a stage-specialist WhatsApp invite', async () => {
    await open('?src=invite_step');
    await fillAndSubmit();
    expect(reg.register.mock.calls[0]![0]).toMatchObject({ src: 'invite_step' });
    expect(sessionStorage.getItem('cc.src')).toBeNull();
  });

  it('sends no src when there is none or it is not share / file / invite_step', async () => {
    await open('?src=newsletter');
    await fillAndSubmit();
    expect(reg.register.mock.calls[0]![0]).not.toHaveProperty('src');
  });

  it('keeps the source when the sign-up fails, so the next try still counts', async () => {
    reg.register.mockRejectedValue(new Error('nope'));
    await open('?src=share');
    await fillAndSubmit();
    expect(sessionStorage.getItem('cc.src')).toBe('share');
  });
});

describe('Register page: the anonymous visit id from a shared page', () => {
  const VISITOR = 'AbCdEfGhIjKlMnOpQrStUv';
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('sends the visit id this browser kept (share.visitor) next to src, and nowhere else in the body', async () => {
    localStorage.setItem('share.visitor', VISITOR);
    await open('?src=share');
    await fillAndSubmit();
    const body = reg.register.mock.calls[0]![0] as Record<string, unknown>;
    expect(body).toMatchObject({ email: 'sara@example.com', src: 'share', visitor: VISITOR });
    expect(Object.keys(body).sort()).toEqual(['email', 'name', 'password', 'phone', 'src', 'visitor']);
  });

  it('sends it even without ?src= (the browser may have come back later), together with an invite code', async () => {
    localStorage.setItem('share.visitor', VISITOR);
    await open('?ref=ACDEF34');
    await fillAndSubmit();
    expect(reg.register.mock.calls[0]![0]).toMatchObject({ ref: 'ACDEF34', visitor: VISITOR });
  });

  it('sends nothing when there is none, or when what is stored is not a visit id', async () => {
    await open('');
    await fillAndSubmit();
    expect(reg.register.mock.calls[0]![0]).not.toHaveProperty('visitor');
    act(() => root?.unmount());
    host?.remove();
    reg.register.mockClear();
    localStorage.setItem('share.visitor', 'not a valid id!');
    await open('');
    await fillAndSubmit();
    expect(reg.register.mock.calls[0]![0]).not.toHaveProperty('visitor');
  });
});


describe('Register page: which shared link the sign-up button belonged to (?sh=)', () => {
  const VISITOR = 'AbCdEfGhIjKlMnOpQrStUv';
  const LINK = 'AbCdEfGhIjKlMnOp';
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('sends the link id with the visit id, once, and forgets it afterwards', async () => {
    localStorage.setItem('share.visitor', VISITOR);
    await open(`?src=share&sh=${LINK}&via=end`);
    expect(sessionStorage.getItem('cc.sh')).toBe(LINK);
    await fillAndSubmit();
    const body = reg.register.mock.calls[0]![0] as Record<string, unknown>;
    expect(body).toMatchObject({ src: 'share', visitor: VISITOR, shareFrom: LINK });
    expect(Object.keys(body).sort()).toEqual(['email', 'name', 'password', 'phone', 'shareFrom', 'src', 'visitor']);
    expect(sessionStorage.getItem('cc.sh')).toBeNull();
  });

  it('keeps it when the sign-up fails (the next try still counts), and sends it only together with a visit id', async () => {
    reg.register.mockRejectedValue(new Error('nope'));
    localStorage.setItem('share.visitor', VISITOR);
    await open(`?src=share&sh=${LINK}`);
    await fillAndSubmit();
    expect(sessionStorage.getItem('cc.sh')).toBe(LINK);
    act(() => root?.unmount());
    host?.remove();
    reg.register.mockReset().mockResolvedValue(undefined);
    localStorage.clear(); // no visit id in this browser: the link id alone credits nobody, so it is not sent
    await open(`?src=share&sh=${LINK}`);
    await fillAndSubmit();
    expect(reg.register.mock.calls[0]![0]).not.toHaveProperty('shareFrom');
  });

  it('sends nothing for a link id of the wrong shape', async () => {
    localStorage.setItem('share.visitor', VISITOR);
    await open('?src=share&sh=nope');
    await fillAndSubmit();
    expect(reg.register.mock.calls[0]![0]).not.toHaveProperty('shareFrom');
  });
});

describe('Register page: the specialty picked under the home page film (?sp=)', () => {
  afterEach(() => sessionStorage.removeItem('cc.sp'));

  it('says which sample the first card will offer, remembers the choice for the tab, and sends nothing extra to the server', async () => {
    await open('?src=home&sp=implant');
    const note = document.querySelector('[data-testid="register-specialty"]')!;
    expect(note.textContent).toBe('Your first sample case will be in Implantology.');
    expect(sessionStorage.getItem('cc.sp')).toBe('implant');
    await fillAndSubmit();
    const body = reg.register.mock.calls[0]![0] as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['email', 'name', 'password', 'phone']);
  });

  it('says it in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await open('?sp=endo');
    expect(document.querySelector('[data-testid="register-specialty"]')!.textContent).toBe('ستكون أول حالة تجريبية لك في علاج الجذور.');
  });

  it('shows nothing for a specialty that does not exist', async () => {
    await open('?sp=nonsense');
    expect(document.querySelector('[data-testid="register-specialty"]')).toBeNull();
    expect(sessionStorage.getItem('cc.sp')).toBeNull();
  });
});

describe('Register page: patient-photo promise', () => {
  beforeEach(() => {
    vi.mocked(recordAgreement).mockReset().mockResolvedValue(undefined);
  });

  it('requires the patient-photo promise checkbox before it submits', async () => {
    await open('');
    await type('name', 'Dr Sara Hassan');
    await type('phone', '01012345678');
    await type('email', 'sara@example.com');
    await type('password', 'a-long-password-1');
    // terms only, not the patient-photo promise
    await act(async () => host!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0]!.click());
    await act(async () => host!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(reg.register).not.toHaveBeenCalled();
    expect(recordAgreement).not.toHaveBeenCalled();

    // now promise too
    await act(async () => host!.querySelector<HTMLInputElement>('[data-testid="register-patient-promise"]')!.click());
    await act(async () => host!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(reg.register).toHaveBeenCalledTimes(1);
    expect(recordAgreement).toHaveBeenCalledTimes(1);
  });

  it('does not record the promise when registration fails', async () => {
    reg.register.mockRejectedValueOnce(new Error('nope'));
    await open('');
    await fillAndSubmit();
    expect(recordAgreement).not.toHaveBeenCalled();
  });
});
