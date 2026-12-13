import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChargeResponse } from '@casecapture/shared';
import { ApiError, api } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { authoriseCharge, authoriseExport, ensurePageCharged, ensureTeamCharged, ensureVideoCharged, ensureVideoCleanCharged } from './onlineCharge';
import { useQuotaDialog } from './quotaDialogState';

const CASE = { id: 'c1', syncId: '00000000-0000-4000-8000-000000000001' };
const answer = (over: Partial<ChargeResponse> = {}): ChargeResponse => ({
  source: 'trial',
  charged: 0,
  alreadyCharged: false,
  cycle: 1,
  reason: 'first',
  chargedAt: 1_800_000_000_000,
  licence: 'fresh-licence',
  ...over,
});

let online = true;
const applyLicence = vi.fn(async () => undefined);
const refresh = vi.fn(async () => undefined);

beforeEach(() => {
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  applyLicence.mockClear();
  refresh.mockClear();
  useSession.setState({ applyLicence, refresh } as never);
  useQuotaDialog.getState().hide();
});
afterEach(() => vi.restoreAllMocks());

describe('authoriseCharge()', () => {
  it('asks the server, applies the fresh licence card and reports the cycle and time of the charge', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer({ source: 'wallet', charged: 500, cycle: 2, reason: 'photos_replaced' }));
    const r = await authoriseCharge(CASE, 2, 'photos_replaced');
    expect(charge).toHaveBeenCalledWith({ caseRef: CASE.syncId, cycle: 2, reason: 'photos_replaced' });
    expect(applyLicence).toHaveBeenCalledWith('fresh-licence');
    expect(r).toEqual({ ok: true, cycle: 2, reason: 'photos_replaced', chargedAt: 1_800_000_000_000, alreadyCharged: false, source: 'wallet' });
  });

  it('cycle 1 always says "first"', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer());
    await authoriseCharge(CASE, 1, 'window_expired');
    expect(charge).toHaveBeenCalledWith({ caseRef: CASE.syncId, cycle: 1, reason: 'first' });
  });

  it('offline: never calls the server, nothing is charged', async () => {
    online = false;
    const charge = vi.spyOn(api, 'charge');
    expect(await authoriseCharge(CASE, 1, 'first')).toEqual({ ok: false, why: 'offline' });
    expect(charge).not.toHaveBeenCalled();
    expect(applyLicence).not.toHaveBeenCalled();
  });

  it('a network failure or an unreachable server is "offline" (the retry is safe: the server charges once)', async () => {
    vi.spyOn(api, 'charge').mockRejectedValueOnce(new ApiError(0, 'offline')).mockRejectedValueOnce(new ApiError(503, 'offline'));
    expect(await authoriseCharge(CASE, 1, 'first')).toEqual({ ok: false, why: 'offline' });
    expect(await authoriseCharge(CASE, 1, 'first')).toEqual({ ok: false, why: 'offline' });
    expect(applyLicence).not.toHaveBeenCalled();
  });

  it('a retry after the server already charged takes nothing twice and still succeeds', async () => {
    vi.spyOn(api, 'charge').mockRejectedValueOnce(new ApiError(0, 'offline')).mockResolvedValueOnce(answer({ alreadyCharged: true }));
    expect((await authoriseCharge(CASE, 1, 'first')).ok).toBe(false);
    expect(await authoriseCharge(CASE, 1, 'first')).toMatchObject({ ok: true, alreadyCharged: true });
  });

  it('402 no_allowance opens the out-of-cases dialog with the reason the server gave', async () => {
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(402, 'no_allowance', 'no', { reason: 'limit_reached', canTopUp: 'true' }));
    expect(await authoriseCharge(CASE, 1, 'first')).toEqual({ ok: false, why: 'no_allowance', reason: 'limit_reached' });
    expect(useQuotaDialog.getState().reason).toBe('limit_reached');
    expect(refresh).toHaveBeenCalled();
    expect(applyLicence).not.toHaveBeenCalled();
  });

  it('402 no_allowance in a dialog of its own (quiet: a share link) answers the same but does not open the global dialog', async () => {
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(402, 'no_allowance', 'no', { reason: 'trial_exhausted', canTopUp: 'false' }));
    expect(await authoriseCharge(CASE, 1, 'first', { quiet: true })).toEqual({ ok: false, why: 'no_allowance', reason: 'trial_exhausted' });
    expect(useQuotaDialog.getState().reason).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  it('quiet changes nothing in the request itself: a share link asks exactly what an export asks', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer());
    await authoriseCharge(CASE, 1, 'first', { quiet: true });
    expect(charge).toHaveBeenCalledWith({ caseRef: CASE.syncId, cycle: 1, reason: 'first' });
  });

  it('any other refusal is reported with its code and nothing is applied', async () => {
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(403, 'account_suspended'));
    expect(await authoriseCharge(CASE, 1, 'first')).toEqual({ ok: false, why: 'error', code: 'account_suspended' });
    expect(useQuotaDialog.getState().reason).toBeNull();
  });

  it('single-flight: a double tap shares one call per case; afterwards the next request is a new call', async () => {
    let release: (v: ChargeResponse) => void = () => undefined;
    const charge = vi.spyOn(api, 'charge').mockImplementation(() => new Promise<ChargeResponse>((resolve) => (release = resolve)));
    const a = authoriseCharge(CASE, 1, 'first');
    const b = authoriseCharge(CASE, 1, 'first');
    expect(a).toBe(b);
    await Promise.resolve();
    release(answer());
    expect(await a).toMatchObject({ ok: true });
    expect(charge).toHaveBeenCalledTimes(1);
    charge.mockResolvedValue(answer({ alreadyCharged: true }));
    await authoriseCharge(CASE, 1, 'first');
    expect(charge).toHaveBeenCalledTimes(2);
  });
});

