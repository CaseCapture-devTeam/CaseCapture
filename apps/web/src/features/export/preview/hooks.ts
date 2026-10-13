import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { buildLivePreviewContext, type Branding } from '../context';
import type { ClosingQr } from '../closingQr';
import type { CreditMember } from '@/features/team/credit';
import { caseToolIds, ensureTools, toolsLoaded } from '@/features/specialties/widgets/registry';
import { buildPreviewDeck, hashString } from './buildPreview';
import type { PreviewDeck } from './types';
import { thumbBlob } from '@/features/photos/thumbUrl';

/* ---------- object URLs with an owner ---------- */

/**
 * One object URL per blob, created here and revoked here: when a blob is replaced, when its item goes away and
 * when the component unmounts. Returns null until the first set of URLs exists, then a map id → URL.
 */
export function useBlobUrls(items: { id: string; blob: Blob | null | undefined }[]): ReadonlyMap<string, string> | null {
  const owned = useRef(new Map<string, { blob: Blob; url: string }>());
  const [urls, setUrls] = useState<ReadonlyMap<string, string> | null>(null);

  useEffect(() => {
    const prev = owned.current;
    const next = new Map<string, { blob: Blob; url: string }>();
    for (const it of items) {
      if (!(it.blob instanceof Blob)) continue;
      const have = prev.get(it.id);
      if (have && have.blob === it.blob) next.set(it.id, have);
      else {
        if (have) URL.revokeObjectURL(have.url);
        next.set(it.id, { blob: it.blob, url: URL.createObjectURL(it.blob) });
      }
    }
    for (const [id, v] of prev) if (!next.has(id)) URL.revokeObjectURL(v.url);
    owned.current = next;
    const fresh = new Map([...next].map(([id, v]) => [id, v.url]));
    // Same pictures as before: keep the old map so nothing downstream rebuilds for nothing.
    setUrls((cur) => (cur && cur.size === fresh.size && [...fresh].every(([id, u]) => cur.get(id) === u) ? cur : fresh));
  }, [items]);

  useEffect(
    () => () => {
      for (const v of owned.current.values()) URL.revokeObjectURL(v.url);
      owned.current = new Map();
    },
    [],
  );

  return urls;
}

/* ---------- scheduling ---------- */

export type IdleHandle = { kind: 'idle'; id: number } | { kind: 'timeout'; id: ReturnType<typeof setTimeout> };

/** Run `fn` when the browser is idle (or soon after paint where idle callbacks do not exist). */
export function whenIdle(fn: () => void): IdleHandle {
  if (typeof requestIdleCallback === 'function') return { kind: 'idle', id: requestIdleCallback(fn, { timeout: 1200 }) };
  return { kind: 'timeout', id: setTimeout(fn, 0) };
}
export function cancelIdle(h: IdleHandle | null) {
  if (!h) return;
  if (h.kind === 'idle') {
    if (typeof cancelIdleCallback === 'function') cancelIdleCallback(h.id);
  }
  else clearTimeout(h.id);
}

/**
 * Everything about the case that can change a slide. Bookkeeping (save time, status, charge memory) and the settings that only
 * matter to the PowerPoint transitions or the web page (formats, motion, fonts...) are left out.
 */
export function previewCaseKey(c: CaseRecord): string {
  const { theme, design, lang, style } = c.output;
  const bookkeeping = { updatedAt: 0, createdAt: 0, deletedAt: null, exportedAt: null, sharedAt: null, driveFolderId: null, driveSyncedAt: null, countedAt: null, charge: null, status: 'draft' as const, tags: [] as string[] };
  return hashString(JSON.stringify({ ...c, ...bookkeeping, output: { theme, design, lang, style } }));
}

/* ---------- the preview deck ---------- */

export interface UsePreviewDeckInput {
  c: CaseRecord;
  sp: Specialty;
  photos: PhotoRecord[];
  /** Exactly what the real export would put on the slides (undefined when the plan has no branding). */
  brand?: Partial<Branding>;
  watermark?: string | null;
  /** The owner's switch for the treatment journey (default on). */
  journey?: boolean;
  /** The people of a shared case, for the "Treatment team" slide (null / missing = none). */
  team?: readonly CreditMember[] | null;
  /** The QR code of the sign-up link, when the file will carry one: it is the last slide of the deck. */
  closingQr?: ClosingQr | null;
  /** Build only while the preview can be seen. When it turns false, a pending build is dropped. */
  enabled?: boolean;
  debounceMs?: number;
}

export interface UsePreviewDeck {
  deck: PreviewDeck | null;
  /** loading: nothing to show yet · ready: a deck exists (maybe refreshing) · error: the last build threw */
  status: 'loading' | 'ready' | 'error';
  /** A newer build is waiting or running; the deck shown is the previous one. */
  refreshing: boolean;
  error: Error | null;
  retry: () => void;
}

