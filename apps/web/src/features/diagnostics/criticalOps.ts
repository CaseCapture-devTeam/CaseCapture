import { recordEvent, setTraceId, startTrace, type JourneyStatus } from './buffer';

const traceStack: string[] = [];

function pushTrace(id: string): void {
  traceStack.push(id);
  setTraceId(id);
}

function popTrace(): void {
  traceStack.pop();
  setTraceId(traceStack[traceStack.length - 1] ?? null);
}

function statusOfError(e: unknown): JourneyStatus {
  if (e && typeof e === 'object' && 'code' in e && e.code === 'offline') return 'offline';
  return 'error';
}

function safeDetail(e: unknown): string | undefined {
  if (e && typeof e === 'object' && 'code' in e && typeof e.code === 'string') return e.code;
  if (e instanceof Error) return e.name;
  return undefined;
}

/**
 * Run an async operation under a fresh trace id, recording a start event and an ok/error/offline end event.
 * The trace id is active during the operation, so API calls inside it carry the same correlation id.
 */
export async function traceOp<T>(name: string, fn: () => Promise<T>, opts: { screen?: string } = {}): Promise<T> {
  const traceId = startTrace();
  pushTrace(traceId);
  const startedAt = performance.now();
  try {
    recordEvent({ name: `${name}.start`, status: 'start', screen: opts.screen });
    const result = await fn();
    recordEvent({ name, status: 'ok', screen: opts.screen, durationMs: performance.now() - startedAt });
    return result;
  } catch (e) {
    recordEvent({
      name,
      status: statusOfError(e),
      screen: opts.screen,
      durationMs: performance.now() - startedAt,
      detail: safeDetail(e),
    });
    throw e;
  } finally {
    popTrace();
  }
}
