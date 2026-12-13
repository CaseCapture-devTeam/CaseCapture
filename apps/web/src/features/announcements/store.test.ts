import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnnouncementDto } from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';
import { closeUserDb, deleteUserDb, kvGet, openUserDb } from '@/storage/db';

const celebrate = vi.fn(async () => true);
const loadWallet = vi.fn(async () => undefined);
vi.mock('@/features/engagement/celebrate', () => ({ celebrate: (...a: unknown[]) => celebrate(...(a as [])) }));
vi.mock('@/features/billing/store', () => ({ useBilling: { getState: () => ({ loadWallet }) } }));

import { announcementsApi, useAnnouncements } from './store';

const make = (id: string, over: Partial<AnnouncementDto> = {}): AnnouncementDto => ({
  id,
  display: 'banner',
  title: { en: 'T', ar: 'ع' },
  body: { en: 'B', ar: 'ن' },
  cta: null,
  dismissible: true,
  gift: null,
  deliveredAt: 1000,
  ...over,
});

const stored = (userId: string) => kvGet<Record<string, unknown>>(`announcements.v1.${userId}`, {});
/** Let the fire-and-forget saves land. */
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(async () => {
  celebrate.mockClear();
  loadWallet.mockClear();
  useAnnouncements.getState().reset();
  await openUserDb('u1');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});
afterEach(async () => {
  vi.restoreAllMocks();
  useAnnouncements.getState().reset();
  closeUserDb();
  await deleteUserDb('u1');
  await deleteUserDb('u2');
});

