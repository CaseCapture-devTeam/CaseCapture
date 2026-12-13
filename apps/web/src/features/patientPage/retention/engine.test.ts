import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATIENT_ENGINE_ERROR, PATIENT_REMINDERS_DEFAULT } from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { blankCase } from '@/features/cases/repo';
import { deriveJourney, markKey } from '@/features/cases/journey';
import { getSpecialty, useSettings, DEFAULT_SETTINGS } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';

const call = vi.hoisted(() => ({ authedCall: vi.fn() }));
vi.mock('@/features/auth/api', async (orig) => ({ ...(await orig<typeof import('@/features/auth/api')>()), authedCall: call.authedCall }));

import { engineNow, engineView, missedByLock, usePatientEngine } from './engine';
import { retentionOption } from './context';
import { buildFacts } from './facts';

const DAY = 86_400_000;
const snap = (over: Partial<Parameters<typeof engineView>[0]> = {}) => ({ status: 'ready' as const, serverPro: false, free: 3, pageIds: [] as string[], ...over });

beforeEach(() => {
  usePatientEngine.getState().reset();
  call.authedCall.mockReset();
  useSession.setState({ online: true, licence: { plan: { id: 'basic', name: 'Basic', billing: 'monthly' } } } as never);
  useSettings.setState({ ...DEFAULT_SETTINGS, patientReminders: structuredClone(PATIENT_REMINDERS_DEFAULT), loaded: true });
});
afterEach(() => usePatientEngine.getState().reset());

describe('engineView (who may use the patient engine)', () => {
  it('lets the first free cases in, keeps the cases that already used it, and shuts the rest out', () => {
    const e = engineView(snap({ pageIds: ['a', 'b'] }), false);
    expect([e.used, e.left, e.free, e.pro]).toEqual([2, 1, 3, false]);
    expect(e.allows('a')).toBe(true); // already used it
    expect(e.allows('new')).toBe(true); // a free place is left
    expect(e.allows(null)).toBe(true); // a page not made yet
    const full = engineView(snap({ pageIds: ['a', 'b', 'c'] }), false);
    expect(full.left).toBe(0);
    expect(full.allows('a')).toBe(true);
    expect(full.allows('new')).toBe(false);
    expect(full.allows(null)).toBe(false);
  });

  it('Pro (from the licence or from the server) has no limit; 0 free cases means Pro only', () => {
    expect(engineView(snap({ pageIds: ['a', 'b', 'c'] }), true).allows('new')).toBe(true);
    expect(engineView(snap({ serverPro: true, pageIds: ['a', 'b', 'c'] }), false).allows('new')).toBe(true);
    const none = engineView(snap({ free: 0 }), false);
    expect(none.allows('x')).toBe(false);
    expect(none.left).toBe(0);
  });

  it('says whether the server has answered yet', () => {
    expect(engineView(snap({ status: 'idle' }), false).loaded).toBe(false);
    expect(engineView(snap(), false).loaded).toBe(true);
  });
});

describe('the engine store (what the server last said)', () => {
  it('loads where the dentist stands, once at a time', async () => {
    call.authedCall.mockResolvedValue({ pro: false, free: 5, pageIds: ['p1', 'p2'] });
    await Promise.all([usePatientEngine.getState().load(), usePatientEngine.getState().load()]);
    expect(call.authedCall).toHaveBeenCalledTimes(1);
    expect(call.authedCall).toHaveBeenCalledWith('GET', '/patient-pages/engine/status');
    expect(engineNow()).toMatchObject({ loaded: true, free: 5, used: 2, left: 3, pro: false });
    // a second look inside the gap is not asked
    await usePatientEngine.getState().load(60_000);
    expect(call.authedCall).toHaveBeenCalledTimes(1);
  });

  it('keeps what it knew when the server cannot be reached, and does not ask while offline', async () => {
    usePatientEngine.setState({ status: 'ready', pageIds: ['p1'] });
    call.authedCall.mockRejectedValue(new Error('offline'));
    await usePatientEngine.getState().load();
    expect(engineNow()).toMatchObject({ loaded: true, used: 1 });
    useSession.setState({ online: false } as never);
    call.authedCall.mockClear();
    await usePatientEngine.getState().load();
    expect(call.authedCall).not.toHaveBeenCalled();
  });

  it('claims a place for a page: the answer replaces the count; "locked" is reported and the status is looked at again', async () => {
    call.authedCall.mockResolvedValueOnce({ ok: true, pro: false, free: 3, pageIds: ['p9'] });
    expect(await usePatientEngine.getState().claim('p9')).toBe('ok');
    expect(call.authedCall).toHaveBeenCalledWith('POST', '/patient-pages/p9/engine');
    expect(engineNow().enrolled('p9')).toBe(true);
    call.authedCall.mockRejectedValueOnce(new ApiError(402, PATIENT_ENGINE_ERROR.locked, 'locked')).mockResolvedValue({ pro: false, free: 3, pageIds: ['a', 'b', 'c'] });
    expect(await usePatientEngine.getState().claim('p10')).toBe('locked');
    await vi.waitFor(() => expect(engineNow().used).toBe(3));
    call.authedCall.mockRejectedValueOnce(new Error('network'));
    expect(await usePatientEngine.getState().claim('p11')).toBe('error');
  });

  it('notes a page the server sent news to, but never for a Pro dentist', () => {
    usePatientEngine.getState().note('p1');
    usePatientEngine.getState().note('p1');
    expect(engineNow().used).toBe(1);
    usePatientEngine.setState({ serverPro: true, pageIds: [] });
    usePatientEngine.getState().note('p2');
    expect(engineNow().used).toBe(0);
  });
});

