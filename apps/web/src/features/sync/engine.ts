import { create } from 'zustand';
import { createSyncEngine, type NotificationDto, type SyncEngine, type SyncStatus } from '@casecapture/shared';
import { api } from '@/features/auth/api';
import { useAnnouncements } from '@/features/announcements/store';
import { useBilling } from '@/features/billing/store';
import { useContent } from '@/features/content/store';
import { useSession } from '@/features/auth/session';
import { db, type OutboxRow } from '@/storage/db';
import { getDeviceId } from './deviceId';
import { useEmailGate } from './emailGate';
import { onTracked, track } from './events';
import { createOutboxStore } from './outbox';
import { startIssueReporting, stopIssueReporting } from '@/features/issues/reporting';
import { startSorterSharing, stopSorterSharing } from '@/features/photos/sorter/share';
import { createSend } from './send';

/** What the sync indicator shows. Updated by the engine after every run and whenever an event is queued. */
export const useSyncStatus = create<SyncStatus>(() => ({ pending: 0, syncing: false, lastSyncAt: null, lastError: null, nextRetryAt: null }));
const IDLE: SyncStatus = { pending: 0, syncing: false, lastSyncAt: null, lastError: null, nextRetryAt: null };

const EVERY_MS = 5 * 60 * 1000;
const AFTER_ACTIVITY_MS = 2000;

let current: { userId: string; engine: SyncEngine; stop: () => void } | null = null;
let openedFor: string | null = null;
/** A "Sync now" that had nothing to send still refreshed the licence card; remember when. */
let checkedAt: number | null = null;

const withChecked = (s: SyncStatus): SyncStatus => ({ ...s, lastSyncAt: Math.max(s.lastSyncAt ?? 0, checkedAt ?? 0) || null });

/**
 * Start background syncing for the signed-in dentist (one engine per dentist). It sends the outbox:
 * right away at app start, when the internet comes back, 2 seconds after new activity, every 5 minutes while
 * online, and when the tab is hidden. Safe to call again for the same dentist.
 */
export function startSync(userId: string): void {
  if (current?.userId === userId) return;
  stopSync();

  const database = db;
  const engine: SyncEngine = createSyncEngine<OutboxRow>({
    store: createOutboxStore(database),
    send: createSend({
      post: (body) => api.sync(body),
      deviceId: () => getDeviceId(),
      isBlocked: () => useEmailGate.getState().blocked,
      onBlocked: () => useEmailGate.getState().block(),
    }),
    onResult: async (result) => {
      if (result.licence) await useSession.getState().applyLicence(result.licence);
      // The server says which content version is newest; the app downloads it only when it is newer than what it holds.
      if (result.contentVersion !== undefined) void useContent.getState().noteServerVersion(result.contentVersion);
      // Approval / rejection notices ride along with the sync answer (an approval also refreshes the licence and the plan screens).
      if (result.notifications?.length) void useBilling.getState().ingestNotifications(result.notifications as NotificationDto[]);
      // The owner's banners, pop-ups and gifts (already paid into the wallet of this same answer).
      if (result.announcements) void useAnnouncements.getState().ingest(userId, result.announcements);
      // A refused event ended its batch early: send whatever is left shortly.
      if (result.rejected?.length) engine.schedule(500);
    },
    onStatus: (s) => useSyncStatus.setState(withChecked(s)),
  });

  const online = () => navigator.onLine !== false && useSession.getState().online && !useEmailGate.getState().blocked;
  const flush = () => void engine.flush();
  const refresh = () => void engine.status().then((s) => useSyncStatus.setState(withChecked(s)), () => undefined);

  const offTracked = onTracked(() => {
    refresh();
    engine.schedule(AFTER_ACTIVITY_MS);
  });
  const onOnline = () => flush();
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') flush();
  };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisibility);
  const unsubSession = useSession.subscribe((s, prev) => {
    if (s.online && !prev.online) flush();
    // The dentist verified their email: lift the pause and send what is waiting.
    if (s.user?.emailVerified && !prev.user?.emailVerified) {
      useEmailGate.getState().clear();
      flush();
    }
  });
  const timer = window.setInterval(() => {
    if (online()) flush();
  }, EVERY_MS);

  current = {
    userId,
    engine,
    stop() {
      engine.dispose();
      offTracked();
      unsubSession();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(timer);
    },
  };

  // The app reports its own troubles (slow or failed syncs, crashes ...) and counts its requests: see features/issues.
  startIssueReporting(userId);
  // What the dentist's photo sorting taught the shared sorter (fingerprints only, and only while the switch is on): see features/photos/sorter/share.ts.
  startSorterSharing(userId);
  refresh();
  // "The app was opened" is counted once per page load per dentist, then everything waiting is sent.
  if (openedFor !== userId) {
    openedFor = userId;
    void track('app_opened', {}).finally(flush);
  } else {
    flush();
  }
}

/** Stop syncing (sign-out or account switch). Whatever is still in the outbox stays on the device for next time. */
export function stopSync(): void {
  stopIssueReporting();
  stopSorterSharing();
  current?.stop();
  current = null;
  checkedAt = null;
  useEmailGate.getState().clear();
  useSyncStatus.setState(IDLE);
}

/**
 * "Sync now" button: sends everything waiting. With nothing to send it still refreshes the licence card from the
 * server, so the button always does something useful. Resolves when finished.
 */
/** Send whatever is waiting, without refreshing the session (used right before logging out). */
export async function flushOutbox(): Promise<void> {
  await current?.engine.flush();
}

export async function syncNow(): Promise<void> {
  const active = current;
  if (!active) return;
  await active.engine.flush();
  const s = await active.engine.status();
  if (s.pending === 0 && !s.lastError && current === active) {
    await useSession.getState().refresh();
    if (useSession.getState().online) checkedAt = Date.now();
  }
  if (current === active) useSyncStatus.setState(withChecked(await active.engine.status()));
}
