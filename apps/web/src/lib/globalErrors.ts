import i18n from '@/i18n';
import { toast } from '@/ui/overlays';
import { isApiError } from '@/features/auth/api';
import { recordEvent } from '@/features/diagnostics/session';

const SAME_MESSAGE_MS = 5000;
let lastAt = 0;
let lastKey = '';

/** Decide whether a stray rejected promise deserves a message (network trouble and cancelled requests do not). */
export function shouldReport(reason: unknown): boolean {
  if (isApiError(reason)) return false;
  if (reason instanceof DOMException && reason.name === 'AbortError') return false;
  return true;
}

/** Show one friendly error toast for a failure nobody handled, and never the same one twice in a row within 5 seconds. */
export function reportUnhandled(reason: unknown, now = Date.now()): boolean {
  if (!shouldReport(reason)) return false;
  const key = reason instanceof Error ? reason.message : String(reason);
  if (key === lastKey && now - lastAt < SAME_MESSAGE_MS) return false;
  lastKey = key;
  lastAt = now;
  console.error('Unhandled promise rejection', reason);
  recordEvent({ name: 'app.unhandled', status: 'error', detail: reason instanceof Error ? reason.name : 'rejected' });
  toast(i18n.t('common.somethingFailed', 'Something went wrong. Please try again.'), { tone: 'error' });
  return true;
}

export function resetGlobalErrorsForTests() {
  lastAt = 0;
  lastKey = '';
}

/** Install once at start-up. */
export function startGlobalErrors(): () => void {
  const onRejection = (e: PromiseRejectionEvent) => {
    reportUnhandled(e.reason);
  };
  window.addEventListener('unhandledrejection', onRejection);
  return () => window.removeEventListener('unhandledrejection', onRejection);
}
