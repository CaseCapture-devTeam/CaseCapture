import { useEffect, useMemo, useRef, useState } from 'react';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { buildLivePreviewContext, type Branding } from '../context';
import { buildStorySlides } from '../stories/storySlides';
import { buildCoverSlide, hashSlide, hashString } from './buildPreview';
import { cancelIdle, previewCaseKey, useBlobUrls, whenIdle, type IdleHandle } from './hooks';
import type { PreviewSlide } from './types';
import { thumbBlob } from '@/features/photos/thumbUrl';

export interface StyleCover {
  slide: PreviewSlide;
  /** A vertical 9:16 picture (the story cover) rather than a 16:9 slide. */
  portrait: boolean;
}

/** Id of the card that stands for "no style" (the case's own theme and layout). */
export const CUSTOM_STYLE = 'custom';

export interface UseStyleCoversInput {
  c: CaseRecord;
  sp: Specialty;
  photos: PhotoRecord[];
  brand?: Partial<Branding>;
  /** Style ids to draw, plus CUSTOM_STYLE for the case's own look. */
  ids: readonly string[];
  /** Draw only while the picker can be seen. */
  enabled?: boolean;
  debounceMs?: number;
  /** The owner's switch for the treatment journey (default on). */
  journey?: boolean;
}

/**
 * Draws the cover of the case once per export style with the real deck builders (and the story builder for social stories), so
 * every card of the style picker shows the dentist's own case in that style. Debounced, run when the browser is idle and only
 * while `enabled`. It draws nothing but the cover, so it stays cheap.
 */
export function useStyleCovers({ c, sp, photos, brand, ids, enabled = true, debounceMs = 600, journey = true }: UseStyleCoversInput): { covers: ReadonlyMap<string, StyleCover>; loading: boolean } {
  const items = useMemo(() => photos.map((p) => ({ id: p.id, blob: thumbBlob(p) })), [photos]);
  const thumbs = useBlobUrls(items);
  // The style itself is not part of the key: every card draws its own.
  const caseKey = useMemo(() => previewCaseKey({ ...c, output: { ...c.output, style: undefined } }), [c]);
  const spKey = useMemo(() => hashString(JSON.stringify(sp)), [sp]);
  const logoKey = useMemo(() => hashString(brand?.logoDataUrl ?? ''), [brand?.logoDataUrl]);
  const photoKey = useMemo(() => photos.map((p) => `${p.id}:${p.order}:${p.category}:${p.cover ? 1 : 0}:${thumbs?.get(p.id) ?? ''}`).join('|'), [photos, thumbs]);
  const paletteKey = brand?.palette ? `${brand.palette.primary}${brand.palette.accent}` : '';
  const key = `${caseKey}.${spKey}.${photoKey}.${brand?.clinic ?? ''}.${brand?.doctor ?? ''}.${logoKey}.${paletteKey}.${ids.join(',')}.${journey ? 1 : 0}`;
  const [state, setState] = useState<{ covers: ReadonlyMap<string, StyleCover>; done: boolean }>({ covers: new Map(), done: false });
  const had = useRef(false);

  useEffect(() => {
    if (!enabled || !thumbs) return;
    let live = true;
    let handle: IdleHandle | null = null;
    const run = () => {
      if (!live) return;
      const out = new Map<string, StyleCover>();
      for (const id of ids) {
        try {
          const output = { ...c.output };
          if (id === CUSTOM_STYLE) delete output.style;
          else output.style = id;
          const ctx = buildLivePreviewContext({ ...c, output }, sp, photos, { thumbs, brand, watermark: null, journey });
          if (id === 'social') {
            const first = buildStorySlides(ctx)[0];
            if (first) out.set(id, { slide: { background: first.background, ops: first.ops, hash: hashSlide(first.background, first.ops) }, portrait: true });
          } else {
            const slide = buildCoverSlide(ctx);
            if (slide) out.set(id, { slide, portrait: false });
          }
        } catch {
          /* a sample that cannot be drawn is left out: its card shows its name alone */
        }
      }
      if (!live) return;
      had.current = true;
      setState({ covers: out, done: true });
    };
    const timer = setTimeout(
      () => {
        if (live) handle = whenIdle(run);
      },
      had.current ? debounceMs : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
      cancelIdle(handle);
    };
    // `key` stands for every input read inside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, thumbs]);

  return { covers: state.covers, loading: !state.done };
}