describe('authoriseExport()', () => {
  it('a free re-export works fully offline: no network call at all', async () => {
    online = false;
    const charge = vi.spyOn(api, 'charge');
    expect(await authoriseExport({ kind: 'free' }, CASE)).toEqual({ ok: true, charge: null });
    expect(charge).not.toHaveBeenCalled();
  });

  it('a new paid export is blocked offline: nothing is exported or charged', async () => {
    online = false;
    const charge = vi.spyOn(api, 'charge');
    expect(await authoriseExport({ kind: 'charge', cycle: 1, reason: 'first' }, CASE)).toEqual({ ok: false, why: 'offline' });
    expect(charge).not.toHaveBeenCalled();
  });

  it('a new paid export online: the server takes the case first and the result carries the charge to remember', async () => {
    vi.spyOn(api, 'charge').mockResolvedValue(answer({ cycle: 3, reason: 'window_expired' }));
    const r = await authoriseExport({ kind: 'charge', cycle: 2, reason: 'window_expired' }, CASE);
    expect(r).toMatchObject({ ok: true, charge: { cycle: 3, chargedAt: 1_800_000_000_000 } });
  });

  it('402 stops the export and opens the dialog', async () => {
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(402, 'no_allowance', 'no', { reason: 'trial_exhausted' }));
    expect(await authoriseExport({ kind: 'charge', cycle: 1, reason: 'first' }, CASE)).toMatchObject({ ok: false, why: 'no_allowance' });
    expect(useQuotaDialog.getState().reason).toBe('trial_exhausted');
  });

  it('a plan used up on the licence card still asks the server (a paid renewal may start there); success proceeds', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer({ cycle: 2, reason: 'window_expired' }));
    const blocked = { kind: 'blocked', reason: 'limit_reached', cycle: 2, chargeReason: 'window_expired' } as const;
    expect(await authoriseExport(blocked, CASE)).toMatchObject({ ok: true, charge: { cycle: 2 } });
    expect(charge).toHaveBeenCalledTimes(1);
    expect(charge).toHaveBeenCalledWith({ caseRef: CASE.syncId, cycle: 2, reason: 'window_expired' });
  });

  it('a used-up plan the server also refuses: 402 opens the out-of-cases dialog', async () => {
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(402, 'no_allowance', 'no', { reason: 'limit_reached' }));
    const r = await authoriseExport({ kind: 'blocked', reason: 'limit_reached', cycle: 1, chargeReason: 'first' }, CASE);
    expect(r).toMatchObject({ ok: false, why: 'no_allowance' });
    expect(useQuotaDialog.getState().reason).toBe('limit_reached');
  });

  it('a used-up plan offline: blocked without any call; a used-up free trial never asks the server', async () => {
    online = false;
    const charge = vi.spyOn(api, 'charge');
    expect(await authoriseExport({ kind: 'blocked', reason: 'limit_reached', cycle: 1, chargeReason: 'first' }, CASE)).toEqual({ ok: false, why: 'offline' });
    online = true;
    expect(await authoriseExport({ kind: 'blocked', reason: 'trial_exhausted', cycle: 1, chargeReason: 'first' }, CASE)).toEqual({ ok: true, charge: null });
    expect(charge).not.toHaveBeenCalled();
  });

  it('an old licence card (no quota numbers) still has the server take the first case of a never-charged case', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer());
    expect(await authoriseExport({ kind: 'open' }, CASE, true)).toMatchObject({ ok: true, charge: { cycle: 1 } });
    expect(charge).toHaveBeenCalledTimes(1);
  });
});

