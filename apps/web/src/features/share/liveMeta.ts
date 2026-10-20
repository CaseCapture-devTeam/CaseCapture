import { useEffect, useRef } from 'react';
import { PAGE_REV_HEADER } from '@casecapture/shared';

/**
 * A PAGE THAT IS OPEN ON SOMEONE'S SCREEN KEEPS ITSELF UP TO DATE. The dentist's device replaces the page under the same link (patient page, shared case), but a page that was opened a minute ago
 * never asked again. Now the open page asks the server one tiny question, "which version is the page now?" (`.../meta`: a number, no page, no key, nothing about the case), every 30 seconds while it
 * is on screen, when the person comes back to it, when the connection returns and when a "News about your treatment" push arrives. When the number is higher than the one it holds, the viewer downloads
 * the page again and swaps it in place (the key stays in the address after the `#`; the page is never reloaded).
 */

export const META_EVERY_MS = 30_000;
/** Looks that come closer together than this are one (focus, visibility and online often arrive together). */
export const META_MIN_GAP_MS = 2_000;

export type MetaAnswer = { kind: 'rev'; rev: number } | { kind: 'gone' } | { kind: 'unknown' };

/** Ask for the version of a page. A dead page answers `gone`; anything else that goes wrong (offline, busy, a server that has no such route) is `unknown` and changes nothing. Never throws. */
export async function fetchPageMeta(url: string): Promise<MetaAnswer> {
  try {
    const res = await fetch(url, { method: 'GET', cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/json' } });
    if (res.status === 404) return { kind: 'gone' };
    if (!res.ok) return { kind: 'unknown' };
    const body = (await res.json()) as { rev?: unknown };
    return typeof body.rev === 'number' && Number.isFinite(body.rev) ? { kind: 'rev', rev: body.rev } : { kind: 'unknown' };
  } catch {
    return { kind: 'unknown' };
  }
}

/** The version a full download carries in its headers, or null (an older server). */
export function revFromHeaders(headers: { get?: (name: string) => string | null } | undefined | null): number | null {
  const raw = headers?.get?.(PAGE_REV_HEADER) ?? null;
  if (raw === null || !/^\d{1,15}$/.test(raw)) return null;
  return Number(raw);
}

/** A `postMessage` from the service worker that says "this patient's page has news" (`public/push-sw.js`); the page id it names, or null for anything else. */
export function patientNewsFromMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { type?: unknown; page?: unknown };
  return d.type === 'cc-patient-news' && typeof d.page === 'string' ? d.page : null;
}

export interface LivePageOptions {
  /** The meta address of the page on screen; null while there is nothing to keep up to date (loading, an error screen, a page that cannot be opened again). */
  metaUrl: string | null;
  /** The version the page on screen was downloaded with (null = the server did not say: the first answer becomes the starting point). */
  rev: number | null;
  /** A patient's page id: a push for this page asks at once. */
  pageId?: string;
  /** Called when the server holds a newer page. The caller downloads it, swaps it in and tells this hook the new version through `rev`. (A page that has gone is left readable as it is: nothing is called.) */
  onChange: () => void;
}

/** Keeps the page on screen fresh (see the top of this file). Draws nothing. */
export function useLivePage({ metaUrl, rev, pageId, onChange }: LivePageOptions): void {
  const known = useRef<number | null>(rev);
  const change = useRef(onChange);
  change.current = onChange;
  // (a new version from the caller, e.g. after a swap, is the new starting point)
  useEffect(() => {
    known.current = rev;
  }, [rev, metaUrl]);

  useEffect(() => {
    if (!metaUrl) return undefined;
    let alive = true;
    let busy = false;
    let lastAt = 0;
    const check = async (force: boolean) => {
      if (busy) return;
      const now = Date.now();
      if (!force && now - lastAt < META_MIN_GAP_MS) return;
      lastAt = now;
      busy = true;
      try {
        const answer = await fetchPageMeta(metaUrl);
        if (!alive) return;
        if (answer.kind === 'rev') {
          if (known.current === null) known.current = answer.rev;
          else if (answer.rev > known.current) change.current();
        }
      } finally {
        busy = false;
      }
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void check(false);
    }, META_EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check(false);
    };
    const onFocus = () => void check(false);
    const onOnline = () => void check(false);
    const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
    const onWorker = (e: MessageEvent) => {
      const page = patientNewsFromMessage(e.data);
      if (page && pageId && page === pageId) void check(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    sw?.addEventListener?.('message', onWorker);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      sw?.removeEventListener?.('message', onWorker);
    };
  }, [metaUrl, pageId]);
}
