import type { DriveStatus } from '@/features/drive/store';
import { ownBuildId } from '@/app/buildId';
import type { LockState } from '@/features/drive/passLock';
import type { PassReport, StageReport } from '@/features/drive/passReport';
import type { RequestNote } from '@/features/drive/netLog';
import type { PassRequest } from '@/features/drive/passReport';
import type { MirrorSkip, MirrorState, MirrorStats } from '@/features/live/mirror';
import { MIRROR_SKIPS } from '@/features/live/mirror';
import { TABLE_GROUPS, type StorageKind, type TableGroup } from '@/features/drive/diag/storageTiming';
import type { StorageStep, StorageTestResult, StorageVerdict } from './storageTest';
import { sizeText } from '@/features/drive/diag/deviceInfo';
import { NOTES_SKIPS, type Arrival, type NotesState, type NotesStats } from '@/features/syncnotes/store';

/**
 * The "Sync details" screen as plain data, and the same as text for "Copy details". The text is for the people who help (support): it is always in
 * English, and it holds NO patient names: a case is only ever its id (a random 12-character code that means nothing outside this device).
 */

export interface SyncDetailsInput {
  /** Now (ms since 1970). */
  now: number;
  origin: string;
  /** The build of the running app, or null while developing. */
  build: string | null;
  online: boolean;
  /** The tab is on screen. */
  visible: boolean;
  drive: {
    /** Google Drive is available to this account and set up on this server. */
    available: boolean;
    status: DriveStatus;
    email: string | null;
    lastError: string | null;
    lastBackupAt: number | null;
    lastLookAt: number | null;
    lastRestoreAt: number | null;
    lock: LockState;
    /** The last case that came in from another device: how long after it was saved there (about; never below zero). */
    lastArrival?: { afterMs: number; at: number } | null;
    /** The last send: how many requests its sending step made. */
    lastSend?: { requests: number; at: number } | null;
  };
  /** Cases waiting to be sent, by id. */
  unsentCaseIds: string[];
  unsentPhotos: number;
  /** Cases a newer copy from another device waits for (they are open in the editor), by id. */
  heldCaseIds: string[];
  usagePending: number;
  usageLastError: string | null;
  /** The live line (features/live), when the caller has it. */
  live?: { state: string; since: number | null; lastMessageAt: number | null; tries: number; lastClose: { code: number; at: number } | null };
  /** The instant mirror (features/live/mirror.ts): whether it is on or why not, and the last change that came through it. */
  mirror?: { state: MirrorState; lastArrival: { afterMs: number; at: number } | null; stats?: MirrorStats };
  /** Change notes (features/syncnotes): whether they work on this device, what they did since the app opened, and how the last changes arrived (by note or by the whole case). */
  notes?: { state: NotesState; deviceOff: boolean; stats: NotesStats; arrivals: Arrival[]; lastCatchUp: { at: number; changes: number } | null; waiting: { drive: number; line: number } };
  /** What kind of device this is and how its storage and service worker stand (read by the screen; see features/drive/diag). */
  device?: DeviceFacts;
  passes: PassReport[];
  /** The last "Test this device's storage" result kept on this device (features/sync/storageTest.ts), when there is one. */
  storageTest?: StorageTestResult | null;
  /** The problem reports: whether the switch is on, and the last report that reached our server (kept on this device). */
  issueReports?: { enabled: boolean; lastSent: { at: number; kind: string | null; count: number } | null };
  /** The device check ("This device", features/deviceCheck): one entry per line, the status and which sentence applied. Words only, no numbers about cases. */
  deviceCheck?: { id: string; status: string; variant: string; affectsData: boolean }[];
}

export interface DeviceFacts {
  /** "Chrome 141 on Android 12": family and major version only. */
  browser: string;
  /** Running as an installed app (true), in a browser tab (false), or unknown (null). */
  installed: boolean | null;
  storage: { usedBytes: number | null; quotaBytes: number | null; persistent: boolean | null };
  cases: number | null;
  photos: number | null;
  /** The picture check: its state, when it last finished (0 = never), and how many times a stuck device read its pictures again since the app opened. */
  pictures: { state: string; lastCheckAt: number; healed: number };
  /** The service worker of the installed app. */
  sw: { supported: boolean; controlled: boolean; installing: boolean; waiting: boolean };
}