describe('ensurePageCharged() (a patient page: one case, once per case)', () => {
  const FREE = answer({ source: 'free_page', freePagesLeft: 1 });
  const PAGE_BODY = { caseRef: CASE.syncId, cycle: 1, reason: 'first', kind: 'patient_page' };

  it('asks the server for the page charge (never an export cycle), applies the fresh card and reports what paid and how many free pages are left', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(FREE);
    const r = await ensurePageCharged(CASE);
    expect(charge).toHaveBeenCalledWith(PAGE_BODY);
    expect(applyLicence).toHaveBeenCalledWith('fresh-licence');
    expect(r).toEqual({ ok: true, syncId: CASE.syncId, charge: { ok: true, cycle: 1, reason: 'first', chargedAt: 1_800_000_000_000, alreadyCharged: false, source: 'free_page', freePagesLeft: 1 } });
  });

  it('a case this device knows to be charged asks nothing, offline too', async () => {
    online = false;
    const charge = vi.spyOn(api, 'charge');
    expect(await ensurePageCharged({ ...CASE, patientPageCharge: { chargedAt: 5 } })).toEqual({ ok: true, syncId: CASE.syncId, charge: null });
    expect(charge).not.toHaveBeenCalled();
  });

  it('force asks again even for a case that was charged on this device', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer({ alreadyCharged: true, source: 'plan' }));
    expect(await ensurePageCharged({ ...CASE, patientPageCharge: { chargedAt: 5 } }, { force: true })).toMatchObject({ ok: true, charge: { alreadyCharged: true } });
    expect(charge).toHaveBeenCalledWith(PAGE_BODY);
  });

  it('a case with an old page (or the legacy memory) says so, so the server can swap a grandfathered token', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer({ source: 'grandfathered' }));
    await ensurePageCharged({ ...CASE, patientPage: { id: 'x' } as never });
    await ensurePageCharged({ ...CASE, patientPageCharge: { legacy: true } });
    expect(charge).toHaveBeenNthCalledWith(1, { ...PAGE_BODY, legacy: true });
    expect(charge).toHaveBeenNthCalledWith(2, { ...PAGE_BODY, legacy: true });
  });

  it('offline: nothing is asked, nothing is charged', async () => {
    online = false;
    const charge = vi.spyOn(api, 'charge');
    expect(await ensurePageCharged(CASE)).toEqual({ ok: false, why: 'offline' });
    expect(charge).not.toHaveBeenCalled();
  });

  it('402 says which stop it is but does NOT open the out-of-cases dialog (the patient page dialog shows the recharge choice itself)', async () => {
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(402, 'no_allowance', 'no', { reason: 'limit_reached', canTopUp: 'true' }));
    expect(await ensurePageCharged(CASE)).toEqual({ ok: false, why: 'no_allowance', reason: 'limit_reached' });
    expect(useQuotaDialog.getState().reason).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  it('a double tap shares one call, and a page and an export of the same case do not share one', async () => {
    const releases: Array<(v: ChargeResponse) => void> = [];
    const charge = vi.spyOn(api, 'charge').mockImplementation(() => new Promise<ChargeResponse>((resolve) => releases.push(resolve)));
    const a = ensurePageCharged(CASE);
    const b = ensurePageCharged(CASE);
    const exp = authoriseCharge(CASE, 1, 'first');
    await new Promise((r) => setTimeout(r, 5));
    expect(charge).toHaveBeenCalledTimes(2); // one page call (shared by the double tap) and one export call
    releases.forEach((release) => release(FREE));
    expect((await a).ok && (await b).ok && (await exp).ok).toBe(true);
    expect(charge).toHaveBeenCalledTimes(2);
  });

  it('any other refusal is reported with its code', async () => {
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(403, 'account_suspended'));
    expect(await ensurePageCharged(CASE)).toEqual({ ok: false, why: 'error', code: 'account_suspended' });
  });
});

