import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_BOX_CHARS, type TeamLinkDto } from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';
import { db, openUserDb } from '@/storage/db';
import { teamKeyRow, teamLinkRow } from '../keys';
import { secretsBytes } from './crypto';
import { recoverLinkKey } from './service';

/**
 * Finding the case key again when the address lost its `#` part (service.ts `recoverLinkKey`): what this device itself keeps first, then the link's copy locked for the dentist's account.
 */

const LINK = 'LINKIDLINKIDLINK';
const CASE = 'CASEIDCASEIDCASE';
const KEY = 'A'.repeat(43);
const BOX = 'B'.repeat(TEAM_BOX_CHARS);

const caseDto = { case: { id: CASE } } as never;
const dto = (over: Partial<TeamLinkDto> = {}): TeamLinkDto => ({ id: LINK, createdAt: 1, lastUsedAt: null, linkBox: BOX, ...over });

function deps(over: { open?: () => Promise<unknown>; read?: () => Promise<TeamLinkDto | null>; box?: Uint8Array | null } = {}) {
  const open = vi.fn(over.open ?? (async () => caseDto));
  const read = vi.fn(over.read ?? (async () => dto()));
  const openBox = vi.fn(async () => (over.box === undefined ? secretsBytes(KEY) : over.box));
  return { open, read, openBox, args: { linkId: LINK, teamCaseId: null as string | null, api: { open } as never, lead: { read } as never, openBox } };
}

beforeEach(async () => {
  await openUserDb('recover-test-user');
  await db.kv.clear();
  await db.cases.clear();
});

describe('recoverLinkKey', () => {
  it('opens the link\'s copy locked for the account, and learns the case from the link when the address lost it', async () => {
    const d = deps();
    expect(await recoverLinkKey(d.args)).toEqual({ caseKey: KEY, teamCaseId: CASE });
    expect(d.open).toHaveBeenCalledWith(LINK, 0);
    expect(d.read).toHaveBeenCalledWith(CASE);
    expect(d.openBox).toHaveBeenCalledWith(BOX);
  });

  it('uses the case the address named when it has one', async () => {
    const d = deps();
    await recoverLinkKey({ ...d.args, teamCaseId: CASE });
    expect(d.open).toHaveBeenCalledWith(CASE, 0);
  });

  it('prefers what this device itself keeps for the link (no account lock needed)', async () => {
    await db.kv.put({ key: teamLinkRow(CASE), value: { linkId: LINK, caseKey: KEY, at: 1 } });
    const d = deps();
    expect(await recoverLinkKey(d.args)).toEqual({ caseKey: KEY, teamCaseId: CASE });
    expect(d.read).not.toHaveBeenCalled();
  });

  it('a secret kept for ANOTHER link of the case is not this link\'s', async () => {
    await db.kv.put({ key: teamLinkRow(CASE), value: { linkId: 'OTHEROTHEROTHER1', caseKey: 'C'.repeat(43), at: 1 } });
    const d = deps();
    expect(await recoverLinkKey(d.args)).toEqual({ caseKey: KEY, teamCaseId: CASE });
  });

  it('a device that holds the case itself (the lead\'s own device) has the key without asking the server', async () => {
    await db.kv.put({ key: teamKeyRow(CASE), value: KEY });
    const d = deps();
    expect(await recoverLinkKey(d.args)).toEqual({ caseKey: KEY, teamCaseId: CASE });
    expect(d.read).not.toHaveBeenCalled();
  });

  it('no key (and still the case id) when the account copy cannot be opened here, the link has none, or it belongs to another link', async () => {
    expect(await recoverLinkKey(deps({ box: null }).args)).toEqual({ caseKey: null, teamCaseId: CASE });
    expect(await recoverLinkKey(deps({ read: async () => dto({ linkBox: null }) }).args)).toEqual({ caseKey: null, teamCaseId: CASE });
    expect(await recoverLinkKey(deps({ read: async () => dto({ id: 'OTHEROTHEROTHER1' }) }).args)).toEqual({ caseKey: null, teamCaseId: CASE });
    expect(await recoverLinkKey(deps({ read: async () => null }).args)).toEqual({ caseKey: null, teamCaseId: CASE });
    expect(await recoverLinkKey(deps({ box: new Uint8Array(10) }).args)).toEqual({ caseKey: null, teamCaseId: CASE });
  });

  it('an account that is not the link\'s owner gets the server\'s 404, not a key (and the box is never touched)', async () => {
    const d = deps({ open: async () => Promise.reject(new ApiError(404, 'team_link_gone')) });
    await expect(recoverLinkKey(d.args)).rejects.toMatchObject({ status: 404 });
    expect(d.openBox).not.toHaveBeenCalled();
  });

  it('no connection is reported, other trouble with the dentist\'s own route only means there is no key to find', async () => {
    await expect(recoverLinkKey(deps({ read: async () => Promise.reject(new ApiError(0, 'offline')) }).args)).rejects.toMatchObject({ status: 0 });
    expect(await recoverLinkKey(deps({ read: async () => Promise.reject(new ApiError(404, 'team_case_gone')) }).args)).toEqual({ caseKey: null, teamCaseId: CASE });
  });
});
