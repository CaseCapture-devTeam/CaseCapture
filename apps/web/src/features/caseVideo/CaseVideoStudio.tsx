import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Clapperboard, Loader2 } from 'lucide-react';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { Dialog } from '@/ui/overlays';
import { cx } from '@/ui/primitives';

/**
 * The doorways to the case video studio, kept small on purpose: the export page and the case menu both load this file, and the studio itself (the preview, the engine, the
 * music, the look cards) is a chunk of its own that is fetched only when the dentist opens it. While it loads, a plain window says so.
 */
const StudioDialog = lazy(() => import('./studio/StudioDialog'));

export interface StudioProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  c: CaseRecord;
  sp: Specialty;
  photos: readonly PhotoRecord[];
}

/** The studio, opened from the export page's "Video" tile or from the case menu. Closing it while a video is being made stops the video. */
export function CaseVideoStudio(props: StudioProps) {
  const { t } = useTranslation();
  if (!props.open) return null;
  return (
    <Suspense
      fallback={
        <Dialog open onOpenChange={props.onOpenChange} title={t('caseVideo.studio.title')} size="sm">
          <p className="flex items-center gap-2 py-6 text-[14px] text-ink-2" role="status" data-testid="studio-chunk-loading">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t('caseVideo.studio.preparing')}
          </p>
        </Dialog>
      }
    >
      <StudioDialog {...props} />
    </Suspense>
  );
}

/**
 * The "Video" tile of the export page's formats list. It is always there (a video does not need the files to be made first) and it is not a switch like PowerPoint, PDF and
 * Web page: it opens the studio.
 */
export function VideoTile({ onOpen, className }: { onOpen: () => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="video-tile"
      aria-haspopup="dialog"
      className={cx(
        'flex min-h-14 items-center gap-3 rounded-xl border border-line bg-surface p-3 text-start transition-[border-color,background-color] duration-150 hover:border-accent hover:bg-accent-soft focus-visible:ring-[3px] focus-visible:ring-accent/30',
        className,
      )}
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-text">
        <Clapperboard className="size-[18px]" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-ink">{t('caseVideo.studio.tileTitle')}</span>
        <span className="line-clamp-2 block text-[12px] leading-snug text-ink-3">{t('caseVideo.studio.tileHint')}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-ink-3 rtl:rotate-180" aria-hidden />
    </button>
  );
}
