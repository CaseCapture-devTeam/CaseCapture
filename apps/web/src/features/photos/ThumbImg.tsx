import { useEffect, useState, type ReactNode } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { blobLooksWhole } from './thumbCheck';
import { thumbBlob, thumbSignature, thumbUrl, type ThumbSource } from './thumbUrl';
import { repairThumbCopy } from './tinyRepair';

/** Pictures already looked at (by photo and what the picture is): looked at once per picture, not at every draw. */
const looked = new Set<string>();
const MAX_LOOKED = 3000;

/**
 * A photo's small picture, safe against a picture that is cut short or cannot be drawn: instead of a white box or a thin strip it shows a neutral photo icon
 * and makes the small copy again from the full picture in the background; when that is done the picture appears by itself.
 * The address is the stable one of `thumbUrl` (the same picture keeps its address when its case is written again, so it never blinks).
 */
export function ThumbImg({
  source,
  className,
  imgClassName,
  iconClassName = 'size-7 opacity-50',
  fallback,
}: {
  source: ThumbSource | null | undefined;
  /** The box the icon sits in when there is no picture (the picture itself is `imgClassName`). */
  className?: string;
  imgClassName?: string;
  iconClassName?: string;
  /** What to show instead of the neutral icon. */
  fallback?: ReactNode;
}) {
  const url = source?.thumb ? thumbUrl(source) : undefined;
  const id = source?.id;
  const sig = source?.thumb ? `${id ?? ''}|${thumbSignature(source)}` : '';
  const [bad, setBad] = useState<string | null>(null);

  // a picture that is cut short is found from its first and last bytes (once per picture), before the browser draws a white box
  useEffect(() => {
    if (!source?.thumb || !id || looked.has(sig)) return;
    let live = true;
    void blobLooksWhole(thumbBlob(source)).then((whole) => {
      if (!live) return;
      if (looked.size > MAX_LOOKED) looked.clear();
      if (whole) {
        looked.add(sig);
        return;
      }
      setBad(sig);
      void repairThumbCopy(id);
    });
    return () => {
      live = false;
    };
    // `source` changes object on every read of the database; `sig` says whether it is another picture
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  if (!url || bad === sig) {
    return <div className={cx('grid size-full place-items-center text-ink-3', className)}>{fallback ?? <ImageIcon className={iconClassName} aria-hidden />}</div>;
  }
  return (
    <img
      data-patient-photo
      src={url}
      alt=""
      loading="lazy"
      className={imgClassName}
      onLoad={(e) => {
        const el = e.currentTarget;
        if (el.naturalWidth <= 1 || el.naturalHeight <= 1) {
          setBad(sig);
          if (id) void repairThumbCopy(id);
        }
      }}
      onError={() => {
        setBad(sig);
        if (id) void repairThumbCopy(id);
      }}
    />
  );
}
