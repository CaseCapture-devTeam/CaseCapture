import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openUserDb } from '@/storage/db';
import type { AccountState, UnlockResult } from './accountLock';

const mocks = vi.hoisted(() => ({
  state: vi.fn(async (): Promise<AccountState> => 'password'),
  unlock: vi.fn(async (_password: string): Promise<UnlockResult> => 'opened'),
}));
vi.mock('./accountLock', async (orig) => ({
  ...(await orig<typeof import('./accountLock')>()),
  accountState: mocks.state,
  unlockWithPassword: mocks.unlock,
}));

import SharedCaseView from './SharedCaseView';
import SharedWithMe from './SharedWithMe';
import { dropAllTeam, nudgeTeam } from './cache';
import { saveTeamKey } from './keys';
import type { World } from './teamHarness';
import { flush, harness, resetTeamTest, setLanguage } from './testKit';
import { sharedWorld, signInAs } from './uiWorld';

/**
 * "Open it now with your password": the small form under the "Waiting for the app" sentence of a colleague's waiting case (list card and case page). The account lock
 * itself is tried in accountLock.test.ts and accountLock.scenario.test.ts; here the screen is tried with the answers the lock can give.
 */

const h = harness();
let w: World | null = null;
const list = (
  <Routes>
    <Route path="/cases/shared" element={<SharedWithMe />} />
    <Route path="/cases/shared/:id" element={<div>case page</div>} />
  </Routes>
);
const page = (
  <Routes>
    <Route path="/cases/shared/:id" element={<SharedCaseView />} />
    <Route path="/cases/shared" element={<div data-where="list">list</div>} />
  </Routes>
);
async function until(ok: () => boolean, ms = 4000): Promise<void> {
  for (let waited = 0; waited < ms && !ok(); waited += 100) await flush(100);
}

/** A colleague on a device that has not opened the case yet (no key here). */
async function waitingColleague() {
  const world = await sharedWorld({ as: 'member' });
  w = world.w;
  await openUserDb(world.col.dbId);
  await dropAllTeam();
  return world;
}
const field = () => h.q('[data-open-now] input')! as HTMLInputElement;
const submit = async (typed = 'my-password', label = 'Open') => {
  await h.type(field(), typed);
  await h.click(h.btn(label));
  await flush(100);
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  mocks.state.mockReset();
  mocks.state.mockImplementation(async () => 'password');
  mocks.unlock.mockReset();
  mocks.unlock.mockImplementation(async () => 'opened');
  await setLanguage('en');
});
afterEach(async () => {
  await h.unmount();
  resetTeamTest();
  await w?.cleanup();
  w = null;
  await setLanguage('en');
});

