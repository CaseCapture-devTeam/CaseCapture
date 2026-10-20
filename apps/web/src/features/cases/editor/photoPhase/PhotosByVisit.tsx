import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays, Eye } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { checklistOf } from '@/features/photos/phase/checklist';
import { albumBoxes, type AlbumBox } from '@/features/photos/phase/phases';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { PHONE_QUERY, useMediaQuery } from '@/lib/hooks';
import { Menu } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import { PhotoActionsSheet } from '../PhotoActionsSheet';
import { forPhoto, placeMenuItems, usePlaceData } from './MoveToVisit';
import { PhaseChip } from './PhaseChip';
import { usePhaseWords } from './words';

interface Handlers {
  canPair: boolean;
  onOpen: (p: PhotoRecord) => void;
  onEdit: (p: PhotoRecord) => void;
  onEditPicture: (p: PhotoRecord) => void;
  onBeforeAfter: (p: PhotoRecord) => void;
}

/**
 * The Photos step's third view, "By visit": the album arranges itself in the order of the treatment, one box per visit: the start records, each visit (named, dated, with its count), the final
 * records, and last the photos not placed yet. Every photo carries a small chip (Start / During / Final). A tap on a photo moves it: on a phone the app's own photo panel opens with the list
 * "Move to another visit" at the top, on a computer the same list opens as a small menu under the photo. Nothing is dragged here (a photo's place is decided by that list).
 */
export function PhotosByVisit({ photos, cats, ...handlers }: { photos: readonly PhotoRecord[]; cats: readonly PhotoCategory[] } & Handlers) {
  const c = useEditor((s) => s.c)!;
  const data = usePlaceData();
  const phone = useMediaQuery(PHONE_QUERY);
  const [openId, setOpenId] = useState<string | null>(null);
  const boxes = useMemo(() => albumBoxes(c, photos, data.days.names), [c, photos, data.days.names]);
  const list = useMemo(() => checklistOf(getSpecialty(c.specialty).shots, cats, photos, data.visits), [c, cats, photos, data.visits]);
  const missing = (b: AlbumBox): number => (list.mode !== 'phased' ? 0 : b.kind === 's' ? list.start.missing.length : b.kind === 'f' ? list.final.missing.length : 0);
  const sheetPhoto = openId ? photos.find((p) => p.id === openId) : undefined;

  return (
    <div data-visit-view className="flex flex-col gap-4">
      {boxes.map((b) => (
        <VisitBox key={b.key} box={b} missing={missing(b)} phone={phone} data={data} onSelect={(p) => setOpenId(p.id)} onOpen={handlers.onOpen} />
      ))}
      {phone && (
        <PhotoActionsSheet photo={sheetPhoto} c={c} cats={[...cats]} canPair={handlers.canPair} onClose={() => setOpenId(null)} onOpen={handlers.onOpen} onEdit={handlers.onEdit} onEditPicture={handlers.onEditPicture} onBeforeAfter={handlers.onBeforeAfter} />
      )}
    </div>
  );
}

function VisitBox({ box, missing, phone, data, onSelect, onOpen }: { box: AlbumBox; missing: number; phone: boolean; data: ReturnType<typeof usePlaceData>; onSelect: (p: PhotoRecord) => void; onOpen: (p: PhotoRecord) => void }) {
  const { t } = useTranslation();
  const words = usePhaseWords();
  const count = box.photos.length;
  return (
    <section data-visit-box={box.key} aria-label={words.boxTitle(box)} className="rounded-[var(--radius)] border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-[15px] font-bold text-ink">{words.boxTitle(box)}</h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] text-ink-3">
            {box.date !== null && <CalendarDays className="size-3.5 shrink-0" aria-hidden />}
            <span>{box.date !== null ? t('photoPhase.boxLine', { date: words.day(box.date), count }) : t('photoPhase.boxCount', { count })}</span>
            {missing > 0 && (
              <span data-visit-missing className="font-semibold text-warn">
                · {t('photoPhase.shotsMissing', { count: missing })}
              </span>
            )}
          </p>
          {box.kind === 'u' && <p className="mt-1 text-[12.5px] text-ink-3">{t('photoPhase.notPlacedHint')}</p>}
        </div>
        {box.kind !== 'u' && <PhaseChip phase={box.kind} />}
      </div>
      <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
        {box.photos.map((p) => (
          <li key={p.id}>
            <VisitTile photo={p} phone={phone} data={data} onSelect={onSelect} onOpen={onOpen} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function VisitTile({ photo, phone, data, onSelect, onOpen }: { photo: PhotoRecord; phone: boolean; data: ReturnType<typeof usePlaceData>; onSelect: (p: PhotoRecord) => void; onOpen: (p: PhotoRecord) => void }) {
  const { t } = useTranslation();
  const words = usePhaseWords();
  const label = t('photoPhase.tileLabel', { name: photo.name, phase: photo.phase ? words.phaseWord(photo.phase) : t('photoPhase.notPlaced') });
  const tile = (
    <button
      type="button"
      data-visit-photo={photo.id}
      aria-haspopup={phone ? 'dialog' : 'menu'}
      aria-label={label}
      title={photo.name}
      onClick={phone ? () => onSelect(photo) : undefined}
      className={cx('relative block aspect-[4/3] w-full overflow-hidden rounded-lg border border-line bg-surface-2 outline-none', 'focus-visible:ring-[3px] focus-visible:ring-accent/50 data-[state=open]:ring-2 data-[state=open]:ring-accent')}
    >
      <img data-patient-photo src={thumbUrl(photo)} alt="" draggable={false} loading="lazy" className={cx('size-full', photo.composite ? 'object-contain' : 'object-cover')} />
      {photo.phase && <PhaseChip phase={photo.phase} tile className="absolute bottom-1.5 start-1.5" />}
    </button>
  );
  if (phone) return tile;
  const m = placeMenuItems(forPhoto(data, photo), t, [{ label: t('photoPhase.viewPhoto'), icon: <Eye />, onSelect: () => onOpen(photo), separatorBefore: true }]);
  return <Menu trigger={tile} items={m.items} header={m.header} align="start" />;
}