describe('ensureTeamCharged() (sharing a case with colleagues: one case, once per case)', () => {
  const FREE = answer({ source: 'free_team', freeTeamCasesLeft: 1 });
  const TEAM_BODY = { caseRef: CASE.syncId, cycle: 1, reason: 'first', kind: 'team_case' };

  it('asks the server for the team charge (never an export cycle), applies the fresh card and reports what paid and how many free shared cases are left; the syncId is the proof', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(FREE);
    const r = await ensureTeamCharged(CASE);
    expect(charge).toHaveBeenCalledWith(TEAM_BODY);
    expect(applyLicence).toHaveBeenCalledWith('fresh-licence');
    expect(r).toEqual({ ok: true, syncId: CASE.syncId, charge: { ok: true, cycle: 1, reason: 'first', chargedAt: 1_800_000_000_000, alreadyCharged: false, source: 'free_team', freeTeamCasesLeft: 1 } });
  });

  it('a case this device knows to be charged asks nothing, offline too; a case that is shared but has no charge memory is still asked', async () => {
    online = false;
    const charge = vi.spyOn(api, 'charge');
    expect(await ensureTeamCharged({ ...CASE, teamCharge: { chargedAt: 5 } })).toEqual({ ok: true, syncId: CASE.syncId, charge: null });
    expect(await ensureTeamCharged({ ...CASE, team: { id: 'x' } as never, teamCharge: { chargedAt: 5 } })).toEqual({ ok: true, syncId: CASE.syncId, charge: null });
    expect(charge).not.toHaveBeenCalled();
    expect(await ensureTeamCharged({ ...CASE, teamCharge: {} })).toEqual({ ok: false, why: 'offline' });
  });

  it('force asks again even for a case that was charged on this device (the server answers already charged)', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer({ alreadyCharged: true, source: 'plan' }));
    expect(await ensureTeamCharged({ ...CASE, teamCharge: { chargedAt: 5 } }, { force: true })).toMatchObject({ ok: true, charge: { alreadyCharged: true } });
    expect(charge).toHaveBeenCalledWith(TEAM_BODY);
  });

  it('offline: nothing is asked, nothing is charged', async () => {
    online = false;
    const charge = vi.spyOn(api, 'charge');
    expect(await ensureTeamCharged(CASE)).toEqual({ ok: false, why: 'offline' });
    expect(charge).not.toHaveBeenCalled();
    expect(applyLicence).not.toHaveBeenCalled();
  });

  it('a network failure is offline (the retry is safe: the server charges once)', async () => {
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(0, 'offline'));
    expect(await ensureTeamCharged(CASE)).toEqual({ ok: false, why: 'offline' });
  });

  it('402 says which stop it is but does NOT open the out-of-cases dialog (the sharing screen shows the recharge choice itself)', async () => {
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(402, 'no_allowance', 'no', { reason: 'trial_exhausted', canTopUp: 'true' }));
    expect(await ensureTeamCharged(CASE)).toEqual({ ok: false, why: 'no_allowance', reason: 'trial_exhausted' });
    expect(useQuotaDialog.getState().reason).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  it('a double tap shares one call, and a team charge, a page and an export of the same case do not share one', async () => {
    const releases: Array<(v: ChargeResponse) => void> = [];
    const charge = vi.spyOn(api, 'charge').mockImplementation(() => new Promise<ChargeResponse>((resolve) => releases.push(resolve)));
    const a = ensureTeamCharged(CASE);
    const b = ensureTeamCharged(CASE);
    const page = ensurePageCharged(CASE);
    const exp = authoriseCharge(CASE, 1, 'first');
    await new Promise((r) => setTimeout(r, 5));
    expect(charge).toHaveBeenCalledTimes(3); // one team call (shared by the double tap), one page call, one export call
    releases.forEach((release) => release(FREE));
    expect((await a).ok && (await b).ok && (await page).ok && (await exp).ok).toBe(true);
    expect(charge).toHaveBeenCalledTimes(3);
  });

  it('any other refusal is reported with its code', async () => {
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(403, 'account_suspended'));
    expect(await ensureTeamCharged(CASE)).toEqual({ ok: false, why: 'error', code: 'account_suspended' });
  });

  it('does not write anything on the case (the caller keeps the result)', async () => {
    vi.spyOn(api, 'charge').mockResolvedValue(FREE);
    const c = { ...CASE, teamCharge: undefined as { chargedAt?: number } | undefined };
    await ensureTeamCharged(c);
    expect(c.teamCharge).toBeUndefined();
  });
});

