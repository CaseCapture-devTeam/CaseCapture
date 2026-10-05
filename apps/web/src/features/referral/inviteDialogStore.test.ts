import { beforeEach, describe, expect, it, vi } from 'vitest';

const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: track }));
const load = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./store', () => ({ useReferral: { getState: () => ({ load }) } }));

import { openInviteDialog, useInviteDialog } from './inviteDialogStore';

beforeEach(() => {
  track.mockClear();
  load.mockClear();
  useInviteDialog.setState({ open: false });
});

describe('the invite pop-up', () => {
  it('counts invite_open once each time any button opens it, with no specialty or other detail', () => {
    openInviteDialog();
    expect(useInviteDialog.getState().open).toBe(true);
    expect(track.mock.calls).toEqual([['invite_open']]);
    expect(load).toHaveBeenCalledTimes(1);
    useInviteDialog.getState().set(false);
    expect(track).toHaveBeenCalledTimes(1); // closing counts nothing
    openInviteDialog();
    expect(track).toHaveBeenCalledTimes(2);
  });
});
