import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { PUSH_ACCOUNT_TYPES, PUSH_TEAM_TYPES, type PushPayload } from '@casecapture/shared';
import { useSettings } from '@/app/stores';
import { mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { installPushWorld, removePushWorld, world } from './pushHarness';

const mocks = vi.hoisted(() => ({
  loadNotifications: vi.fn(async () => undefined),
  refreshBilling: vi.fn(async () => undefined),
  refreshSession: vi.fn(async () => undefined),
  reloadSupport: vi.fn(),
  onTeamPulse: vi.fn(),
  playChime: vi.fn(() => true),
  armChime: vi.fn(() => () => undefined),
  refreshAnswers: vi.fn(),
}));
vi.mock('@/features/billing/store', () => ({ useBilling: { getState: () => ({ loadNotifications: mocks.loadNotifications, refresh: mocks.refreshBilling }) } }));
vi.mock('@/features/auth/session', () => ({ useSession: { getState: () => ({ refresh: mocks.refreshSession }) } }));
vi.mock('@/features/support/store', () => ({ reloadSupport: mocks.reloadSupport }));
vi.mock('@/features/team/lifecycle', () => ({ onTeamPulse: mocks.onTeamPulse }));
vi.mock('@/lib/chime', () => ({ playChime: mocks.playChime, armChime: mocks.armChime }));
vi.mock('@/features/patientPage/retention/answers', () => ({ refreshAnswers: mocks.refreshAnswers }));
vi.mock('./api', () => ({ pushApi: { key: vi.fn(), put: vi.fn(), remove: vi.fn() } }));

import { PushBridge, handlePushMessage, isAppPath } from './PushBridge';
import { usePush } from './store';

const payload: PushPayload = { type: 'shared_activity', teamCaseId: 'tc-1', fromName: 'Dr Mona', kind: 'comment', lang: 'en' };
let where = '';
function Where() {
  const l = useLocation();
  where = l.pathname + l.search;
  return null;
}

beforeAll(setupDom);
beforeEach(() => {
  Object.values(mocks).forEach((m) => m.mockClear());
  useSettings.setState({ notifySound: true });
  installPushWorld({ permission: 'default' });
  mount(
    <MemoryRouter initialEntries={['/cases']}>
      <Where />
      <PushBridge />
      <Routes>
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>,
  );
});
afterEach(() => {
  unmount();
  removePushWorld();
});

describe('what the service worker tells the open app', () => {
  it('a push refreshes the bell at once and lets the open team screens look again', () => {
    act(() => world.post({ type: 'cc-push', payload }));
    expect(mocks.loadNotifications).toHaveBeenCalledTimes(1);
    expect(mocks.onTeamPulse).toHaveBeenCalledTimes(1);
  });

  it('a tap on a notification goes to the case with the app\'s own router (no reload)', () => {
    act(() => world.post({ type: 'cc-push-click', url: '/cases/shared/tc-1?tab=journey&comments=p%3A1' }));
    expect(where).toBe('/cases/shared/tc-1?tab=journey&comments=p%3A1');
  });

  it('a replaced subscription is registered again', () => {
    const sync = vi.fn(async () => undefined);
    usePush.setState({ sync });
    act(() => world.post({ type: 'cc-push-changed' }));
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('ignores anything else: odd messages, a payload that does not match the contract, an address outside the app', () => {
    for (const odd of [null, undefined, 'text', 5, {}, { type: 'other' }, { type: 'cc-push' }, { type: 'cc-push', payload: { type: 'shared_turn' } }, { type: 'cc-push', payload: { ...payload, comment: 'x' } }]) {
      act(() => world.post(odd));
    }
    for (const url of ['https://evil.test/', '//evil.test', 'cases', undefined, 7]) {
      act(() => world.post({ type: 'cc-push-click', url }));
    }
    expect(mocks.loadNotifications).not.toHaveBeenCalled();
    expect(where).toBe('/cases');
  });

  it('stops listening when it goes away', () => {
    expect(world.listeners.size).toBe(1);
    unmount();
    expect(world.listeners.size).toBe(0);
  });
});

const accountPayload = (type: (typeof PUSH_ACCOUNT_TYPES)[number]): PushPayload => ({ type, lang: 'en' }) as PushPayload;

describe('what each kind of notification refreshes', () => {
  it('every account notice refreshes the bell and NOT the team screens', () => {
    for (const type of PUSH_ACCOUNT_TYPES) {
      mocks.loadNotifications.mockClear();
      act(() => world.post({ type: 'cc-push', payload: accountPayload(type) }));
      expect(mocks.loadNotifications, type).toHaveBeenCalledTimes(1);
    }
    expect(mocks.onTeamPulse).not.toHaveBeenCalled();
  });

  it('every team notice refreshes the bell and the team screens', () => {
    for (const type of PUSH_TEAM_TYPES) {
      mocks.loadNotifications.mockClear();
      mocks.onTeamPulse.mockClear();
      act(() => world.post({ type: 'cc-push', payload: { ...payload, type } }));
      expect(mocks.loadNotifications, type).toHaveBeenCalledTimes(1);
      expect(mocks.onTeamPulse, type).toHaveBeenCalledTimes(1);
    }
    expect(mocks.reloadSupport).not.toHaveBeenCalled();
    expect(mocks.refreshBilling).not.toHaveBeenCalled();
    expect(mocks.refreshSession).not.toHaveBeenCalled();
  });

  it('a support reply makes the support chat look again (its unread count, or the new message), and nothing else', () => {
    act(() => world.post({ type: 'cc-push', payload: accountPayload('support_reply') }));
    expect(mocks.reloadSupport).toHaveBeenCalledTimes(1);
    expect(mocks.refreshBilling).not.toHaveBeenCalled();
    expect(mocks.refreshSession).not.toHaveBeenCalled();
  });

  it('a rejected payment and a plan that ends soon load the billing data again; an approved payment, a level and a reward leave that to the bell (which refreshes the licence card itself)', () => {
    for (const type of ['payment_rejected', 'subscription_expiring'] as const) {
      mocks.refreshBilling.mockClear();
      act(() => world.post({ type: 'cc-push', payload: accountPayload(type) }));
      expect(mocks.refreshBilling, type).toHaveBeenCalledTimes(1);
    }
    mocks.refreshBilling.mockClear();
    for (const type of ['payment_approved', 'level_reached', 'referral_reward', 'stage_specialist'] as const) {
      act(() => world.post({ type: 'cc-push', payload: accountPayload(type) }));
    }
    expect(mocks.refreshBilling).not.toHaveBeenCalled();
    expect(mocks.loadNotifications).toHaveBeenCalledTimes(4 + 2);
  });

  it('a staff role refreshes the session (so the console door opens)', () => {
    act(() => world.post({ type: 'cc-push', payload: accountPayload('team_promoted') }));
    expect(mocks.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('a refresh that fails never turns into an error', async () => {
    mocks.refreshBilling.mockRejectedValueOnce(new Error('offline'));
    mocks.loadNotifications.mockRejectedValueOnce(new Error('offline'));
    mocks.reloadSupport.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    act(() => world.post({ type: 'cc-push', payload: accountPayload('payment_rejected') }));
    act(() => world.post({ type: 'cc-push', payload: accountPayload('support_reply') }));
    await act(async () => undefined);
    expect(mocks.refreshBilling).toHaveBeenCalledTimes(1);
  });
});

describe('the chime while the app is open', () => {
  it('plays for every kind of notification (team and account) and arms itself once the app is mounted', () => {
    expect(mocks.armChime).toHaveBeenCalledTimes(1);
    act(() => world.post({ type: 'cc-push', payload }));
    act(() => world.post({ type: 'cc-push', payload: accountPayload('payment_approved') }));
    expect(mocks.playChime).toHaveBeenCalledTimes(2);
  });

  it('is silent when the dentist switched the sound off in Settings (the bell still refreshes)', () => {
    useSettings.setState({ notifySound: false });
    act(() => world.post({ type: 'cc-push', payload: accountPayload('support_reply') }));
    expect(mocks.playChime).not.toHaveBeenCalled();
    expect(mocks.loadNotifications).toHaveBeenCalledTimes(1);
  });

  it('does not chime for a message that is not a notification of ours', () => {
    act(() => world.post({ type: 'cc-push', payload: { type: 'payment_rejected', lang: 'en', note: 'secret' } }));
    act(() => world.post({ type: 'cc-push-click', url: '/subscription' }));
    act(() => world.post({ type: 'cc-push-changed' }));
    expect(mocks.playChime).not.toHaveBeenCalled();
  });
});

describe('helpers', () => {
  it('isAppPath accepts only an address inside the app', () => {
    expect(isAppPath('/cases/shared')).toBe(true);
    expect(isAppPath('//x.test')).toBe(false);
    expect(isAppPath('https://x.test')).toBe(false);
    expect(isAppPath(3)).toBe(false);
  });

  it('handlePushMessage never throws on rubbish', () => {
    expect(() => handlePushMessage(undefined, vi.fn())).not.toThrow();
    expect(() => handlePushMessage(Symbol('x'), vi.fn())).not.toThrow();
  });
});

describe('a patient answered on their page', () => {
  it.each(['patient_answer', 'patient_call'] as const)('%s makes the list at the top of Cases look again, and the bell and the chime work as usual', (type) => {
    act(() => world.post({ type: 'cc-push', payload: { type, lang: 'en' } }));
    expect(mocks.refreshAnswers).toHaveBeenCalledTimes(1);
    expect(mocks.loadNotifications).toHaveBeenCalledTimes(1);
    expect(mocks.playChime).toHaveBeenCalledTimes(1);
    expect(mocks.onTeamPulse).not.toHaveBeenCalled();
  });

  it('other notices leave the list alone, and a patient\'s own "news" push is not for this app', () => {
    act(() => world.post({ type: 'cc-push', payload: accountPayload('support_reply') }));
    act(() => world.post({ type: 'cc-push', payload: { type: 'patient_news', page: 'abcdefghijklmnop', lang: 'en' } }));
    expect(mocks.refreshAnswers).not.toHaveBeenCalled();
  });
});