/** The build id of the running app, set at deploy (see app/buildId.ts); null in development. */
export const buildId = ownBuildId;

/** 640 -> "640 ms", 1234 -> "1.2 s", 95_000 -> "1 min 35 s". */
export function formatMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return s === 0 ? `${m} min` : `${m} min ${s} s`;
}

const clock = (at: number): string => new Date(at).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
const ago = (now: number, at: number | null): string => (at === null ? 'never' : `${formatMs(Math.max(0, now - at))} ago (${clock(at)})`);
const requestText = (r: RequestNote): string => `${r.kind}, ${formatMs(r.ms)}, ${r.failure ? r.failure : r.status === null ? 'no status' : `status ${r.status}`}`;

function stageText(s: StageReport): string {
  const parts = [`${s.stage} ${formatMs(s.ms)}${s.ms >= SPLIT_MIN_MS ? splitText(s) : ''}`];
  if (s.restored) parts.push(`${s.restored} case${s.restored === 1 ? '' : 's'} brought in`);
  if (s.casesSent) parts.push(`${s.casesSent} case${s.casesSent === 1 ? '' : 's'} sent`);
  if (s.photosSent) parts.push(`${s.photosSent} photo${s.photosSent === 1 ? '' : 's'} sent`);
  if (!s.ok) parts.push(`FAILED${s.error ? ` (${s.error})` : ''}`);
  return parts.join(', ');
}

const MIRROR_TEXT: Record<MirrorState, string> = {
  on: 'on',
  noKey: 'off: this device has no account key',
  keyOld: "off: this device's account key is out of date. Type your password once to fix it.",
  keyUnknown: "not confirmed: could not check this device's account key against our server",
  lineClosed: 'off: live line closed',
  oldServer: 'off: our server does not carry it yet',
  noDrive: 'off: Google Drive is not connected on this device',
};

const SKIP_TEXT: Record<MirrorSkip, string> = {
  cannotOpen: "could not open it (this device's account key differs)",
  noKey: 'this device has no account key',
  alreadyHad: 'already had this version or a newer one',
  notHere: 'that case is not on this device',
  noDrive: 'Google Drive not connected here',
  tooBig: 'too big, left to Google Drive',
  rateCap: 'over the rate cap',
  keptForEditor: 'kept for the open case until a calm moment',
  needsDrive: 'needs pictures this device lacks, Google Drive brings it',
  unusable: 'damaged or not the case it said',
};

const KIND_TEXT: Record<StorageKind, string> = { health: 'health check', cases: 'reading cases', pictures: 'reading pictures', settings: 'reading settings', writing: 'writing' };
const TABLE_TEXT: Record<TableGroup, string> = { cases: 'cases', photos: 'photos (pictures)', kv: 'kv (settings)', photoTiny: 'photoTiny (thumbnail copies)', photoSync: 'photoSync (backup notes)', other: 'other' };
const STORAGE_ORDER: StorageKind[] = ['health', 'cases', 'pictures', 'settings', 'writing'];

/** A step that took this long or more tells where its time went. */
export const SPLIT_MIN_MS = 2_000;
/** A read of the device database that takes this long at the start of a pass is called slow. */
export const SLOW_STORAGE_MS = 500;

