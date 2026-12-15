import { DEFAULT_SETTINGS, useEditor, useSettings, useSpecialties } from './stores';
import { followOtherTabs } from './followTabs';
import { useLearning } from '@/features/learning/engine';
import { useToothOptions } from '@/features/specialties/widgets/teeth/mine.store';
import { purgeTrash } from '@/features/cases/repo';
import { startSync, stopSync } from '@/features/sync/engine';
import { startBilling, stopBilling } from '@/features/billing/lifecycle';
import { startDrive, stopDrive } from '@/features/drive/lifecycle';
import { startPrefs, stopPrefs } from '@/features/prefs/sync';
import { startTimeZoneReport, stopTimeZoneReport } from '@/features/prefs/timeZone';
import { startLive, stopLive } from '@/features/live/line';
import { startNotes, stopNotes } from '@/features/syncnotes/appRuntime';
import { startPulse, stopPulse } from '@/features/pulse/start';
import { startPush, stopPush } from '@/features/push/start';
import { startDeviceCheck, stopDeviceCheck } from '@/features/deviceCheck/store';
import { startPhotoHealth, stopPhotoHealth } from '@/features/photos/health/start';
import { startTeam, stopTeam } from '@/features/team/lifecycle';
import { startPages, stopPages } from '@/features/pages/lifecycle';
import { startLibrarySync, stopLibrarySync } from '@/features/library/sync';
import { startTinyFill, stopTinyFill } from '@/features/photos/tinyFill';
import { afterFirstDrivePass, stopCalmStart } from './calmStart';
import { useSession } from '@/features/auth/session';
import { resetOverlayStores } from './signOutReset';
import { startContentRefresh, stopContentRefresh } from '@/features/content/store';
import { kvGet, kvSet } from '@/storage/db';
import { doctorToSeed } from '@/lib/text';
import { useAnswers } from '@/features/patientPage/retention/answers';
import { usePatientEngine } from '@/features/patientPage/retention/engine';

/** Stops following the other tabs of this browser (see followTabs.ts). */
let stopCrossTab: (() => void) | null = null;

/**
 * The background jobs that are not needed to show the dentist's work wait until the app has settled, one after the other, so a slow tablet is never doing everything at the same moment right after it opens:
 * the first Drive pass goes first (calm start), the picture check and the thumbnail filler follow it, the patient pages' updater looks at 20 s, the reminders at 30 s, the links' key locking at 25 s, and the
 * text reader's files are fetched at 35 s. (The photo sorter's engines load only when photos are added.)
 */
export const READER_PREPARE_DELAY_MS = 35_000;
let readerTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * The in-memory stores mirror ONE dentist's on-device database. Call this right after that database is open
 * (sign-in, account switch, app start) to fill them; call `resetUserState` when leaving so the next person
 * never sees the previous person's settings, logo or half-open case.
 */