describe('ensureVideoCharged() (the case video: the first is free, then one case, once per case)', () => {
  const FREE = answer({ source: 'free_video', freeVideosLeft: 0 });
  const VIDEO_BODY = { caseRef: CASE.syncId, cycle: 1, reason: 'first', kind: 'video' };

  it('asks the server for the video charge (never an export cycle), applies the fresh card and reports what paid and how many free videos are left', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(FREE);
    const r = await ensureVideoCharged(CASE);
    expect(charge).toHaveBeenCalledWith(VIDEO_BODY);
    expect(applyLicence).toHaveBeenCalledWith('fresh-licence');
    expect(r).toEqual({ ok: true, syncId: CASE.syncId, charge: { ok: true, cycle: 1, reason: 'first', chargedAt: 1_800_000_000_000, alreadyCharged: false, source: 'free_video', freeVideosLeft: 0 } });
  });

  it('a case this device knows to be charged asks nothing, offline too (making the video again is free); a memory with no time is asked again', async () => {
    online = false;
    const charge = vi.spyOn(api, 'charge');
    expect(await ensureVideoCharged({ ...CASE, videoCharge: { chargedAt: 5 } })).toEqual({ ok: true, syncId: CASE.syncId, charge: null });
    expect(charge).not.toHaveBeenCalled();
    expect(await ensureVideoCharged({ ...CASE, videoCharge: {} })).toEqual({ ok: false, why: 'offline' });
  });

  it('offline on the first make: nothing is asked, nothing is charged', async () => {
    online = false;
    const charge = vi.spyOn(api, 'charge');
    expect(await ensureVideoCharged(CASE)).toEqual({ ok: false, why: 'offline' });
    expect(charge).not.toHaveBeenCalled();
    expect(applyLicence).not.toHaveBeenCalled();
  });

  it('a network failure is offline (the retry is safe: the server charges once)', async () => {
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(0, 'offline'));
    expect(await ensureVideoCharged(CASE)).toEqual({ ok: false, why: 'offline' });
  });

  it('402 says which stop it is but does NOT open the global out-of-cases dialog (the video card shows the recharge choice itself)', async () => {
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(402, 'no_allowance', 'no', { reason: 'limit_reached', canTopUp: 'true' }));
    expect(await ensureVideoCharged(CASE)).toEqual({ ok: false, why: 'no_allowance', reason: 'limit_reached' });
    expect(useQuotaDialog.getState().reason).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  it('a double tap shares one call; a video, a team case, a page and an export of the same case are four separate charges', async () => {
    const releases: Array<(v: ChargeResponse) => void> = [];
    const charge = vi.spyOn(api, 'charge').mockImplementation(() => new Promise<ChargeResponse>((resolve) => releases.push(resolve)));
    const a = ensureVideoCharged(CASE);
    const b = ensureVideoCharged(CASE);
    const team = ensureTeamCharged(CASE);
    const page = ensurePageCharged(CASE);
    const exp = authoriseCharge(CASE, 1, 'first');
    await new Promise((r) => setTimeout(r, 5));
    expect(charge).toHaveBeenCalledTimes(4);
    releases.forEach((release) => release(FREE));
    expect((await a).ok && (await b).ok && (await team).ok && (await page).ok && (await exp).ok).toBe(true);
  });

  it('force asks again, and any other refusal is reported with its code; nothing is written on the case', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer({ alreadyCharged: true, source: 'plan' }));
    const c = { ...CASE, videoCharge: { chargedAt: 5 } as { chargedAt?: number } | undefined };
    expect(await ensureVideoCharged(c, { force: true })).toMatchObject({ ok: true, charge: { alreadyCharged: true } });
    expect(charge).toHaveBeenCalledWith(VIDEO_BODY);
    expect(c.videoCharge).toEqual({ chargedAt: 5 });
    vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(403, 'account_suspended'));
    expect(await ensureVideoCharged(CASE)).toEqual({ ok: false, why: 'error', code: 'account_suspended' });
  });
});

