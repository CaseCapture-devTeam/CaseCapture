import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImageOff } from 'lucide-react';
import { decode, dims } from './process';
import { looksFlat, pixelsAreTruthful } from './flat';
import { blobLooksWhole } from './thumbCheck';
import { thumbBlob, thumbSignature, type ThumbSource } from './thumbUrl';

/**
 * Photos saved EMPTY before the check at intake existed (see flat.ts): the device that added them saved a blank white picture, and it travelled to every other device.
 * Nothing can bring the picture back here (the dentist's original file was never kept), so the photo says so plainly and the dentist adds it again. The photo itself is
 * not changed, hidden or deleted.
 *
 * Judged from the small picture the screens draw (`thumbBlob`), once per picture per session, one picture at a time, and only when that file is small for its size: an
 * empty JPEG is a few kilobytes, a real photo many times more. A picture is called empty only when it is BOTH that small and one flat colour, so a device whose drawing is
 * itself failing for a moment can never mark a real photo.
 */

/** Only a thumbnail at most this big is looked at (an empty 480 x 640 JPEG is about 2.5 KB in Chrome; a real one is many times more). */
export const EMPTY_MAX_BYTES = 8 * 1024;
/** ...and only when it holds less than this per pixel (an empty one about 0.008-0.011 measured in Chrome; even a smooth, blurred real picture about 0.04). */
export const EMPTY_MAX_BYTES_PER_PIXEL = 0.02;

const verdicts = new Map<string, boolean>();
const MAX_VERDICTS = 3000;
let chain: Promise<unknown> = Promise.resolve();

/** Is this picture file an empty one? False whenever it cannot be told. Never throws. */
export async function pictureLooksEmpty(b: Blob | null | undefined): Promise<boolean> {
  try {
    if (!b || typeof b.size !== 'number' || b.size === 0 || b.size > EMPTY_MAX_BYTES) return false;
    if (!pixelsAreTruthful()) return false;
    // (a file cut short is another problem, shown by ThumbImg)
    if (!(await blobLooksWhole(b))) return false;
    const src = await decode(b);
    try {
      const { w, h } = dims(src);
      if (w * h === 0 || b.size / (w * h) > EMPTY_MAX_BYTES_PER_PIXEL) return false;
      return looksFlat(src as CanvasImageSource);
    } finally {
      if ('close' in src) src.close();
    }
  } catch {
    return false;
  }
}

/** The verdict for one photo, remembered by what its picture is. */
function judge(p: ThumbSource): Promise<boolean> {
  const key = `${p.id ?? ''}|${thumbSignature(p)}`;
  const known = verdicts.get(key);
  if (known !== undefined) return Promise.resolve(known);
  const run = async () => {
    const v = await pictureLooksEmpty(thumbBlob(p));
    if (verdicts.size > MAX_VERDICTS) verdicts.clear();
    verdicts.set(key, v);
    return v;
  };
  const next = chain.then(run, run);
  chain = next.catch(() => false);
  return next;
}

/** True once this photo is known to be an empty picture. */
export function useEmptyPhoto(p: ThumbSource | null | undefined): boolean {
  const [empty, setEmpty] = useState(false);
  const sig = p?.thumb ? `${p.id ?? ''}|${thumbSignature(p)}` : '';
  useEffect(() => {
    setEmpty(false);
    if (!p?.thumb) return;
    let live = true;
    void judge(p).then((v) => {
      if (live) setEmpty(v);
    });
    return () => {
      live = false;
    };
    // `p` is a new object at every read of the database; `sig` says whether it is another picture
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return empty;
}

/** Over a photo's thumbnail (it fills the thumbnail's box): an empty photo shows an icon and "Empty photo" instead of a white square. Nothing for a real photo. */
export function EmptyPhotoOverlay({ p }: { p: ThumbSource }) {
  const { t } = useTranslation();
  const empty = useEmptyPhoto(p);
  if (!empty) return null;
  return (
    <span data-empty-photo className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 bg-warn-soft px-1 text-center text-warn">
      <ImageOff className="size-6" aria-hidden />
      <span className="text-[12px] font-semibold leading-tight">{t('photoHealth.empty.short')}</span>
    </span>
  );
}

/** In a photo's panel: what is wrong with an empty photo and what to do. Nothing for a real photo. */
export function EmptyPhotoNotice({ p, className }: { p: ThumbSource; className?: string }) {
  const { t } = useTranslation();
  const empty = useEmptyPhoto(p);
  if (!empty) return null;
  return (
    <div role="status" data-empty-photo-notice className={`flex gap-3 rounded-[var(--radius)] border border-warn bg-warn-soft p-3 text-start ${className ?? ''}`}>
      <ImageOff className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
      <div className="min-w-0">
        <p className="font-semibold text-ink">{t('photoHealth.empty.title')}</p>
        <p className="mt-0.5 text-[14px] text-ink-2">{t('photoHealth.empty.body')}</p>
      </div>
    </div>
  );
}

/** For tests. */
export function resetEmptyVerdicts(): void {
  verdicts.clear();
  chain = Promise.resolve();
}