/** "internet 3.2 s (of it 2.8 s before the request left: ...), this device's storage 1.1 s (...), waiting 57 s, paused by the device 55 s". */
function splitText(s: StageReport): string {
  const x = s.split;
  if (!x) return '';
  const parts: string[] = [];
  let net = `internet ${formatMs(x.internet)}`;
  if (x.beforeSent !== null && x.beforeSent >= 100) {
    const inner = [`${formatMs(x.beforeSent)} before the request left`];
    if (x.connecting !== null && x.connecting >= 100) inner.push(`${formatMs(x.connecting)} making a connection`);
    if (x.worker !== null && x.worker >= 100) inner.push(`${formatMs(x.worker)} waking the app's helper`);
    net += ` (of it ${inner.join(', ')})`;
  }
  parts.push(net);
  const kinds = STORAGE_ORDER.filter((k) => (x.storageKinds[k] ?? 0) > 0).map((k) => `${KIND_TEXT[k]} ${formatMs(x.storageKinds[k]!)}`);
  parts.push(`this device's storage ${formatMs(x.storage)}${kinds.length ? ` (busy with: ${kinds.join(', ')})` : ''}`);
  const tables = TABLE_GROUPS.filter((g) => (x.storageTables?.[g] ?? 0) > 0).map((g) => `${TABLE_TEXT[g]} ${formatMs(x.storageTables![g]!)}`);
  if (tables.length) parts.push(`storage by table: ${tables.join(' · ')}`);
  const others = Object.entries(x.otherTables ?? {}).sort((a, b) => b[1] - a[1]).map(([name, v]) => `${name} ${formatMs(v)}`);
  if (others.length) parts.push(`of "other": ${others.join(', ')}`);
  if (x.slowestStorage && x.slowestStorage.ms >= 1_000) parts.push(`slowest storage request ${KIND_TEXT[x.slowestStorage.kind]} ${formatMs(x.slowestStorage.ms)}`);
  if (x.refreshLock >= 100) parts.push(`waiting for another window's sign-in renewal ${formatMs(x.refreshLock)}`);
  parts.push(`waiting ${formatMs(x.waiting)}`);
  if (x.paused >= 1_000) parts.push(`paused by the device ${formatMs(x.paused)}`);
  return ` (${parts.join(', ')})`;
}

const times = (n: number): string => (n === 1 ? 'once' : `${n} times`);

/** The lines about what kind of device this is (browser, storage, the installed app's helper, how the first pass began). */
function deviceLines(i: SyncDetailsInput): string[] {
  const d = i.device;
  if (!d) return [];
  const out: string[] = [];
  out.push(`  Browser: ${d.browser}`);
  out.push(`  Opened as: ${d.installed === null ? 'unknown' : d.installed ? 'installed app' : 'browser tab'}`);
  const used = d.storage.usedBytes === null ? 'unknown' : sizeText(d.storage.usedBytes);
  const quota = d.storage.quotaBytes === null ? 'unknown' : sizeText(d.storage.quotaBytes);
  out.push(`  Device storage: ${used} used of ${quota} allowed; kept safe from clearing: ${d.storage.persistent === null ? 'unknown' : d.storage.persistent ? 'yes' : 'no'}`);
  out.push(`  On this device: ${d.cases ?? 'unknown'} cases, ${d.photos ?? 'unknown'} photos`);
  out.push(`  Picture check: ${d.pictures.state}; ${d.pictures.lastCheckAt ? `last check ${ago(i.now, d.pictures.lastCheckAt)}` : 'not run yet'}; found stuck and cleared ${times(d.pictures.healed)} since the app opened`);
  const sw = d.sw;
  if (!sw.supported) out.push('  Service worker: not available in this browser');
  else {
    const last = i.passes[0];
    const during = last?.swInstallMs ? `yes, ${formatMs(last.swInstallMs)}${last.swInstallState ? ` (ended ${last.swInstallState})` : ''}` : 'no';
    out.push(`  Service worker: controlling this page: ${sw.controlled ? 'yes' : 'no'}; new version: ${sw.installing ? 'installing now' : sw.waiting ? 'waiting' : 'none'}; install ran during the last pass: ${last ? during : 'no pass yet'}`);
  }
  const probed = i.passes.find((p) => typeof p.storageProbeMs === 'number');
  if (probed) {
    const ms = probed.storageProbeMs as number;
    const busy = probed.storageProbeBusy?.length ? `; busy with: ${probed.storageProbeBusy.map((k) => KIND_TEXT[k]).join(', ')}` : '';
    out.push(`  Storage speed: answered in ${formatMs(ms)} at the start of pass #${probed.id}${ms >= SLOW_STORAGE_MS ? ` (SLOW)${busy}` : ''}`);
  }
  const first = [...i.passes].reverse().find((p) => p.startNotes);
  if (first?.startNotes && first.appAgeMs !== undefined) {
    const n = first.startNotes;
    const bits = [`signed in at ${n.signedInAt === null ? 'unknown' : formatMs(n.signedInAt)}`, `sync started at ${n.engineAt === null ? 'unknown' : formatMs(n.engineAt)}`];
    bits.push(`its start timer fired ${first.timerLateMs ? `${formatMs(first.timerLateMs)} late` : 'on time'}`);
    if (first.lockWaitMs >= 50) bits.push(`${formatMs(first.lockWaitMs)} waiting for the sync lock`);
    bits.push(`tab hidden for ${formatMs(n.hiddenBeforeMs)} before it`);
    out.push(`  First pass: began ${formatMs(first.appAgeMs)} after the app opened (${bits.join('; ')})`);
  }
  return out;
}

