import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminUserRowDto, StaffRole, StaffMemberDto, TeamResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';
import { ToastHost } from '@/ui/overlays';

const teamGet = vi.fn();
const teamPromote = vi.fn();
const teamInvite = vi.fn();
const usersList = vi.fn();
const plans = vi.fn();
vi.mock('../api', () => ({
  adminApi: {
    team: { get: (...a: unknown[]) => teamGet(...a), promote: (...a: unknown[]) => teamPromote(...a), invite: (...a: unknown[]) => teamInvite(...a), roles: vi.fn() },
    users: { list: (...a: unknown[]) => usersList(...a) },
  },
}));
vi.mock('@/features/billing/api', () => ({ billingApi: { plans: (...a: unknown[]) => plans(...a) } }));

import { useAdmin } from '../access';
import Team from './Team';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const OWNER: StaffMemberDto = { id: '00000000-0000-4000-8000-0000000000a1', name: 'The Owner', email: 'owner@example.com', phone: '+201000000001', role: 'owner', status: 'active', mfaEnabled: true, lastLoginAt: null, createdAt: '2026-01-01T00:00:00.000Z' };
const TEAM: TeamResponse = { members: [OWNER], invites: [] };

const dentist = (n: number, over: Partial<AdminUserRowDto> = {}): AdminUserRowDto => ({
  id: `00000000-0000-4000-8000-0000000000d${n}`,
  name: `Dr Dina ${n}`,
  email: `dina${n}@example.com`,
  phone: `+2010000000${n}`,
  role: 'user',
  status: 'active',
  planCode: 'basic',
  billing: 'monthly',
  subEndsAt: null,
  casesUsedThisPeriod: 0,
  casesTotal: 0,
  trialUsed: 0,
  trialLimit: 3,
  lastActiveAt: null,
  createdAt: '2026-08-15T10:00:00.000Z',
  governorate: null,
  mainSpecialty: null,
  ...over,
});

function setAdmin(role: StaffRole) {
  useAdmin.setState({ status: 'ready', me: { user: { id: OWNER.id, name: 'The Owner', email: OWNER.email, phone: OWNER.phone, role }, role, permissions: ['team.manage', 'users.view'], mfa: { enabled: true } } });
}

beforeEach(async () => {
  teamGet.mockReset().mockResolvedValue(TEAM);
  teamPromote.mockReset();
  teamInvite.mockReset();
  usersList.mockReset().mockResolvedValue({ items: [], total: 0, nextCursor: null });
  plans.mockReset().mockResolvedValue({ plans: [{ code: 'basic', name: { en: 'Basic', ar: 'الأساسية' } }] });
  await i18n.changeLanguage('en');
  setAdmin('owner');
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width: 768px'),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  useAdmin.getState().reset();
});

