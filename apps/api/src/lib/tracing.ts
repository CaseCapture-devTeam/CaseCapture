import type { Context } from 'hono';

export interface TraceContext {
  traceId: string;
  sessionId?: string;
  clientTraceId?: string;
}

interface Tracing {
  enterSpan<T>(name: string, fn: (span: unknown) => T): T;
}

function getTracing(c: Context): Tracing | undefined {
  try {
    const ctx = (c as unknown as { executionCtx: { tracing?: Tracing } }).executionCtx;
    return ctx.tracing;
  } catch {
    return undefined;
  }
}

export function getTraceContext(c: Context): TraceContext | undefined {
  return ((c.req.raw as unknown as { trace?: TraceContext }).trace);
}

export function setTraceContext(c: Context, ctx: TraceContext): void {
  (c.req.raw as unknown as { trace?: TraceContext }).trace = ctx;
  c.header('X-Trace-Id', ctx.traceId);
}

export function traceOp<T>(c: Context, name: string, fn: () => Promise<T>): Promise<T> {
  const tracing = getTracing(c);
  if (!tracing) return fn();
  return tracing.enterSpan(name, async () => fn());
}