/** The lines under a pass: storage speed, paused / hidden, service worker install. */
function passNotes(p: PassReport): string[] {
  const out: string[] = [];
  if (typeof p.storageProbeMs === 'number') {
    const busy = p.storageProbeBusy?.length ? ` (busy with: ${p.storageProbeBusy.map((k) => KIND_TEXT[k]).join(', ')})` : '';
    out.push(p.storageProbeMs >= SLOW_STORAGE_MS ? `storage was SLOW to answer at the start: ${formatMs(p.storageProbeMs)}${busy}` : `storage answered in ${formatMs(p.storageProbeMs)} at the start`);
  }
  if (p.pauses || p.hiddenMs !== undefined) {
    const watched: string[] = [];
    watched.push(p.pauses ? `paused by the device: ${times(p.pauses.count)}, ${formatMs(p.pauses.totalMs)} in all, longest ${formatMs(p.pauses.longestMs)}` : 'not paused by the device');
    watched.push(p.hiddenMs ? `tab hidden for ${formatMs(p.hiddenMs)} of this pass` : 'tab stayed on screen');
    if (p.froze) watched.push(`page frozen by the browser ${times(p.froze)}`);
    out.push(watched.join('; '));
  }
  if (p.swInstallMs) out.push(`app helper (service worker) was installing for ${formatMs(p.swInstallMs)} during this pass${p.swInstallState ? ` (ended ${p.swInstallState})` : ''}`);
  return out;
}

const NOTES_TEXT: Record<NotesState, string> = {
  on: 'on',
  off: 'off: switched off for everyone by the owner',
  deviceOff: 'off: switched off on this device',
  otherTab: 'off here: another window of this browser handles it',
  noKey: 'off: this device has no account key',
  lineClosed: 'waiting: the live line is closed (Google Drive carries the changes)',
  oldServer: 'off: our server does not carry it yet',
};
const NOTES_SKIP_TEXT: Record<(typeof NOTES_SKIPS)[number], string> = {
  tooBig: 'too big for one message, left to Google Drive',
  rateCap: 'over the rate cap, sent a moment later',
  noKey: 'this device has no account key',
  failed: 'could not be written down on this device, the whole case went instead',
  cannotOpen: "could not open it (this device's account key differs)",
  unusable: 'damaged or not the case it said',
  quarantined: 'dated more than a day ahead (the other device clock is wrong)',
};
const ARRIVAL_TEXT: Record<Arrival['how'], string> = { note: 'by note', catchup: 'by note from Google Drive', mirror: 'by the whole case (instant mirror)', drive: 'by the whole case (Google Drive)' };