describe('the page is built without the engine on a case that has no free place', () => {
  const c = { patientPage: { id: 'pg4' } };

  it('retentionOption says engine true while a place is left or the page already used it, false otherwise, and true for Pro', () => {
    usePatientEngine.setState({ status: 'ready', free: 3, pageIds: ['a', 'b', 'c'] });
    expect(retentionOption(c)).toMatchObject({ engine: false, pro: false });
    expect(retentionOption({ patientPage: { id: 'a' } })).toMatchObject({ engine: true });
    usePatientEngine.setState({ pageIds: ['a'] });
    expect(retentionOption(c)).toMatchObject({ engine: true });
    usePatientEngine.setState({ pageIds: ['a', 'b', 'c'] });
    useSession.setState({ licence: { plan: { id: 'pro', name: 'Pro', billing: 'monthly' } } } as never);
    expect(retentionOption(c)).toMatchObject({ engine: true, pro: true });
    useSettings.setState({ patientReminders: { ...PATIENT_REMINDERS_DEFAULT, on: false } });
    expect(retentionOption(c)).toBeUndefined();
  });

  it('without the engine the facts carry no phone-notification card, no check-in card and no review links; the rest (rating, visit, late, finished) stays', () => {
    const base = { ...blankCase(getSpecialty('ortho')) };
    const view = deriveJourney(base, getSpecialty('ortho'));
    const prefs = { ...PATIENT_REMINDERS_DEFAULT, review: 'https://g.page/r/x/review', reviewFb: 'https://www.facebook.com/x/reviews' };
    const input = { c: base, view, prefs, clinic: 'Clinic', today: '2026-10-21', pro: true };
    const on = buildFacts({ ...input, engine: true })!;
    expect([on.on.notify, on.on.checkin, on.review, on.reviewFb]).toEqual([true, true, prefs.review, prefs.reviewFb]);
    const off = buildFacts({ ...input, pro: false, engine: false })!;
    expect([off.on.notify, off.on.checkin, off.review, off.reviewFb]).toEqual([false, false, '', '']);
    expect([off.on.confirm, off.on.late, off.on.finished]).toEqual([true, true, true]);
  });
});

describe('what a locked case misses (the dentist own numbers)', () => {
  const NOW = Date.now();
  function ticked(pageId: string, agoDays: number, extra: Partial<CaseRecord> = {}): CaseRecord {
    const sp = getSpecialty('ortho');
    const c = { ...blankCase(sp), patientPage: { id: pageId, createdAt: 1 } as never, steps: { '0': [{ text: 'Step 1', hl: false }, { text: 'Later', hl: false }], '1': [], '2': [] }, ...extra } as CaseRecord;
    const stage = deriveJourney(c, sp).stages.find((st) => st.steps.some((x) => x.text === 'Step 1'))!;
    return { ...c, journey: { v: 1, marks: { [markKey(stage.id, 'Step 1')]: { s: 'done', at: NOW - agoDays * DAY } } } as never };
  }

  it('counts the patients of locked cases who have been silent past the late rhythm, and not the ones with a free place', () => {
    const cases = [ticked('late1', 84), ticked('late2', 70), ticked('recent', 10), ticked('covered', 90)];
    const allows = (id: string) => id === 'covered';
    const m = missedByLock(cases, allows, PATIENT_REMINDERS_DEFAULT, NOW);
    expect(m).toMatchObject({ silent: 2, weeks: 5, lockedCases: 3, finished: 0 });
  });

  it('counts nothing when every case has a place, and ignores stopped pages', () => {
    expect(missedByLock([ticked('a', 84)], () => true, PATIENT_REMINDERS_DEFAULT, NOW)).toMatchObject({ silent: 0, lockedCases: 0 });
    const stopped = ticked('s', 84, { patientPage: { id: 's', createdAt: 1, stoppedAt: NOW - DAY } as never });
    expect(missedByLock([stopped], () => false, PATIENT_REMINDERS_DEFAULT, NOW)).toMatchObject({ silent: 0, lockedCases: 0 });
  });
});
