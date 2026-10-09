import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Clock, Image as ImageIcon } from 'lucide-react';
import type { CaseRecord } from '@/domain/types';
import { useSession } from '@/features/auth/session';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { photoCategoriesFor, type Specialty } from '@/features/specialties/catalog';
import { cx } from '@/ui/primitives';
import { useLightbox, type LightboxItem } from '@/ui/Lightbox';
import type { SharedPhoto } from '../store';

/* ------------------------------ grouping ------------------------------ */

export interface PhotoGroup {
  id: string;
  label: string;
  items: SharedPhoto[];
}

export interface PhotoLayout {
  /** The before / after pair (either may be missing), shown first. */
  pair: { before?: SharedPhoto; after?: SharedPhoto } | null;
  groups: PhotoGroup[];
}

/**
 * The case's pictures as the page shows them: the before / after pair first, then one section per photo category in the lead's own order. Pictures that
 * belong to a step of the journey are shown under that step instead (they are not repeated here).
 */
export function layoutPhotos(photos: readonly SharedPhoto[], body: Pick<CaseRecord, 'beforeIds' | 'afterIds'>, sp: Specialty): PhotoLayout {
  const loose = photos.filter((p) => !p.stageId);
  const byId = new Map(loose.map((p) => [p.id, p]));
  const before = body.beforeIds.map((id) => byId.get(id)).find(Boolean);
  const after = body.afterIds.map((id) => byId.get(id)).find(Boolean);
  const pair = before || after ? { ...(before ? { before } : {}), ...(after ? { after } : {}) } : null;
  const used = new Set([before?.id, after?.id].filter((x): x is string => !!x));
  const cats = photoCategoriesFor(sp);
  const groups: PhotoGroup[] = [];
  for (const cat of cats) {
    const items = loose.filter((p) => p.category === cat.id && !used.has(p.id));
    if (items.length) groups.push({ id: cat.id, label: cat.label, items });
  }
  const known = new Set(cats.map((x) => x.id));
  const rest = loose.filter((p) => !known.has(p.category) && !used.has(p.id));
  if (rest.length) groups.push({ id: 'other', label: '', items: rest });
  return { pair, groups };
}

/* ------------------------------ the lightbox ------------------------------ */

type Fetcher = (photo: SharedPhoto) => Promise<Blob>;

/**
 * Opens the app's lightbox on a list of shared pictures: the small preview shows at once, the full picture is fetched through the store (and kept on the
 * device) as soon as it is on screen, and the caption says what is happening (loading, could not load, offline). Moving to the next picture loads that one.
 */
export function useSharedLightbox(fetchFull: Fetcher, captionOf: (p: SharedPhoto) => string) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const capRef = useRef(captionOf);
  capRef.current = captionOf;
  const fetchRef = useRef(fetchFull);
  fetchRef.current = fetchFull;
  const session = useRef<{ list: SharedPhoto[]; urls: string[]; status: Map<string, 'loading' | 'done' | 'failed'>; stop: () => void } | null>(null);

  const end = useCallback(() => {
    const s = session.current;
    if (!s) return;
    s.stop();
    for (const u of s.urls) URL.revokeObjectURL(u);
    session.current = null;
  }, []);
  useEffect(() => end, [end]);

  return useCallback(
    (list: readonly SharedPhoto[], index: number, caption?: string) => {
      end();
      // A caption given by the caller (a finding's words) stands for every picture of this opening; otherwise each picture is captioned by `captionOf`.
      const capOf = (p: SharedPhoto): string => caption || capRef.current(p);
      const photos = [...list];
      const status = new Map<string, 'loading' | 'done' | 'failed'>();
      const urls: string[] = [];
      const patch = (i: number, item: Partial<LightboxItem>) => {
        const { items } = useLightbox.getState();
        if (items.length !== photos.length || !items[i]) return;
        useLightbox.setState({ items: items.map((x, k) => (k === i ? { ...x, ...item } : x)) });
      };
      const fail = (i: number, p: SharedPhoto, e?: unknown, url?: string) => {
        if (session.current?.status !== status) return;
        // An error shown for a picture that already failed (its preview too) is not handled twice.
        if (url && status.get(p.id) !== 'done') return;
        status.set(p.id, 'failed');
        if (url) {
          const at = urls.indexOf(url);
          if (at >= 0) urls.splice(at, 1);
          URL.revokeObjectURL(url);
        }
        const key = e instanceof PicturesUnreadableError ? 'team.view.fullStuck' : !useSession.getState().online ? 'team.view.fullOffline' : 'team.view.fullFailed';
        patch(i, { src: p.thumb, caption: `${capOf(p)} · ${tRef.current(key)}`, onError: undefined });
      };
      const load = (i: number) => {
        const p = photos[i];
        if (!p || status.get(p.id) === 'loading' || status.get(p.id) === 'done') return;
        status.set(p.id, 'loading');
        patch(i, { caption: `${capOf(p)} · ${tRef.current('team.view.loadingFull')}` });
        void fetchRef.current(p).then(
          (blob) => {
            if (session.current?.status !== status) return;
            const url = URL.createObjectURL(blob);
            urls.push(url);
            status.set(p.id, 'done');
            // A picture that was fetched but cannot be shown (it does not decode, or its bytes cannot be read) is the same as one that was not fetched: the
            // preview comes back with the failed caption, and moving away and back tries again. Never a broken-image icon.
            patch(i, { src: url, caption: capOf(p), onError: () => fail(i, p, undefined, url) });
          },
          (e) => fail(i, p, e),
        );
      };
      let lastIndex = -2;
      const unsub = useLightbox.subscribe((state) => {
        if (state.index < 0) {
          queueMicrotask(end);
          return;
        }
        if (state.index === lastIndex) return;
        lastIndex = state.index;
        // Coming back to a picture that failed tries it again.
        const p = photos[state.index];
        if (p && status.get(p.id) === 'failed') status.delete(p.id);
        load(state.index);
      });
      session.current = { list: photos, urls, status, stop: unsub };
      useLightbox.getState().open(
        photos.map((p) => ({ src: p.thumb, caption: capOf(p) })),
        index,
      );
    },
    [end],
  );
}

/* ------------------------------ tiles ------------------------------ */

/** One small picture: a button that opens it. The preview is the lead's own; a picture without one shows an icon until it is opened. */
export function PhotoTile({ photo, label, onOpen, note, className }: { photo: SharedPhoto; label: string; onOpen: () => void; note?: string; className?: string }) {
  return (
    <li className={cx('relative', className)}>
      <button
        type="button"
        onClick={onOpen}
        aria-label={label}
        data-photo={photo.id}
        className="group relative block aspect-[4/3] w-full overflow-hidden rounded-xl border border-line bg-surface-2 outline-none transition-[border-color,box-shadow] duration-150 hover:border-line-strong focus-visible:ring-[3px] focus-visible:ring-accent/40"
      >
        {photo.thumb ? (
          <img data-patient-photo src={photo.thumb} alt="" loading="lazy" draggable={false} className="size-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03] motion-reduce:transition-none" />
        ) : (
          <span className="grid size-full place-items-center text-ink-3">
            <ImageIcon className="size-6 opacity-60" aria-hidden />
          </span>
        )}
      </button>
      {note && (
        <span className="mt-1 flex items-center gap-1 text-[11.5px] font-medium leading-tight text-ink-3" data-waiting>
          <Clock className="size-3 shrink-0" aria-hidden />
          {note}
        </span>
      )}
    </li>
  );
}