/** The lines about change notes: state, counts, the last arrivals by note and by whole case, the catch-up. */
function notesLines(i: SyncDetailsInput): string[] {
  const n = i.notes;
  if (!n) return [];
  const st = n.stats;
  const out: string[] = [];
  out.push(`  Change notes: ${NOTES_TEXT[n.deviceOff ? 'deviceOff' : n.state]}`);
  out.push(`  Change notes since the app opened: made here ${st.made}; sent ${st.sent}; received ${st.received}; written here ${st.applied}; already known ${st.duplicates}; for a case not on this device ${st.unknownCase}; missed messages noticed ${st.gaps}`);
  out.push(`  Change notes checked against the sender: ${st.checked - st.mismatches} equal; ${st.mismatches} different; ${st.unchecked} not comparable; whole case asked for again from Google Drive ${st.fallbacks} times`);
  out.push(`  Change notes waiting: ${n.waiting.line} to send; ${n.waiting.drive} to put in Google Drive. Catch-up: looks ${st.catchUps}; files read ${st.segmentsRead}; files written ${st.segmentsWritten}; notes taken from Google Drive ${st.fromDrive}; last catch-up: ${n.lastCatchUp ? `${n.lastCatchUp.changes} changes, ${ago(i.now, n.lastCatchUp.at)}` : 'never'}`);
  const why = NOTES_SKIPS.filter((k) => st.skipped[k] > 0).map((k) => `${NOTES_SKIP_TEXT[k]}: ${st.skipped[k]}`);
  out.push(`  Change notes, not sent or not written: ${why.length ? why.join('; ') : 'none'}`);
  if (n.arrivals.length === 0) out.push('  Last changes from other devices: none yet');
  else for (const a of n.arrivals) out.push(`  Change from another device: arrived in ${formatMs(a.afterMs)} ${ARRIVAL_TEXT[a.how]} (${ago(i.now, a.at)})`);
  return out;
}

/** The lines about what the instant mirror did since the app opened. */
function mirrorStatsLines(i: SyncDetailsInput): string[] {
  const st = i.mirror?.stats;
  if (!st) return [];
  const out: string[] = [];
  out.push(`  Instant mirror since the app opened: sent ${st.sent.count}${st.sent.lastAt !== null ? ` (last ${ago(i.now, st.sent.lastAt)})` : ''}; received ${st.received}; written here ${st.written.count}${st.written.lastAt !== null ? ` (last ${ago(i.now, st.written.lastAt)}, about ${formatMs(st.written.lastDelayMs ?? 0)} after it was saved)` : ''}`);
  const why = MIRROR_SKIPS.filter((k) => st.skipped[k] > 0).map((k) => `${SKIP_TEXT[k]} ${st.skipped[k]}`);
  out.push(`  Instant mirror, not written or not sent: ${why.length ? why.join('; ') : 'none'}`);
  return out;
}

const VERDICT_TEXT: Record<StorageVerdict, (pictureMs: number) => string> = {
  fast: () => 'storage is fast',
  picturesSlow: (ms) => `the pictures' files answer slowly (about ${formatMs(ms)} each); the sync avoids them`,
  allSlow: () => 'everything answers slowly: the storage itself is slow',
  smallSlow: () => 'the small things (cases, settings) answer slowly; the pictures are fine',
  picturesStuck: () => 'a picture file did not answer in time',
  empty: () => 'nothing to measure yet (no cases or pictures)',
  failed: () => 'the test could not run',
};
const STEP_TEXT: Record<StorageStep, string> = {
  caseKeys: 'all case keys',
  caseRecords: 'case records',
  photoRows: 'photo rows',
  pictureReads: 'picture file reads (1 byte)',
  tinyReads: 'thumbnail copies',
  settingWrite: 'one small write',
};

/** The lines about the last "Test this device's storage" (none when it was never run). */
function storageTestLines(i: SyncDetailsInput): string[] {
  const r = i.storageTest;
  if (!r) return [];
  const out = ['', `Storage test (${ago(i.now, r.at)})`];
  for (const s of r.steps) {
    out.push(`  ${STEP_TEXT[s.step]}: ${s.failed ? (s.failed === 'timeout' ? 'no answer in time' : 'failed') : s.items === 0 ? 'none to try' : `${s.items} in ${formatMs(s.ms)} (${formatMs(s.perItemMs)} each)`}`);
  }
  out.push(`  Verdict: ${VERDICT_TEXT[r.verdict](r.pictureMs)}`);
  return out;
}

