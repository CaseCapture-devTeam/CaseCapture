import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Link2, Star } from 'lucide-react';
import { Dialog } from '@/ui/overlays';
import { Button, EmptyState, cx } from '@/ui/primitives';
import type { DiagnosisPoint } from '../diagnosisPoints';
import { PHOTO_POINTS_MAX, POINT_PHOTOS_MAX } from '../pointPhotos';
import { setPointsOfPhoto } from './pointPhotoActions';
import { usePointsFromContext } from './useDiagnosisPoints';
import { useEditorWords } from './useEditorWords';

/**
 * "Link to a finding…" on a photo: the case's diagnosis points as a list to tick (several), then Save. One photo can be on up to 8 findings, and a finding holds up to
 * 40 photos; what cannot be ticked says why. The photo's own category and its step are not touched.
 */
export function PointLinkDialog({ photoId, points, open, onClose }: { photoId: string; points: readonly DiagnosisPoint[]; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { sayDerived } = useEditorWords();
  const on = useMemo(() => points.filter((p) => p.photos.some((x) => x.id === photoId)).map((p) => p.key), [points, photoId]);
  const [sel, setSel] = useState<string[]>([]);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSel(on);
  }
  const atMax = sel.length >= PHOTO_POINTS_MAX;
  const toggle = (key: string) => setSel((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : cur.length >= PHOTO_POINTS_MAX ? cur : [...cur, key]));
  const save = () => {
    setPointsOfPhoto(photoId, sel);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t('pointPhotos.linkTitle')}
      description={t('pointPhotos.linkHint', { max: PHOTO_POINTS_MAX })}
      size="sm"
      sheet
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={save} disabled={points.length === 0} data-link-save>
            {t('pointPhotos.linkSave')}
          </Button>
        </>
      }
    >
      <div data-point-link className="flex flex-col gap-2 pt-1">
        {points.length === 0 ? (
          <EmptyState icon={<Link2 className="size-6" />} title={t('pointPhotos.linkTitle')} body={t('pointPhotos.linkNone')} />
        ) : (
          <>
            {atMax && (
              <p role="status" className="rounded-xl bg-warn-soft px-3 py-2 text-[12.5px] font-semibold text-warn">
                {t('pointPhotos.linkMax', { max: PHOTO_POINTS_MAX })}
              </p>
            )}
            <ul className="flex flex-col gap-1.5">
              {points.map((p) => {
                const ticked = sel.includes(p.key);
                const wasOn = on.includes(p.key);
                const full = !wasOn && p.photos.length >= POINT_PHOTOS_MAX;
                const blocked = full || (!ticked && atMax);
                return (
                  <li key={p.key}>
                    <button
                      type="button"
                      data-link-point={p.key}
                      aria-pressed={ticked}
                      disabled={blocked}
                      onClick={() => toggle(p.key)}
                      className={cx(
                        'flex min-h-11 w-full items-center gap-2.5 rounded-xl border px-3 py-1.5 text-start outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:opacity-50',
                        ticked ? 'border-accent bg-accent-soft/50' : 'border-line bg-surface hover:bg-surface-2',
                      )}
                    >
                      <span aria-hidden className={cx('grid size-6 shrink-0 place-items-center rounded-md border-2', ticked ? 'border-accent bg-accent text-on-accent' : 'border-line-strong')}>
                        {ticked && <Check className="size-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-[14px] font-semibold text-ink"><bdi>{sayDerived(p.text)}</bdi></span>
                        {full && <span className="block text-[12px] text-ink-3">{t('pointPhotos.linkFull', { max: POINT_PHOTOS_MAX })}</span>}
                      </span>
                      {p.isKey && (
                        <span title={t('pointPhotos.linkKey')} className="shrink-0 text-accent-text">
                          <Star className="size-4" fill="currentColor" aria-hidden />
                          <span className="sr-only">{t('pointPhotos.linkKey')}</span>
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Dialog>
  );
}

/**
 * The photo's own "Link to a finding…" button, with what it is on already ("On: Caries · deep: 47, Bruxism"). It reads the points the Photos step worked out once
 * (`DiagnosisPointsContext`); nothing is shown without them (the connected flow is off).
 */
export function PhotoLinkButton({ photoId, className }: { photoId: string; className?: string }) {
  const { t } = useTranslation();
  const { sayDerived } = useEditorWords();
  const points = usePointsFromContext();
  const [open, setOpen] = useState(false);
  if (!points) return null;
  const mine = points.filter((p) => p.photos.some((x) => x.id === photoId));
  const names = mine.slice(0, 2).map((p) => sayDerived(p.text)).join(', ');
  return (
    <div data-photo-link className={cx('flex flex-col gap-1', className)}>
      <button
        type="button"
        data-photo-link-open
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-[10px] border border-line bg-surface px-2 text-[12.5px] font-semibold text-ink outline-none transition-colors duration-150 hover:border-line-strong hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50 pointer-coarse:h-11"
      >
        <Link2 className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{t('pointPhotos.linkButton')}</span>
      </button>
      {mine.length > 0 && (
        <p data-photo-linked className="line-clamp-2 break-words px-0.5 text-[12px] leading-snug text-ink-3">
          {t('pointPhotos.linkedTo', { points: names })}
          {mine.length > 2 && ` ${t('pointPhotos.linkedMore', { count: mine.length - 2 })}`}
        </p>
      )}
      <PointLinkDialog photoId={photoId} points={points} open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