const asError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));

/**
 * Builds the slides through the real deck builders into a recorder, off the typing path: debounced, run when the
 * browser is idle, stale runs cancelled, and only while `enabled`. Rebuilds whenever anything that changes the
 * output changes (case content, theme/design, language, slide order/hidden/titles, photos, branding, watermark).
 */
export function usePreviewDeck({ c, sp, photos, brand, watermark = null, journey = true, team = null, closingQr = null, enabled = true, debounceMs = 400 }: UsePreviewDeckInput): UsePreviewDeck {
  const items = useMemo(() => photos.map((p) => ({ id: p.id, blob: thumbBlob(p) })), [photos]);
  const thumbs = useBlobUrls(items);

  // Everything about the case that can change a slide. Bookkeeping (save time, status, charge memory) and the settings
  // that only matter to the PowerPoint transitions or the web page (formats, motion, fonts…) are left out.
  const caseKey = useMemo(() => previewCaseKey(c), [c]);
  const spKey = useMemo(() => hashString(JSON.stringify(sp)), [sp]);
  const logoKey = useMemo(() => hashString(brand?.logoDataUrl ?? ''), [brand?.logoDataUrl]);
  const photoKey = useMemo(
    () => photos.map((p) => `${p.id}:${p.order}:${p.category}:${p.cover ? 1 : 0}:${p.w}x${p.h}:${thumbs?.get(p.id) ?? ''}`).join('|'),
    [photos, thumbs],
  );
  const teamKey = useMemo(() => JSON.stringify(team ?? null), [team]);
  const paletteKey = brand?.palette ? `${brand.palette.primary}${brand.palette.accent}` : '';
  const key = `${caseKey}.${spKey}.${photoKey}.${brand?.clinic ?? ''}.${brand?.doctor ?? ''}.${logoKey}.${paletteKey}.${watermark ?? ''}.${journey ? 1 : 0}.${teamKey}.${closingQr ? `${closingQr.url}|${closingQr.caption}` : ''}`;

  const [state, setState] = useState<{ deck: PreviewDeck | null; error: Error | null; building: boolean }>({ deck: null, error: null, building: false });
  const [nonce, setNonce] = useState(0);
  const haveDeck = useRef(false);

  useEffect(() => {
    if (!enabled || !thumbs) {
      setState((s) => (s.building ? { ...s, building: false } : s));
      return;
    }
    let live = true;
    let handle: IdleHandle | null = null;
    setState((s) => (s.building ? s : { ...s, building: true }));
    const run = () => {
      if (!live) return;
      // the clinical tools of this case are normally loaded when the case opens; when not (a changed specialty), wait for them
      const needed = caseToolIds(c, sp.widgets);
      if (!toolsLoaded(needed)) {
        ensureTools(needed).then(
          () => live && run(),
          (e: unknown) => live && setState((s) => ({ deck: s.deck, error: asError(e), building: false })),
        );
        return;
      }
      try {
        const deck = buildPreviewDeck(buildLivePreviewContext(c, sp, photos, { thumbs, brand, watermark, journey, team, closingQr }));
        if (!live) return;
        haveDeck.current = true;
        setState({ deck, error: null, building: false });
      } catch (e) {
        if (live) setState((s) => ({ deck: s.deck, error: asError(e), building: false }));
      }
    };
    // The first build starts at once (after paint); later ones wait for typing to settle.
    const timer = setTimeout(() => {
      if (live) handle = whenIdle(run);
    }, haveDeck.current ? debounceMs : 0);
    return () => {
      live = false;
      clearTimeout(timer);
      cancelIdle(handle);
    };
    // `key` stands for every input read inside; listing them one by one would rebuild on identity changes alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, thumbs, nonce, debounceMs]);

  const retry = useCallback(() => {
    setState((s) => ({ ...s, error: null }));
    setNonce((n) => n + 1);
  }, []);

  const status = state.error ? 'error' : state.deck ? 'ready' : 'loading';
  return { deck: state.deck, status, refreshing: state.building && !!state.deck, error: state.error, retry };
}

/* ---------- visibility ---------- */

/**
 * Is the element on (or near) the screen? True without IntersectionObserver (tests, old browsers). With `once`, stays
 * true after the first sighting, so a thumbnail that has been drawn is never thrown away.
 */
export function useInView(ref: RefObject<Element | null>, opts: { once?: boolean; rootMargin?: string } = {}): boolean {
  const { once = false, rootMargin = '200px' } = opts;
  const supported = typeof IntersectionObserver !== 'undefined';
  const [seen, setSeen] = useState(!supported);
  useEffect(() => {
    const el = ref.current;
    if (!supported || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        const hit = entries.some((e) => e.isIntersecting);
        setSeen((prev) => (once ? prev || hit : hit));
      },
      { rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, once, rootMargin, supported]);
  return seen;
}