async function show() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <Team />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ');
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const dialogText = () => norm(dialog()?.textContent);
const buttons = (root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>('button')];
const byText = (label: RegExp | string, root: ParentNode = document) => buttons(root).find((b) => (typeof label === 'string' ? norm(b.textContent) === label : label.test(norm(b.textContent))));
/** The last button with this text (the invitation form also has a hidden submit button of the same name before the footer one). */
const lastByText = (label: RegExp | string, root: ParentNode = document) => buttons(root).filter((b) => (typeof label === 'string' ? norm(b.textContent) === label : label.test(norm(b.textContent)))).at(-1);
const click = async (el: HTMLElement | undefined | null) => {
  expect(el, 'element to click').toBeTruthy();
  await act(async () => el!.click());
};
async function write(el: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function choose(el: HTMLSelectElement, value: string) {
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
/** Wait (real time) until something is true: the search waits 300 ms before it asks the server. */
async function until(check: () => boolean, ms = 2500) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await act(async () => new Promise((r) => setTimeout(r, 25)));
  expect(check()).toBe(true);
}
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const openDialog = async () => {
  await show();
  await click(byText('Invite someone'));
  expect(dialog()).not.toBeNull();
};
const typeSearch = async (value: string) => {
  await write(byId<HTMLInputElement>('add-search'), value);
};

describe('Team → Invite someone: the two ways', () => {
  it('opens on "Someone who already has an account" with a search box, and offers "Someone new" next to it', async () => {
    await openDialog();
    const ways = [...dialog()!.querySelectorAll('[role="radio"]')].filter((r) => /account|new/i.test(r.textContent ?? ''));
    expect(ways.map((w) => [norm(w.textContent), w.getAttribute('aria-checked')])).toEqual([
      ['Someone who already has an account', 'true'],
      ['Someone new', 'false'],
    ]);
    expect(byId('add-search')).not.toBeNull();
    expect(dialogText()).toContain('Type at least 2 letters');
    // Nothing to confirm yet.
    expect((byText('Give this role') as HTMLButtonElement).disabled).toBe(true);
    expect(usersList).not.toHaveBeenCalled();
  });

  it('does not search for one letter; searches active dentist accounts (name, email, phone) after two, and shows name, email, joined date and plan', async () => {
    usersList.mockResolvedValue({ items: [dentist(1), dentist(2, { planCode: 'trial' })], total: 2, nextCursor: null });
    await openDialog();
    await typeSearch('d');
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    expect(usersList).not.toHaveBeenCalled();

    await typeSearch('din');
    await until(() => usersList.mock.calls.length === 1);
    expect(usersList).toHaveBeenCalledWith({ q: 'din', role: 'user', status: 'active', limit: 8 });
    await until(() => dialogText().includes('Dr Dina 1'));
    const text = dialogText();
    expect(text).toContain('dina1@example.com');
    expect(text).toContain('Joined 15 Aug 2026');
    expect(text).toContain('Basic'); // the plan name, not its code
    expect(text).toContain('Free trial');
    expect(dialog()!.querySelectorAll('[aria-label="Matching dentists"] [role="radio"]')).toHaveLength(2);
  });

  it('says so when nothing matches, and offers the other way', async () => {
    await openDialog();
    await typeSearch('zzz');
    await until(() => dialogText().includes('No active dentist account matches'));
    expect(dialogText()).toContain('“zzz”');
    expect(dialogText()).toContain('Someone new');
  });

  it('shows a calm error when the search fails, and Try again asks again', async () => {
    usersList.mockRejectedValueOnce(new ApiError(500, 'unknown')).mockResolvedValueOnce({ items: [dentist(1)], total: 1, nextCursor: null });
    await openDialog();
    await typeSearch('dina');
    await until(() => dialogText().includes('The search did not work'));
    await click(byText('Try again', dialog()!));
    await until(() => dialogText().includes('Dr Dina 1'));
    expect(usersList).toHaveBeenCalledTimes(2);
  });

  it('picking someone shows them with a role list (default Viewer, with its help line); Confirm gives the role and the member appears in the list', async () => {
    usersList.mockResolvedValue({ items: [dentist(1)], total: 1, nextCursor: null });
    const promoted: StaffMemberDto = { id: dentist(1).id, name: 'Dr Dina 1', email: 'dina1@example.com', phone: '+20100000001', role: 'support', status: 'active', mfaEnabled: false, lastLoginAt: null, createdAt: '2026-08-15T10:00:00.000Z' };
    teamPromote.mockResolvedValue(promoted);
    await openDialog();
    await typeSearch('dina');
    await until(() => dialogText().includes('Dr Dina 1'));
    await click(byText(/Dr Dina 1/, dialog()!));

    // The search box is gone; the chosen person and the role picker are shown.
    expect(byId('add-search')).toBeNull();
    const select = byId<HTMLSelectElement>('add-role');
    expect(select.value).toBe('viewer');
    expect(dialogText()).toContain('Can look, cannot change anything.');
    expect(dialogText()).toContain('two-step login');
    await choose(select, 'support');
    await click(byText('Give this role'));

    expect(teamPromote).toHaveBeenCalledWith({ userId: dentist(1).id, role: 'support' });
    await until(() => dialog() === null);
    expect(norm(host!.textContent)).toContain('Dr Dina 1');
    expect(norm(document.body.textContent)).toContain('Dr Dina 1 was added to the team as Support');
  });

  it('the Developer role is in the picker with its one-line description, in English and in Arabic', async () => {
    usersList.mockResolvedValue({ items: [dentist(1)], total: 1, nextCursor: null });
    teamPromote.mockResolvedValue({ id: dentist(1).id, name: 'Dr Dina 1', email: 'dina1@example.com', phone: '+20100000001', role: 'developer', status: 'active', mfaEnabled: false, lastLoginAt: null, createdAt: '2026-10-01T00:00:00.000Z' } satisfies StaffMemberDto);
    await openDialog();
    await typeSearch('dina');
    await until(() => dialogText().includes('Dr Dina 1'));
    await click(byText(/Dr Dina 1/, dialog()!));
    const select = byId<HTMLSelectElement>('add-role');
    expect([...select.options].find((o) => o.value === 'developer')!.textContent).toBe('Developer');
    await choose(select, 'developer');
    expect(dialogText()).toContain('Developer — sees support, usage, issues and the audit log to fix problems; no money, no accounts.');
    // the Arabic words (the same keys the picker uses)
    expect(i18n.t('console.roles.developer', { lng: 'ar' })).toBe('مطوّر');
    expect(i18n.t('console.roleHelp.developer', { lng: 'ar' })).toBe('مطوّر — يرى الدعم والاستخدام والمشاكل وسجل المراجعة ليصلح الأعطال؛ بلا أموال وبلا حسابات.');
    await click(byText('Give this role'));
    expect(teamPromote).toHaveBeenCalledWith({ userId: dentist(1).id, role: 'developer' });
  });

  it('"Choose someone else" goes back to the search', async () => {
    usersList.mockResolvedValue({ items: [dentist(1)], total: 1, nextCursor: null });
    await openDialog();
    await typeSearch('dina');
    await until(() => dialogText().includes('Dr Dina 1'));
    await click(byText(/Dr Dina 1/, dialog()!));
    await click(byText('Choose someone else'));
    expect(byId('add-search')).not.toBeNull();
    expect((byText('Give this role') as HTMLButtonElement).disabled).toBe(true);
  });

  it('only an owner can pick the Owner role: the option is disabled for anyone else and enabled for an owner', async () => {
    usersList.mockResolvedValue({ items: [dentist(1)], total: 1, nextCursor: null });
    for (const [me, disabled] of [['owner', false], ['manager', true]] as const) {
      setAdmin(me);
      await openDialog();
      await typeSearch('dina');
      await until(() => dialogText().includes('Dr Dina 1'));
      await click(byText(/Dr Dina 1/, dialog()!));
      const option = [...byId<HTMLSelectElement>('add-role').options].find((o) => o.value === 'owner')!;
      expect([me, option.disabled]).toEqual([me, disabled]);
      expect([...byId<HTMLSelectElement>('add-role').options].map((o) => o.value)).toEqual(['owner', 'manager', 'payments', 'support', 'content', 'marketing', 'developer', 'viewer']);
      act(() => root?.unmount());
      host?.remove();
      root = host = null;
    }
  });

  it('a refusal from the server is shown in plain words and sends the owner back to a fresh search (already on the team)', async () => {
    // The second search no longer lists them: the server only returns plain accounts.
    usersList.mockResolvedValueOnce({ items: [dentist(1)], total: 1, nextCursor: null }).mockResolvedValue({ items: [], total: 0, nextCursor: null });
    teamPromote.mockRejectedValue(new ApiError(409, 'already_staff'));
    await openDialog();
    await typeSearch('dina');
    await until(() => dialogText().includes('Dr Dina 1'));
    await click(byText(/Dr Dina 1/, dialog()!));
    await click(byText('Give this role'));
    await until(() => dialogText().includes('This person is already on the team.'));
    expect(byId('add-search')).not.toBeNull();
    expect(dialog()).not.toBeNull();
    await until(() => !dialogText().includes('Dr Dina 1'));
    expect(usersList).toHaveBeenCalledTimes(2);
  });

  it('other refusals keep the choice and say why (only an owner can give the Owner role)', async () => {
    usersList.mockResolvedValue({ items: [dentist(1)], total: 1, nextCursor: null });
    teamPromote.mockRejectedValue(new ApiError(403, 'owner_required'));
    await openDialog();
    await typeSearch('dina');
    await until(() => dialogText().includes('Dr Dina 1'));
    await click(byText(/Dr Dina 1/, dialog()!));
    await click(byText('Give this role'));
    await until(() => dialogText().includes('Only an owner can do this.'));
    expect(byId('add-role')).not.toBeNull();
    expect((byText('Give this role') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('Team → Invite someone → Someone new (the invitation, unchanged)', () => {
  it('sends the invitation with the typed name, email and role, and lists it under pending invitations', async () => {
    teamInvite.mockResolvedValue({ id: 'i1', email: 'new@example.com', name: 'New Person', role: 'viewer', expiresAt: '2026-10-12T00:00:00.000Z', expired: false, invitedBy: { id: OWNER.id, name: 'The Owner' }, createdAt: '2026-10-05T00:00:00.000Z' });
    await openDialog();
    await click(byText('Someone new'));
    expect(byId('add-search')).toBeNull();
    expect((lastByText('Send invitation') as HTMLButtonElement).disabled).toBe(true);
    await write(byId<HTMLInputElement>('inv-name'), ' New Person ');
    await write(byId<HTMLInputElement>('inv-email'), ' new@example.com ');
    await click(lastByText('Send invitation'));
    expect(teamInvite).toHaveBeenCalledWith({ email: 'new@example.com', name: 'New Person', role: 'viewer' });
    await until(() => dialog() === null);
    expect(norm(host!.textContent)).toContain('New Person');
    expect(norm(host!.textContent)).toContain('new@example.com');
  });

  it('shows a field problem under the field and a "check the highlighted fields" line', async () => {
    teamInvite.mockRejectedValue(new ApiError(422, 'validation_failed', 'x', { email: 'email_invalid' }));
    await openDialog();
    await click(byText('Someone new'));
    await write(byId<HTMLInputElement>('inv-name'), 'New Person');
    await write(byId<HTMLInputElement>('inv-email'), 'nope');
    await click(lastByText('Send invitation'));
    await until(() => dialog()!.querySelector('#inv-email')?.getAttribute('aria-invalid') === 'true');
    expect(dialogText()).toContain('Please check the highlighted fields.');
  });

  it('an email that already belongs to an active dentist shows "This person already has an account" with a one-click switch to the first way', async () => {
    usersList.mockImplementation(async (f: { q: string }) => ({ items: f.q.toLowerCase() === 'dina1@example.com' ? [dentist(1)] : [], total: 1, nextCursor: null }));
    await openDialog();
    await click(byText('Someone new'));
    await write(byId<HTMLInputElement>('inv-name'), 'Someone');
    await write(byId<HTMLInputElement>('inv-email'), 'Dina1@Example.com');
    await until(() => dialogText().includes('This person already has an account'));
    expect(usersList).toHaveBeenCalledWith({ q: 'Dina1@Example.com', role: 'user', status: 'active', limit: 8 });
    expect(dialogText()).toContain('Dr Dina 1 is already a dentist on CaseCapture');

    await click(byText('Give them a role'));
    // Now on the first way with that account already chosen.
    expect(byId('add-search')).toBeNull();
    expect(dialogText()).toContain('Dr Dina 1');
    expect(byId('add-role')).not.toBeNull();
    expect((byText('Give this role') as HTMLButtonElement).disabled).toBe(false);
  });

  it('no hint for an email nobody has, or while the address is still incomplete', async () => {
    await openDialog();
    await click(byText('Someone new'));
    await write(byId<HTMLInputElement>('inv-email'), 'nobody');
    await act(async () => new Promise((r) => setTimeout(r, 500)));
    expect(usersList).not.toHaveBeenCalled();
    await write(byId<HTMLInputElement>('inv-email'), 'nobody@example.com');
    await until(() => usersList.mock.calls.length === 1);
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(dialogText()).not.toContain('This person already has an account');
  });
});

describe('Team → Invite someone (Arabic)', () => {
  it('shows both ways, the search texts and the confirm button in Arabic, and the role names in Arabic', async () => {
    await i18n.changeLanguage('ar');
    usersList.mockResolvedValue({ items: [dentist(1)], total: 1, nextCursor: null });
    await show();
    await click(buttons().find((b) => /دعوة شخص/.test(b.textContent ?? '')));
    expect(dialogText()).toContain('إضافة عضو إلى الفريق');
    expect(dialogText()).toContain('شخص لديه حساب بالفعل');
    expect(dialogText()).toContain('شخص جديد');
    expect(dialogText()).toContain('اكتب حرفين على الأقل');
    await typeSearch('dina');
    await until(() => dialogText().includes('Dr Dina 1'));
    expect(dialogText()).toContain('انضم');
    await click(byText(/Dr Dina 1/, dialog()!));
    expect([...byId<HTMLSelectElement>('add-role').options].map((o) => o.textContent)).toContain('المالك');
    expect(byText('منح هذا الدور')).toBeTruthy();
    // The dialog is laid out right-to-left through the page direction; nothing is hard-wired to the left.
    expect(dialog()!.innerHTML).not.toMatch(/\b(?:ml|mr|pl|pr|left|right)-\d/);
  });
});

describe('Team on a phone or tablet (cards): the row actions are still there', () => {
  it('shows the actions menu in the corner of every other member\'s card, with Remove inside it', async () => {
    // Below 768px the list is one card per member; the actions must not be lost there (the owner could not remove anyone from a tablet).
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    const second: StaffMemberDto = { ...OWNER, id: '00000000-0000-4000-8000-0000000000a2', name: 'Dr Second', email: 'second@example.com', role: 'support', mfaEnabled: false };
    teamGet.mockResolvedValue({ members: [OWNER, second], invites: [] });
    await show();
    const corners = [...document.querySelectorAll<HTMLElement>('[data-testid="card-actions"]')];
    const others = [second];
    const menus = corners.flatMap((c) => buttons(c)).filter((b) => /^Actions for /.test(b.getAttribute('aria-label') ?? ''));
    expect(menus.map((b) => b.getAttribute('aria-label'))).toEqual(others.map((m) => `Actions for ${m.name}`));
    // Never for yourself.
    expect(document.querySelector(`[aria-label="Actions for ${OWNER.name}"]`)).toBeNull();
    // The menu opens from the keyboard the way the other console tests open it (a pointer tap needs real pointer events).
    await act(async () => {
      menus[0]!.focus();
      menus[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    const remove = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => /Remove/i.test(norm(m.textContent)));
    expect(remove).toBeTruthy();
  });
});
