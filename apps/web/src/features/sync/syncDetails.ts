import type { DriveStatus } from '@/features/drive/store';
import type { LockState } from '@/features/drive/passLock';
import type { PassReport, StageReport } from '@/features/drive/passReport';
import type { RequestNote } from '@/features/drive/netLog';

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
  mirror?: { state: 'on' | 'noKey' | 'lineClosed' | 'oldServer' | 'noDrive'; lastArrival: { afterMs: number; at: number } | null };
  passes: PassReport[];
}

/** The build id of the running app, set at deploy (`VITE_BUILD_ID`); null in development. */
export function buildId(): string | null {
  const id = import.meta.env.VITE_BUILD_ID as string | undefined;
  return typeof id === 'string' && id !== '' && id !== 'dev' ? id : null;
}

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
  const parts = [`${s.stage} ${formatMs(s.ms)}`];
  if (s.restored) parts.push(`${s.restored} case${s.restored === 1 ? '' : 's'} brought in`);
  if (s.casesSent) parts.push(`${s.casesSent} case${s.casesSent === 1 ? '' : 's'} sent`);
  if (s.photosSent) parts.push(`${s.photosSent} photo${s.photosSent === 1 ? '' : 's'} sent`);
  if (!s.ok) parts.push(`FAILED${s.error ? ` (${s.error})` : ''}`);
  return parts.join(', ');
}

const MIRROR_TEXT = {
  on: 'on',
  noKey: 'off: this device has no account key',
  lineClosed: 'off: live line closed',
  oldServer: 'off: our server does not carry it yet',
  noDrive: 'off: Google Drive is not connected on this device',
} as const;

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
  lines.push('');
  lines.push(`Last ${i.passes.length} pass${i.passes.length === 1 ? '' : 'es'} (newest first)`);
  if (i.passes.length === 0) lines.push('  none since the app opened');
  for (const p of i.passes) {
    lines.push(`  #${p.id} ${clock(p.startedAt)} - ${p.why}${p.manual ? ' (asked for)' : ''}${p.quiet ? ' (quiet)' : ''} -> ${p.outcome}${p.errorKind ? ` (${p.errorKind})` : ''} in ${formatMs(p.totalMs)}${p.lockWaitMs >= 50 ? `, waited ${formatMs(p.lockWaitMs)} for the lock` : ''}`);
    if (p.stages.length) lines.push(`      ${p.stages.map(stageText).join(' | ')}`);
    if (p.slowest) lines.push(`      slowest request: ${requestText(p.slowest)}; ${p.requests} request${p.requests === 1 ? '' : 's'}`);
  }
  return lines.join('\n');
}