describe('ensureVideoCleanCharged() (removing the CaseCapture line: one case, once per case, no free first one)', () => {
  const BODY = { caseRef: CASE.syncId, cycle: 1, reason: 'first', kind: 'video_clean' };

  it('asks the server for the clean-video charge (its own kind, never the video or an export), applies the fresh card and reports what paid', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer({ source: 'wallet', charged: 500 }));
    const r = await ensureVideoCleanCharged(CASE);
    expect(charge).toHaveBeenCalledWith(BODY);
    expect(applyLicence).toHaveBeenCalledWith('fresh-licence');
    expect(r).toEqual({ ok: true, syncId: CASE.syncId, charge: { ok: true, cycle: 1, reason: 'first', chargedAt: 1_800_000_000_000, alreadyCharged: false, source: 'wallet' } });
  });

  it('a case this device knows to be charged for it asks nothing, offline too; the video memory does not count as this one', async () => {
    online = false;
    const charge = vi.spyOn(api, 'charge');
    expect(await ensureVideoCleanCharged({ ...CASE, videoCleanCharge: { chargedAt: 5 } })).toEqual({ ok: true, syncId: CASE.syncId, charge: null });
    expect(charge).not.toHaveBeenCalled();
    expect(await ensureVideoCleanCharged({ ...CASE, videoCleanCharge: {} })).toEqual({ ok: false, why: 'offline' });
    expect(await ensureVideoCleanCharged({ ...CASE, videoCharge: { chargedAt: 5 } } as never)).toEqual({ ok: false, why: 'offline' });
  });

  it('offline: nothing is asked and nothing is charged; a network failure is offline; 402 names the stop and opens no global dialog', async () => {
    online = false;
    const charge = vi.spyOn(api, 'charge');
    expect(await ensureVideoCleanCharged(CASE)).toEqual({ ok: false, why: 'offline' });
    expect(charge).not.toHaveBeenCalled();
    online = true;
    charge.mockRejectedValueOnce(new ApiError(0, 'offline'));
    expect(await ensureVideoCleanCharged(CASE)).toEqual({ ok: false, why: 'offline' });
    charge.mockRejectedValueOnce(new ApiError(402, 'no_allowance', 'no', { reason: 'trial_exhausted', canTopUp: 'true' }));
    expect(await ensureVideoCleanCharged(CASE)).toEqual({ ok: false, why: 'no_allowance', reason: 'trial_exhausted' });
    expect(useQuotaDialog.getState().reason).toBeNull();
    charge.mockRejectedValueOnce(new ApiError(403, 'account_suspended'));
    expect(await ensureVideoCleanCharged(CASE)).toEqual({ ok: false, why: 'error', code: 'account_suspended' });
  });

  it('a double tap shares one call; the video and the clean video of the same case are two separate charges', async () => {
    const releases: Array<(v: ChargeResponse) => void> = [];
    const charge = vi.spyOn(api, 'charge').mockImplementation(() => new Promise<ChargeResponse>((resolve) => releases.push(resolve)));
    const a = ensureVideoCleanCharged(CASE);
    const b = ensureVideoCleanCharged(CASE);
    const v = ensureVideoCharged(CASE);
    await new Promise((r) => setTimeout(r, 5));
    expect(charge).toHaveBeenCalledTimes(2);
    releases.forEach((release) => release(answer()));
    expect((await a).ok && (await b).ok && (await v).ok).toBe(true);
  });
});