describe('announcements store', () => {
  it('takes the list from the sync answer and keeps it on the device, per dentist', async () => {
    vi.spyOn(announcementsApi, 'event').mockResolvedValue({ ok: true });
    await useAnnouncements.getState().ingest('u1', [make('a'), make('b', { display: 'popup' })]);
    expect(useAnnouncements.getState().items.map((a) => a.id)).toEqual(['a', 'b']);
    await settle();
    expect((await stored('u1')).items).toHaveLength(2);

    // a reload: the same dentist gets the saved copy back, offline
    useAnnouncements.getState().reset();
    expect(useAnnouncements.getState().items).toEqual([]);
    await useAnnouncements.getState().load('u1');
    expect(useAnnouncements.getState().items.map((a) => a.id)).toEqual(['a', 'b']);
    expect(useAnnouncements.getState().ready).toBe(true);

    // another dentist on the same device starts with nothing
    useAnnouncements.getState().reset();
    closeUserDb();
    await openUserDb('u2');
    await useAnnouncements.getState().load('u2');
    expect(useAnnouncements.getState().items).toEqual([]);
  });

  it('an empty answer clears the list (the campaign ended or was dismissed elsewhere)', async () => {
    await useAnnouncements.getState().ingest('u1', [make('a')]);
    await useAnnouncements.getState().ingest('u1', []);
    expect(useAnnouncements.getState().items).toEqual([]);
  });

  it('throws away malformed entries instead of trusting them', async () => {
    await useAnnouncements.getState().ingest('u1', [make('a'), { id: 'x', display: 'popup' }, 7]);
    expect(useAnnouncements.getState().items.map((a) => a.id)).toEqual(['a']);
  });

  it('dismissing hides the message at once, remembers it, and tells the server', async () => {
    const event = vi.spyOn(announcementsApi, 'event').mockResolvedValue({ ok: true });
    await useAnnouncements.getState().ingest('u1', [make('a'), make('b')]);
    useAnnouncements.getState().dismiss('a');
    expect(useAnnouncements.getState().items.map((a) => a.id)).toEqual(['b']);
    await settle();
    expect(event).toHaveBeenCalledWith('a', 'dismissed');
    expect(useAnnouncements.getState().queue).toEqual([]);
    // a slow server still lists it: it does not come back
    await useAnnouncements.getState().ingest('u1', [make('a'), make('b')]);
    expect(useAnnouncements.getState().items.map((a) => a.id)).toEqual(['b']);
  });

  it('"seen" is reported once per message, not on every look', async () => {
    const event = vi.spyOn(announcementsApi, 'event').mockResolvedValue({ ok: true });
    await useAnnouncements.getState().load('u1');
    useAnnouncements.getState().report('a', 'seen');
    useAnnouncements.getState().report('a', 'seen');
    useAnnouncements.getState().report('a', 'clicked');
    await settle();
    expect(event.mock.calls).toEqual([
      ['a', 'seen'],
      ['a', 'clicked'],
    ]);
  });

  it('events queue while offline, survive a reload, and go out when the network is back', async () => {
    const event = vi.spyOn(announcementsApi, 'event').mockRejectedValue(new ApiError(0, 'offline', 'Network unavailable'));
    await useAnnouncements.getState().load('u1');
    useAnnouncements.getState().report('a', 'seen');
    useAnnouncements.getState().report('a', 'dismissed');
    await settle();
    expect(useAnnouncements.getState().queue.map((q) => q.type)).toEqual(['seen', 'dismissed']);
    expect(event).toHaveBeenCalledTimes(1); // stopped at the first failure
    expect((await stored('u1')).queue).toHaveLength(2);

    // closed and reopened offline: the queue is still there
    useAnnouncements.getState().reset();
    await useAnnouncements.getState().load('u1');
    expect(useAnnouncements.getState().queue.map((q) => q.type)).toEqual(['seen', 'dismissed']);

    // back online
    event.mockReset();
    event.mockResolvedValue({ ok: true });
    await useAnnouncements.getState().flush();
    expect(event.mock.calls).toEqual([
      ['a', 'seen'],
      ['a', 'dismissed'],
    ]);
    expect(useAnnouncements.getState().queue).toEqual([]);
    await settle();
    expect((await stored('u1')).queue).toEqual([]);
  });

  it('does not try to send while the device says it is offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const event = vi.spyOn(announcementsApi, 'event').mockResolvedValue({ ok: true });
    await useAnnouncements.getState().load('u1');
    useAnnouncements.getState().report('a', 'seen');
    await settle();
    expect(event).not.toHaveBeenCalled();
    expect(useAnnouncements.getState().queue).toHaveLength(1);
  });

  it('drops an event the server will never accept (404 / 422) and keeps going', async () => {
    const event = vi.spyOn(announcementsApi, 'event').mockRejectedValueOnce(new ApiError(404, 'not_found', 'gone')).mockResolvedValue({ ok: true });
    await useAnnouncements.getState().load('u1');
    useAnnouncements.getState().report('gone', 'seen');
    useAnnouncements.getState().report('b', 'seen');
    await settle();
    expect(event.mock.calls.map((c) => c[0])).toEqual(['gone', 'b']);
    expect(useAnnouncements.getState().queue).toEqual([]);
  });

  it('a server hiccup (500) keeps the event for the next try', async () => {
    vi.spyOn(announcementsApi, 'event').mockRejectedValue(new ApiError(500, 'internal_error', 'oops'));
    await useAnnouncements.getState().load('u1');
    useAnnouncements.getState().report('a', 'clicked');
    await settle();
    expect(useAnnouncements.getState().queue).toHaveLength(1);
  });

  it('a gift refreshes the wallet and celebrates once, even when the same message arrives again', async () => {
    vi.spyOn(announcementsApi, 'event').mockResolvedValue({ ok: true });
    const gift = make('g', { gift: { credits: 2 } });
    await useAnnouncements.getState().ingest('u1', [gift]);
    expect(loadWallet).toHaveBeenCalledTimes(1);
    expect(celebrate).toHaveBeenCalledWith('credits');
    await useAnnouncements.getState().ingest('u1', [gift]);
    expect(celebrate).toHaveBeenCalledTimes(1);
    // after a reload it is still not celebrated again
    await settle();
    useAnnouncements.getState().reset();
    await useAnnouncements.getState().ingest('u1', [gift]);
    expect(celebrate).toHaveBeenCalledTimes(1);
    // an ordinary message neither refreshes nor celebrates
    loadWallet.mockClear();
    await useAnnouncements.getState().ingest('u1', [make('plain')]);
    expect(loadWallet).not.toHaveBeenCalled();
  });

  it('remembers which pop-ups were shown, across reloads, and counts one per session', async () => {
    await useAnnouncements.getState().load('u1');
    expect(useAnnouncements.getState().popupThisSession).toBe(false);
    useAnnouncements.getState().markPopupShown('p');
    expect(useAnnouncements.getState().popupThisSession).toBe(true);
    await settle();
    useAnnouncements.getState().reset();
    expect(useAnnouncements.getState().popupThisSession).toBe(false);
    await useAnnouncements.getState().load('u1');
    expect(useAnnouncements.getState().popupShown).toEqual(['p']);
  });

  it('survives a corrupt saved copy', async () => {
    const { db } = await import('@/storage/db');
    await db.kv.put({ key: 'announcements.v1.u1', value: { items: 'nope', dismissed: [1, 'a'], queue: [{ id: 5 }, { id: 'q', type: 'seen', at: 1 }, { id: 'q2', type: 'weird', at: 1 }] } });
    await useAnnouncements.getState().load('u1');
    const s = useAnnouncements.getState();
    expect(s.items).toEqual([]);
    expect(s.dismissed).toEqual(['a']);
    expect(s.queue).toEqual([{ id: 'q', type: 'seen', at: 1 }]);
  });
});
