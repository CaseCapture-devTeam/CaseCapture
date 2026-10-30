import { useSettings } from '@/app/stores';
import { routePattern } from '@/features/issues/scrub';

const SESSION_KEY = 'cc:diagnostics:session';
const SEQ_KEY = 'cc:diagnostics:seq';

export type JourneyStatus = 'start' | 'ok' | 'error' | 'offline' | 'cancelled';

export interface JourneyEvent {
  seq: number;
  at: number;
  name: string;
  status?: JourneyStatus;
  screen?: string;
  durationMs?: number;
  traceId?: string;
  serverTraceId?: string;
  detail?: string;
}

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function readSessionId(): string {
  try {
    const stored = sessionStorage.getItem(SESSION_KEY);
    if (stored) return stored;
  } catch {
    /* storage may be unavailable */
  }
  const id = newId();
  try {
    sessionStorage.setItem(SESSION_KEY, id);
  } catch {
    /* ignore */
  }
  return id;
}

function readSeq(): number {
  try {
    const raw = sessionStorage.getItem(SEQ_KEY);
    const n = raw ? Number.parseInt(raw, 10) : NaN;
    if (Number.isFinite(n) && n > 0) return n;
  } catch {
    /* ignore */
  }
  return 1;
}

function writeSeq(n: number): void {
  try {
    sessionStorage.setItem(SEQ_KEY, String(n));
  } catch {
    /* ignore */
  }
}

let sessionId = readSessionId();
let nextSeq = readSeq();
let activeTraceId: string | null = null;

export function currentSessionId(): string {
  return sessionId;
}

export function currentTraceId(): string | null {
  return activeTraceId;
}

export function setTraceId(id: string | null): void {
  activeTraceId = id;
}

export function startTrace(): string {
  const id = newId();
  setTraceId(id);
  return id;
}

export function clearTrace(): void {
  activeTraceId = null;
}

/** Reset in-memory and sessionStorage state. For tests only. */
export function resetDiagnosticsForTests(): void {
  sessionId = newId();
  nextSeq = 1;
  activeTraceId = null;
  try {
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SEQ_KEY);
    sessionStorage.setItem(SESSION_KEY, sessionId);
    sessionStorage.setItem(SEQ_KEY, '1');
  } catch {
    /* ignore */
  }
}

function safeName(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9_.]/g, '.').replace(/\.{2,}/g, '.').slice(0, 40) || 'event';
}

function safeDetail(input: string | undefined): string | undefined {
  if (!input) return undefined;
  const trimmed = input.replace(/\s+/g, ' ').trim().slice(0, 120);
  return trimmed || undefined;
}

export function reportsEnabled(): boolean {
  try {
    return useSettings.getState().issueReports !== false;
  } catch {
    return false;
  }
}

export function makeEvent(info: {
  name: string;
  status?: JourneyStatus;
  screen?: string;
  durationMs?: number;
  serverTraceId?: string;
  detail?: string;
}): JourneyEvent | null {
  if (!reportsEnabled()) return null;
  const ev: JourneyEvent = {
    seq: nextSeq++,
    at: Date.now(),
    name: safeName(info.name),
    ...(info.status ? { status: info.status } : {}),
    ...(info.screen ? { screen: routePattern(info.screen) } : {}),
    ...(typeof info.durationMs === 'number' && Number.isFinite(info.durationMs) ? { durationMs: Math.max(0, Math.round(info.durationMs)) } : {}),
    ...(activeTraceId ? { traceId: activeTraceId } : {}),
    ...(info.serverTraceId ? { serverTraceId: info.serverTraceId } : {}),
    ...(info.detail ? { detail: safeDetail(info.detail) } : {}),
  };
  writeSeq(nextSeq);
  return ev;
}