const REASON_TEXT: Record<string, string> = {
  ok: 'OK',
  rate_limited: 'rate limited',
  sign_in_expired: 'sign-in expired',
  not_found: 'not found',
  google_problem: 'Google problem',
  our_server_problem: 'our server problem',
  refused: 'refused',
  timed_out: 'timed out',
  no_connection: 'no connection',
  cancelled: 'cancelled',
  drive_full: 'Google Drive is full',
  other: 'other',
};

const isBadRequest = (r: PassRequest): boolean => (r.reason !== undefined && r.reason !== 'ok') || r.status === null || r.status >= 400;

/** One line per request: kind, status, the answer in short words, time, size, our error code, and why it was tried again. */
export function requestRowText(r: PassRequest): string {
  const parts = [r.kind, r.status === null ? 'no answer' : `status ${r.status}`, REASON_TEXT[r.reason ?? 'other'] ?? 'other', formatMs(r.ms)];
  parts.push(r.bytes ? sizeText(r.bytes) : 'size unknown');
  if (r.code) parts.push(`code ${r.code}`);
  if (r.retried) parts.push(`tried again after: ${REASON_TEXT[r.retried] ?? r.retried}`);
  return parts.join(', ');
}

/** The lines under a pass for its requests: failed ones first, then the slowest, at most 20, and the retries. */
function requestLines(p: PassReport): string[] {
  const list = p.requestList ?? [];
  if (list.length === 0) return [];
  const ordered = [...list].sort((a, b) => Number(isBadRequest(b)) - Number(isBadRequest(a)) || b.ms - a.ms);
  const out = [`requests of this pass (${list.length}${ordered.length > 20 ? ', first 20 shown' : ''}; failed first, then the slowest):`];
  for (const r of ordered.slice(0, 20)) out.push(`  - ${requestRowText(r)}${r.stage ? ` [${r.stage}]` : ''}`);
  if (p.retries?.length) out.push(`tried again: ${p.retries.map((r) => `${r.count}x ${r.kind} (${REASON_TEXT[r.reason] ?? r.reason}, waited ${formatMs(r.waitMs)})`).join('; ')}`);
  return out;
}