describe('on a waiting case in Shared with me', () => {
  it('a colleague sees a password field and an Open button under the "Waiting for the app" sentence, and the invite-link line stays', async () => {
    const world = await waitingColleague();
    await h.mount(list, '/cases/shared');
    await flush(300);
    const card = h.q(`[data-shared-case="${world.teamCaseId}"]`)!;
    const text = card.textContent ?? '';
    expect(card.hasAttribute('data-locked')).toBe(true);
    expect(text).toContain(
      'Waiting for Dr. Lead’s app to open once. The case opens here by itself.',
    );
    expect(text).toContain('Open it now with your password');
    expect(text).toContain('Have an invite link? Open it on this device.');
    const input = field();
    expect(input.type).toBe('password');
    expect(input.getAttribute('autocomplete')).toBe('current-password');
    expect(card.querySelector('label')!.textContent).toBe('Open it now with your password');
    expect(h.btn('Show password')).toBeDefined();
    // The sentence comes before the form, the link line after it.
    expect(text.indexOf('Waiting for Dr. Lead’s app')).toBeLessThan(text.indexOf('Open it now'));
    expect(text.indexOf('Open it now')).toBeLessThan(text.indexOf('Have an invite link?'));
    expect(h.btn('Open')!.getAttribute('type')).toBe('submit');
    expect(h.btn('Open')!.hasAttribute('disabled')).toBe(true);
    // Nothing was tried yet and no password sentence about a stage shows.
    expect(mocks.unlock).not.toHaveBeenCalled();
    expect(text).not.toContain('That password is not right.');
  });

  it('the Show password button turns the field into plain text and back', async () => {
    await waitingColleague();
    await h.mount(list, '/cases/shared');
    await flush(300);
    await h.click(h.btn('Show password'));
    expect(field().type).toBe('text');
    await h.click(h.btn('Hide password'));
    expect(field().type).toBe('password');
  });

  it('a wrong password says so next to the field and keeps what was typed, so a slip can be mended', async () => {
    await waitingColleague();
    mocks.unlock.mockImplementation(async () => 'wrong');
    await h.mount(list, '/cases/shared');
    await flush(300);
    await submit('typed-wrong');
    expect(mocks.unlock).toHaveBeenCalledWith('typed-wrong');
    expect(h.q('[data-open-now]')!.textContent).toContain('That password is not right.');
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(field().value).toBe('typed-wrong');
    expect(h.q('[data-locked]')).not.toBeNull();
    expect(h.body()).not.toContain('Your password is accepted');
  });

  it('too many tries, and a connection problem, each have their own plain words', async () => {
    await waitingColleague();
    mocks.unlock.mockImplementation(async () => 'too_many');
    await h.mount(list, '/cases/shared');
    await flush(300);
    await submit();
    expect(h.q('[data-open-now]')!.textContent).toContain('Too many tries. Wait a few minutes and try again.');
    mocks.unlock.mockImplementation(async () => 'offline');
    await h.click(h.btn('Open'));
    await flush(100);
    expect(h.q('[data-open-now]')!.textContent).toContain('Could not open it. Check your connection and try again.');
    expect(h.q('[data-open-now]')!.textContent).not.toContain('Too many tries');
  });

  it('the right password but no box for this case yet: the card stays and says it opens by itself in a moment, naming the lead', async () => {
    const world = await waitingColleague();
    await h.mount(list, '/cases/shared');
    await flush(300);
    await submit('right-one');
    expect(mocks.unlock).toHaveBeenCalledWith('right-one');
    const card = h.q(`[data-shared-case="${world.teamCaseId}"]`)!;
    expect(card.hasAttribute('data-locked')).toBe(true);
    expect(card.textContent).toContain(
      'Your password is accepted. This case opens by itself in a moment, as soon as Dr. Lead’s device or another device of yours is online.',
    );
    expect(card.textContent).toContain('Waiting for Dr. Lead’s app to open once.');
    expect(card.textContent).toContain('Have an invite link? Open it on this device.');
    expect(h.q('[data-open-now]')).toBeNull();
    expect(h.q('input[type="password"]')).toBeNull();
  });

  it('the right password and a box for this case: the list reloads and the case opens', async () => {
    const world = await waitingColleague();
    mocks.unlock.mockImplementation(async () => {
      // What the account's private half does: the box opens, the key is kept, the screens list again.
      await saveTeamKey(world.teamCaseId, world.key);
      nudgeTeam();
      return 'opened';
    });
    await h.mount(list, '/cases/shared');
    await flush(300);
    expect(h.q('[data-locked]')).not.toBeNull();
    await submit();
    await until(() => !h.q('[data-locked]'));
    const card = h.q(`[data-shared-case="${world.teamCaseId}"]`)!;
    expect(card.hasAttribute('data-locked')).toBe(false);
    expect(card.querySelector('a')).not.toBeNull();
    expect(h.body()).not.toContain('Waiting for Dr. Lead’s app');
    expect(h.body()).not.toContain('Open it now with your password');
  });

  it('the form is hidden while this device already holds the account lock (only the waiting sentence shows), and while nothing can be said', async () => {
    await waitingColleague();
    for (const state of ['open', 'unknown'] as const) {
      mocks.state.mockImplementation(async () => state);
      await h.mount(list, '/cases/shared');
      await flush(300);
      const text = h.q('[data-locked]')!.textContent ?? '';
      expect(text, state).toContain('Waiting for Dr. Lead’s app to open once.');
      expect(text, state).toContain('Have an invite link? Open it on this device.');
      expect(text, state).not.toContain('Open it now');
      expect(h.q('input[type="password"]'), state).toBeNull();
      await h.unmount();
    }
  });

  it('the form shows where the server has no lock yet, too', async () => {
    await waitingColleague();
    mocks.state.mockImplementation(async () => 'none');
    await h.mount(list, '/cases/shared');
    await flush(300);
    expect(h.q('[data-open-now]')).not.toBeNull();
  });

  it("the lead's waiting card has no password form at all, and keeps its Stop sharing button", async () => {
    const world = await sharedWorld({ as: 'lead' });
    w = world.w;
    const second = world.w.device(world.lead);
    await openUserDb(second.dbId);
    signInAs(second);
    await h.mount(list, '/cases/shared');
    await flush(300);
    const card = h.q(`[data-shared-case="${world.teamCaseId}"]`)!;
    expect(card.hasAttribute('data-locked')).toBe(true);
    expect(h.q('[data-open-now]')).toBeNull();
    expect(card.textContent).not.toContain('Open it now');
    expect(card.textContent).toContain('A case you shared from another device');
    expect(h.btn('Stop sharing')).toBeDefined();
    expect(mocks.state).not.toHaveBeenCalled();
  });

  it('reads in Arabic with no raw keys or blanks, for every answer', async () => {
    await setLanguage('ar');
    await waitingColleague();
    mocks.unlock.mockImplementation(async () => 'wrong');
    await h.mount(list, '/cases/shared');
    await flush(300);
    let text = h.q('[data-locked]')!.textContent ?? '';
    expect(text).toContain('افتحها الآن بكلمة مرورك');
    expect(h.btn('فتح')).toBeDefined();
    expect(h.q('[data-open-now] input')!.getAttribute('autocomplete')).toBe('current-password');
    await submit('x', 'فتح');
    expect(h.q('[data-open-now]')!.textContent).toContain('كلمة المرور غير صحيحة.');
    mocks.unlock.mockImplementation(async () => 'too_many');
    await h.click(h.btn('فتح'));
    await flush(100);
    expect(h.q('[data-open-now]')!.textContent).toContain('محاولات كثيرة. انتظر بضع دقائق ثم حاول مرة أخرى.');
    mocks.unlock.mockImplementation(async () => 'failed');
    await h.click(h.btn('فتح'));
    await flush(100);
    expect(h.q('[data-open-now]')!.textContent).toContain('تعذّر الفتح. تحقق من اتصالك بالإنترنت وحاول مرة أخرى.');
    mocks.unlock.mockImplementation(async () => 'opened');
    await h.click(h.btn('فتح'));
    await flush(100);
    text = h.q('[data-locked]')!.textContent ?? '';
    expect(text).toContain('تم قبول كلمة المرور. ستُفتح هذه الحالة تلقائيًا بعد قليل، بمجرد أن يتصل جهاز');
    expect(text).toContain('Dr. Lead');
    expect(h.body()).not.toMatch(/\{\{|team\./);
  });
});

describe('on the page of a waiting case', () => {
  it('a colleague sees the same form under the "Waiting for the app" sentence; the right password with a box opens the case', async () => {
    const world = await waitingColleague();
    mocks.unlock.mockImplementation(async () => {
      await saveTeamKey(world.teamCaseId, world.key);
      nudgeTeam();
      return 'opened';
    });
    await h.mount(page, `/cases/shared/${world.teamCaseId}`);
    await until(() => h.body().includes('Waiting for Dr. Lead’s app'));
    await flush(200);
    const text = h.body();
    expect(text).toContain('A case from Dr. Lead');
    expect(text).toContain(
      'Waiting for Dr. Lead’s app to open once. The case opens here by itself.',
    );
    expect(text).toContain('Open it now with your password');
    expect(text).toContain('Have an invite link? Open it on this device.');
    expect(field().getAttribute('autocomplete')).toBe('current-password');
    expect(h.btn('Stop sharing')).toBeUndefined();
    await submit();
    await until(() => !h.body().includes('Waiting for Dr. Lead’s app'));
    expect(h.body()).not.toContain('Waiting for Dr. Lead’s app');
    expect(h.body()).not.toContain('Open it now with your password');
    expect(h.q('[data-where="list"]')).toBeNull();
  });

  it('a wrong password shows the error on the page; a right one with no box yet says it opens in a moment', async () => {
    const world = await waitingColleague();
    mocks.unlock.mockImplementation(async () => 'wrong');
    await h.mount(page, `/cases/shared/${world.teamCaseId}`);
    await until(() => h.body().includes('Waiting for Dr. Lead’s app'));
    await flush(200);
    await submit('nope');
    expect(h.body()).toContain('That password is not right.');
    mocks.unlock.mockImplementation(async () => 'opened');
    await h.click(h.btn('Open'));
    await flush(100);
    expect(h.body()).toContain(
      'Your password is accepted. This case opens by itself in a moment, as soon as Dr. Lead’s device or another device of yours is online.',
    );
    expect(h.body()).toContain('Waiting for Dr. Lead’s app to open once.');
    expect(h.q('input[type="password"]')).toBeNull();
  });

  it('the lead who shared from another device gets no form on the page; the account lock already open shows only the waiting sentence', async () => {
    const lead = await sharedWorld({ as: 'lead' });
    w = lead.w;
    const second = lead.w.device(lead.lead);
    await openUserDb(second.dbId);
    signInAs(second);
    await h.mount(page, `/cases/shared/${lead.teamCaseId}`);
    await until(() => h.body().includes('shared from another device'));
    expect(h.q('[data-open-now]')).toBeNull();
    expect(h.body()).not.toContain('Open it now');
    await h.unmount();
    await w.cleanup();

    const world = await waitingColleague();
    mocks.state.mockImplementation(async () => 'open');
    await h.mount(page, `/cases/shared/${world.teamCaseId}`);
    await until(() => h.body().includes('Waiting for Dr. Lead’s app'));
    await flush(200);
    expect(h.body()).toContain('Have an invite link? Open it on this device.');
    expect(h.body()).not.toContain('Open it now');
  });

  it('reads in Arabic on the page too', async () => {
    await setLanguage('ar');
    const world = await waitingColleague();
    await h.mount(page, `/cases/shared/${world.teamCaseId}`);
    await until(() => h.body().includes('بانتظار أن يفتح تطبيق'));
    await flush(200);
    expect(h.body()).toContain('افتحها الآن بكلمة مرورك');
    expect(h.btn('فتح')).toBeDefined();
    expect(h.body()).not.toMatch(/\{\{|team\./);
  });
});
