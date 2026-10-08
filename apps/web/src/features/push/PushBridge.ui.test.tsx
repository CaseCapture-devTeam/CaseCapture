import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { PushPayload } from '@casecapture/shared';
import { mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { installPushWorld, removePushWorld, world } from './pushHarness';

const mocks = vi.hoisted(() => ({ loadNotifications: vi.fn(async () => undefined), onTeamPulse: vi.fn() }));
vi.mock('@/features/billing/store', () => ({ useBilling: { getState: () => ({ loadNotifications: mocks.loadNotifications }) } }));
vi.mock('@/features/team/lifecycle', () => ({ onTeamPulse: mocks.onTeamPulse }));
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
  mocks.loadNotifications.mockClear();
  mocks.onTeamPulse.mockClear();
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
