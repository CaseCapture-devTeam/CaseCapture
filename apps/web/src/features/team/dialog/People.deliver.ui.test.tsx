import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, harness, setLanguage } from '../testKit';
import type { TeamMember } from '../journal';
import { MemberList } from './People';

/** "Deliver now" on a colleague who has no key yet: the lead's own way to hurry the delivery, with the result written next to the person. */

const h = harness();
const member = (userId: string, keyReady?: boolean): TeamMember => ({ userId, name: `Dr. ${userId}`, role: 'contributor', joinedAt: Date.UTC(2026, 9, 14), stageIds: [], ...(keyReady === undefined ? {} : { keyReady }) });
const show = (members: TeamMember[], onDeliver?: (m: TeamMember) => Promise<'delivered' | 'waiting' | 'failed'>) =>
  h.mount(<MemberList members={members} reload={() => undefined} stages={[]} busyId={null} onRole={() => undefined} onStages={async () => true} onRemove={() => undefined} {...(onDeliver ? { onDeliver } : {})} />);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => setLanguage('en'));
afterEach(async () => {
  await h.unmount();
  await setLanguage('en');
});

describe('Deliver now', () => {
  it('is on the row of a colleague with no key, and nowhere else', async () => {
    await show([member('a', false), member('b', true), member('c')], async () => 'delivered');
    expect(h.all('[data-testid="team-deliver-now"]')).toHaveLength(1);
    expect(h.q('[data-member="a"] [data-testid="team-deliver-now"]')?.textContent).toBe('Deliver now');
    expect(h.q('[data-member="a"]')!.textContent).toContain('Their app needs to open once.');
  });

  it('is not offered when the screen cannot deliver', async () => {
    await show([member('a', false)]);
    expect(h.q('[data-testid="team-deliver-now"]')).toBeNull();
    expect(h.q('[data-testid="team-waiting-device"]')).not.toBeNull();
  });

  it.each([
    ['delivered', 'Delivered. The case opens for them.'],
    ['waiting', 'Not yet. Their app has not opened since you added them. It arrives by itself when it does.'],
    ['failed', 'Could not deliver just now. Check your connection and try again.'],
  ] as const)('writes what came of it (%s)', async (result, words) => {
    const run = vi.fn(async () => result);
    await show([member('a', false)], run);
    await h.click(h.q('[data-testid="team-deliver-now"]'));
    await flush(50);
    expect(run).toHaveBeenCalledTimes(1);
    expect(h.q('[data-testid="team-deliver-result"]')!.textContent).toBe(words);
    expect(h.q('[data-testid="team-deliver-result"]')!.getAttribute('role')).toBe('status');
  });

  it('shows a working label and cannot be pressed twice while it runs', async () => {
    let finish: (v: 'delivered') => void = () => undefined;
    const run = vi.fn(() => new Promise<'delivered'>((r) => (finish = r)));
    await show([member('a', false)], run);
    await h.click(h.q('[data-testid="team-deliver-now"]'));
    const button = h.q('[data-testid="team-deliver-now"]') as HTMLButtonElement;
    expect(button.textContent).toBe('Delivering…');
    expect(button.disabled).toBe(true);
    finish('delivered');
    await flush(50);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('reads in Arabic', async () => {
    await setLanguage('ar');
    await show([member('a', false)], async () => 'waiting');
    expect(h.q('[data-testid="team-deliver-now"]')!.textContent).toBe('سلّمها الآن');
    await h.click(h.q('[data-testid="team-deliver-now"]'));
    await flush(50);
    expect(h.body()).not.toMatch(/\{\{|team\./);
    expect(h.q('[data-testid="team-deliver-result"]')!.textContent).toContain('ليس بعد');
  });
});