export function loadUserState() {
  const ignore = (e: unknown) => console.warn('Could not load saved data', e);
  // Order matters: the settings load, then the account's preferences arrive (at most a few seconds), then the first-time name seeding,
  // so a dentist who already named themselves on another device keeps that name.
  const accountId = useSession.getState().user?.id;
  void useSettings
    .getState()
    .load()
    .then(() => (accountId ? startPrefs(accountId) : undefined))
    .then(seedDoctorName)
    .catch(ignore);
  void useSpecialties.getState().load().catch(ignore);
  void useLearning.getState().load().catch(ignore);
  void useToothOptions.getState().load().catch(ignore);
  void purgeTrash().catch(ignore);
  const userId = useSession.getState().user?.id;
  if (userId) {
    // Automatic backup to the dentist's own Google Drive (only runs when it is available and connected). FIRST of everything that starts here: on a slow tablet
    // the first pass is the one that matters, so picture health and the thumbnail filler wait for it (or 20 seconds): a calm start (see calmStart.ts).
    startDrive(userId);
    // Change notes (the fast lane of sync): small locked notes between the dentist's own devices, with catch-up segments in the dentist's own Drive. Does nothing when the owner's switch or this device's switch is off.
    startNotes(userId);
    const calm = afterFirstDrivePass();
    // Background sync of anonymous usage (one engine per signed-in dentist).
    startSync(userId);
    stopCrossTab?.();
    stopCrossTab = followOtherTabs(userId);
    // The live account: ask the server every ~20 seconds (while visible) whether anything changed, and keep the library file in step.
    startPulse(userId);
    // Tell the server which time zone this dentist lives in (a place name, only when it changed), so the dates it writes match the phone. Not in the tests.
    if (import.meta.env.MODE !== 'test') startTimeZoneReport(userId);
    // The live line: the server says which part changed the moment it does; the pulse above becomes the safety check while it is open.
    if (import.meta.env.MODE !== 'test') startLive(userId);
    // Phone notifications (team cases, support, payments, rewards): on by default, so a phone whose browser already allowed them registers itself here; the server and
    // the phone agree about the subscription. It never asks a question: the ask is the first-run step, the Home card and the Settings switch (always from a tap).
    startPush();
    // The cheap device check (storage promise, room left, installed or not), a little later; it only speaks up on Home when the cases are at risk.
    if (import.meta.env.MODE !== 'test') startDeviceCheck();
    startLibrarySync(userId);
    // Team cases: the lead's engine keeps each shared case and its shared copy in step, and sends what colleagues wrote while offline.
    startTeam(userId);
    // Patient pages and shared cases keep themselves up to date a minute after their case changed (switch per page; see features/pages/autoUpdate.ts). Not in the tests: they start it themselves.
    if (import.meta.env.MODE !== 'test') startPages();
    // Picture health: notice when this device can no longer read its stored pictures, say so, and try to bring them back (never touches the pictures).
    startPhotoHealth({ after: calm });
    // When the app is idle, keep a small display copy of every thumbnail inside its photo row (so pictures still show if the browser's blob files get stuck).
    startTinyFill(calm);
    // Plan features: send payment requests saved offline, and fetch approval / rejection notices.
    startBilling(userId);
    // The owner's published content: fetch now, then every 6 hours (a sync also triggers it when a newer version exists).
    startContentRefresh();
    // When the device is idle, quietly fetch the text reader's files so reading photos and PDFs also works offline (tiny, never throws).
    if (import.meta.env.MODE !== 'test') {
      if (readerTimer) clearTimeout(readerTimer);
      readerTimer = setTimeout(() => {
        readerTimer = null;
        void import('@/features/reader/assets').then((m) => m.prepareReaderOffline()).catch(() => undefined);
      }, READER_PREPARE_DELAY_MS);
    }
  }
}

/** First time only: copy the account name into Settings ("Your name") so it shows there and on every new case. */
async function seedDoctorName() {
  const settings = useSettings.getState();
  const name = useSession.getState().user?.name;
  const seeded = await kvGet<boolean>('doctorSeeded', false);
  const next = doctorToSeed(settings.doctor, seeded, name);
  if (next) settings.patch({ doctor: next });
  if (!seeded && (next || settings.doctor.trim())) await kvSet('doctorSeeded', true);
}

export function resetUserState() {
  if (readerTimer) clearTimeout(readerTimer);
  readerTimer = null;
  // Whatever pop-up or menu was open belongs to the screen that is going away (never "open" at the next sign-in).
  resetOverlayStores();
  stopSync();
  stopLive();
  stopNotes();
  stopPulse();
  stopPush();
  stopDeviceCheck();
  stopCalmStart();
  stopPhotoHealth();
  stopTeam();
  stopPages();
  stopLibrarySync();
  stopCrossTab?.();
  stopCrossTab = null;
  stopDrive();
  stopTinyFill();
  stopBilling();
  stopPrefs();
  stopTimeZoneReport();
  stopContentRefresh();
  useEditor.setState({ c: null, photos: [], loading: false, missing: false, save: 'idle', savedAt: 0, past: [], future: [] });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: false });
  useSpecialties.setState({ custom: [] });
  useLearning.setState({ ready: false, items: new Map(), pairs: new Map() });
  useToothOptions.getState().clear();
  // What patients told this dentist (opened on this device, with first names): it belongs to the account that is leaving.
  useAnswers.getState().reset();
  // Where this dentist stands with the free cases of the patient engine belongs to the account too.
  usePatientEngine.getState().reset();
}