/** The whole screen as text. */
export function syncDetailsText(i: SyncDetailsInput): string {
  const d = i.drive;
  const lines: string[] = [];
  lines.push('CaseCapture sync details');
  lines.push(`Taken: ${clock(i.now)}`);
  lines.push('');
  lines.push('This device');
  lines.push(`  Address: ${i.origin}`);
  lines.push(`  App version: ${i.build ?? 'development'}`);
  lines.push(`  Internet: ${i.online ? 'online' : 'offline'}; tab: ${i.visible ? 'on screen' : 'hidden'}`);
  lines.push(`  Google Drive: ${!d.available ? 'not available' : d.status === 'disconnected' ? 'not connected' : `connected${d.email ? ` (${d.email})` : ''}; state ${d.status}; last problem ${d.lastError ?? 'none'}`}`);
  lines.push(`  Sync lock: ${d.lock === 'this_tab' ? 'held by this tab' : d.lock === 'other_tab' ? 'held by another tab' : 'free'}`);
  lines.push(`  Last backup: ${ago(i.now, d.lastBackupAt)}`);
  lines.push(`  Last look at Google Drive: ${ago(i.now, Math.max(d.lastLookAt ?? 0, d.lastRestoreAt ?? 0) || null)}`);
  lines.push(`  Last change from another device: ${d.lastArrival ? `on screen about ${formatMs(Math.max(0, d.lastArrival.afterMs))} after it was saved (through Google Drive); ${ago(i.now, d.lastArrival.at)}` : 'none yet'}`);
  if (i.mirror) lines.push(`  Last change by the instant mirror: ${i.mirror.lastArrival ? `on screen about ${formatMs(Math.max(0, i.mirror.lastArrival.afterMs))} after it was saved (instant mirror); ${ago(i.now, i.mirror.lastArrival.at)}` : 'none yet'}`);
  lines.push(`  Requests in the last send: ${d.lastSend ? `${d.lastSend.requests}; ${ago(i.now, d.lastSend.at)}` : 'none yet'}`);
  lines.push(...deviceLines(i));
  if (i.issueReports) lines.push(`  Problem reports: ${i.issueReports.enabled ? 'on' : 'off (nothing is collected)'}; last one sent: ${i.issueReports.lastSent ? `${ago(i.now, i.issueReports.lastSent.at)} (${i.issueReports.lastSent.kind ?? 'report'})` : 'none yet'}`);
  lines.push(...storageTestLines(i));
  if (i.deviceCheck?.length) {
    lines.push('');
    lines.push('Device check');
    for (const l of i.deviceCheck) lines.push(`  ${l.id}: ${l.status === 'ok' ? 'ok' : l.status === 'warn' ? 'WARNING' : 'note'} (${l.variant}${l.affectsData ? '; puts cases at risk' : ''})`);
  }
  lines.push('');
  lines.push('Waiting');
  lines.push(`  Cases not sent yet: ${i.unsentCaseIds.length}${i.unsentCaseIds.length ? ` (${i.unsentCaseIds.join(', ')})` : ''}`);
  lines.push(`  Photos not sent yet: ${i.unsentPhotos}`);
  lines.push(`  Cases waiting for a good moment to update: ${i.heldCaseIds.length}${i.heldCaseIds.length ? ` (${i.heldCaseIds.join(', ')})` : ''}`);
  lines.push(`  Usage counts waiting for our server: ${i.usagePending}${i.usageLastError ? ` (last problem: ${i.usageLastError})` : ''}`);
  if (i.live) {
    const l = i.live;
    lines.push('');
    lines.push('Live line');
    lines.push(`  State: ${l.state}; since ${ago(i.now, l.since)}`);
    lines.push(`  Last message: ${ago(i.now, l.lastMessageAt)}; tries since it last connected: ${l.tries}`);
    lines.push(`  Last close code: ${l.lastClose ? `${l.lastClose.code} (${ago(i.now, l.lastClose.at)})` : 'none'}`);
  }
  if (i.mirror) lines.push(`  Instant mirror: ${MIRROR_TEXT[i.mirror.state]}`);
  lines.push(...mirrorStatsLines(i));
  lines.push(...notesLines(i));
  lines.push('');
  lines.push(`Last ${i.passes.length} pass${i.passes.length === 1 ? '' : 'es'} (newest first)`);
  if (i.passes.length === 0) lines.push('  none since the app opened');
  for (const p of i.passes) {
    lines.push(`  #${p.id} ${clock(p.startedAt)} - ${p.why}${p.manual ? ' (asked for)' : ''}${p.quiet ? ' (quiet)' : ''} -> ${p.outcome}${p.errorKind ? ` (${p.errorKind})` : ''} in ${formatMs(p.totalMs)}${p.lockWaitMs >= 50 ? `, waited ${formatMs(p.lockWaitMs)} for the lock` : ''}${p.timerLateMs && p.timerLateMs >= 1_000 ? `, its timer fired ${formatMs(p.timerLateMs)} late` : ''}`);
    if (p.stages.length) {
      // A step that tells where its time went gets a line of its own (with its slowest request); short steps stay on one line.
      const long = p.stages.some((s) => s.split && s.ms >= SPLIT_MIN_MS);
      if (!long) lines.push(`      ${p.stages.map(stageText).join(' | ')}`);
      else
        for (const s of p.stages) {
          lines.push(`      ${stageText(s)}`);
          if (s.slowest && s.ms >= SPLIT_MIN_MS) lines.push(`          slowest request in this step: ${requestText(s.slowest)}; ${s.requests} request${s.requests === 1 ? '' : 's'}`);
        }
    }
    for (const note of passNotes(p)) lines.push(`      ${note}`);
    for (const row of requestLines(p)) lines.push(`      ${row}`);
    if (p.slowest) lines.push(`      slowest request: ${requestText(p.slowest)}; ${p.requests} request${p.requests === 1 ? '' : 's'}`);
  }
  return lines.join('\n');
}
