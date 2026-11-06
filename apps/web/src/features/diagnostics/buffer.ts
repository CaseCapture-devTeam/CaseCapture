import { kvGet, kvSet } from '@/storage/db';
import { routePattern } from '@/features/issues/scrub';
import {
  currentSessionId,
  currentTraceId,
  recordEvent as recordEventRaw,
  resetDiagnosticsForTests,
  setTraceId,
  startTrace,
  type JourneyEvent,
  type JourneyStatus,
} from './session';

const BUFFER_KEY = 'diagnostics.buffer';
const MAX_EVENTS = 40;
const MAX_BYTES = 6 * 1024;

let memory: JourneyEvent[] = [];
let loadedFromStorage = false;
let pendingWrite: Promise<void> | null = null;

async function readFromStorage(): Promise<JourneyEvent[]> {
  const raw = await kvGet<unknown>(BUFFER_KEY, []).catch(() => []);
  return Array.isArray(raw)
    ? (raw as JourneyEvent[]).filter(
        (e) => e && typeof e.seq === 'number' && typeof e.at === 'number' && typeof e.name === 'string',
      )
    : [];
}

export async function loadBuffer(): Promise<JourneyEvent[]> {
  if (!loadedFromStorage) {
    const stored = await readFromStorage();
    memory = mergeBySeq(stored, memory);
    loadedFromStorage = true;
  }
  memory = trim(memory);
  return memory;
}

export async function readBuffer(): Promise<JourneyEvent[]> {
  return loadBuffer();
}

export async function clearBuffer(): Promise<void> {
  memory = [];
  loadedFromStorage = true;
  await kvSet(BUFFER_KEY, []);
}

/** Keep a deterministic order when storage and memory both hold events. */
function mergeBySeq(a: JourneyEvent[], b: JourneyEvent[]): JourneyEvent[] {
  const map = new Map<number, JourneyEvent>();
  for (const e of a) map.set(e.seq, e);
  for (const e of b) map.set(e.seq, e);
  return Array.from(map.values()).sort((x, y) => x.seq - y.seq);
}

function sizeOf(events: JourneyEvent[]): number {
  return JSON.stringify(events).length;
}

function trim(events: JourneyEvent[]): JourneyEvent[] {
  const trimmed = events.slice(-MAX_EVENTS);
  while (trimmed.length > 0 && sizeOf(trimmed) > MAX_BYTES) {
    trimmed.shift();
  }
  return trimmed;
}

async function persist(): Promise<void> {
  memory = trim(memory);
  try {
    await kvSet(BUFFER_KEY, memory);
  } catch {
    /* the buffer is best-effort: a closed or missing db must not break the app */
  }
}

async function schedulePersist(): Promise<void> {
  if (pendingWrite) return pendingWrite;
  pendingWrite = persist().finally(() => {
    pendingWrite = null;
  });
  return pendingWrite;
}

/** Append one event to the local session buffer. The event is ignored if recording is disabled. */
export function appendEvent(event: JourneyEvent | null): void {
  if (!event) return;
  memory.push(event);
  void schedulePersist();
}

export function recordEvent(info: {
  name: string;
  status?: JourneyStatus;
  screen?: string;
  durationMs?: number;
  serverTraceId?: string;
  detail?: string;
}): JourneyEvent | null {
  const ev = recordEventRaw({
    ...info,
    ...(info.screen ? { screen: routePattern(info.screen) } : {}),
  });
  appendEvent(ev);
  return ev;
}

export { setTraceId, startTrace, currentSessionId, currentTraceId, resetDiagnosticsForTests };
export type { JourneyEvent, JourneyStatus };

/** Reset only the in-memory buffer state. For tests that simulate a module reload. */
export function resetBufferForTests(): void {
  memory = [];
  loadedFromStorage = false;
}

export interface DiagnosticContext {
  sessionId?: string;
  clientTraceId?: string;
  serverTraceId?: string;
  journey?: JourneyEvent[];
}

/** Snapshot of recent events to attach to a problem report. Empty when recording is disabled. */
export async function flushSessionToReport(): Promise<DiagnosticContext> {
  const events = await loadBuffer();
  if (events.length === 0) return {};
  const serverTraceId = [...events].reverse().find((e) => e?.serverTraceId)?.serverTraceId;
  return {
    sessionId: currentSessionId(),
    clientTraceId: currentTraceId() ?? undefined,
    serverTraceId,
    journey: events.slice(-MAX_EVENTS),
  };
}
