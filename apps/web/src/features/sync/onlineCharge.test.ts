import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChargeResponse } from '@casecapture/shared';
import { ApiError, api } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { authoriseCharge, authoriseExport } from './onlineCharge';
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
