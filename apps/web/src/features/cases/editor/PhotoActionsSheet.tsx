import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditor } from '@/app/stores';
import { Columns2, History, Pencil, Sparkles, Trash2 } from 'lucide-react';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { objectUrl } from '@/lib/hooks';
import { Dialog } from '@/ui/overlays';
import { Button, cx, inputCls } from '@/ui/primitives';
import { usePhotoActions } from './usePhotoActions';
import { StepLinkMenu } from './StepLinkMenu';
import { PhotoLinkButton } from './PointLinkDialog';
import { MoveToVisit } from './photoPhase/MoveToVisit';
import { EmptyPhotoNotice } from '@/features/photos/emptyPhoto';

/**
 * What to do with one photo, as a panel that slides up from the bottom of a phone (the app's own `Dialog`, which is a bottom sheet
 * on phones: it has a close button, closes with Escape and the back gesture, traps focus and gives it back to the tile).
 * `photo` is the live record from the case, or undefined when nothing is open or the photo is gone (deleted, or moved to another
 * category): the panel then closes. The buttons are the ones the wide tile has, through the same `usePhotoActions`.
 */
export function PhotoActionsSheet({
  photo,
  c,
  cats,
  canPair,
  onClose,
  onOpen,
  onEdit,
  onEditPicture,
  onBeforeAfter,
}: {
  photo: PhotoRecord | undefined;
  c: CaseRecord;
  cats: PhotoCategory[];
  /** There are at least two real photos, so a before/after picture can be made. */
  canPair: boolean;
  onClose: () => void;
  /** Open the photo in the full-screen viewer. */
  onOpen: (p: PhotoRecord) => void;
  onEdit: (p: PhotoRecord) => void;
  /** For a before/after picture: edit it as a plain picture instead of in the maker. */
  onEditPicture: (p: PhotoRecord) => void;
  onBeforeAfter: (p: PhotoRecord) => void;
}) {
  const { t } = useTranslation();
  // While the panel slides away its content must not vanish first: it keeps showing the last photo, out of reach.
  const last = useRef<PhotoRecord | undefined>(photo);
  if (photo) last.current = photo;
  const shown = photo ?? last.current;
  return (
    <Dialog
      open={!!photo}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={shown?.name ?? ''}
      description={t('photoTile.sheetDescription')}
      size="sm"
    >
      {shown && (
        <SheetBody p={shown} c={c} cats={cats} canPair={canPair} live={!!photo} onClose={onClose} onOpen={onOpen} onEdit={onEdit} onEditPicture={onEditPicture} onBeforeAfter={onBeforeAfter} />
      )}
    </Dialog>
  );
}

function SheetBody({
  p,
  c,
  cats,
  canPair,
  live,
  onClose,
  onOpen,
  onEdit,
  onEditPicture,
  onBeforeAfter,
}: {
  p: PhotoRecord;
  c: CaseRecord;
  cats: PhotoCategory[];
  canPair: boolean;
  live: boolean;
  onClose: () => void;
  onOpen: (p: PhotoRecord) => void;
  onEdit: (p: PhotoRecord) => void;
  onEditPicture: (p: PhotoRecord) => void;
  onBeforeAfter: (p: PhotoRecord) => void;
}) {
  const { t } = useTranslation();
  const a = usePhotoActions(p, c, cats);
  // (the places come from the open case: a panel drawn on its own, with no case open, has none to offer)
  const inEditor = useEditor((s) => s.c?.id === c.id);
  /** Close the panel, then do the thing one tick later, so the next dialog or viewer never opens while this one is still closing. */
  const then = (run: () => void) => {
    onClose();
    window.setTimeout(run, 0);
  };
  const toggle = (on: boolean, label: string, icon: ReactNode, onClick: () => void) => (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx(
        'inline-flex h-11 items-center justify-center gap-2 rounded-[10px] border text-[14px] font-semibold transition-colors duration-150 active:translate-y-px',
        on ? 'border-transparent bg-accent text-on-accent' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2',
      )}
    >
      <span className={cx('grid place-items-center [&>svg]:size-[18px]', on && '[&>svg]:fill-current')}>{icon}</span>
      {label}
    </button>
  );
  const editLabel = t(p.composite ? 'photoEditor.editPair' : 'photoEditor.edit');

  return (
    <div className={cx('flex flex-col gap-4 pb-1', !live && 'pointer-events-none')} aria-hidden={!live || undefined}>
      {/* The file name is the panel's title: it is not repeated under the picture. */}
      <button
        type="button"
        onClick={() => then(() => onOpen(p))}
        aria-label={`${t('photos.view')}: ${p.name}`}
        className="block w-full overflow-hidden rounded-xl bg-surface-2"
      >
        <img data-patient-photo src={objectUrl(p.blob)} alt="" draggable={false} className="mx-auto max-h-[36dvh] w-full object-contain" />
      </button>
      <EmptyPhotoNotice p={p} />

      {/* Where the photo sits in the treatment: start, a visit, final (a photo set aside in "Don't use" is outside the phases). */}
      {inEditor && p.category !== 'unused' && !p.composite && <MoveToVisit photo={p} onDone={onClose} />}

      <div className="grid grid-cols-2 gap-2">
        {toggle(a.isBefore, t('photos.before'), <History />, a.toggleBefore)}
        {toggle(a.isAfter, t('photos.after'), <Sparkles />, a.toggleAfter)}
      </div>

      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2">
          <Button className="!h-11" icon={<Pencil className="size-[18px]" aria-hidden />} onClick={() => then(() => onEdit(p))}>
            {editLabel}
          </Button>
          <Button
            variant="danger"
            className="!h-11"
            icon={<Trash2 className="size-[18px]" aria-hidden />}
            onClick={() => {
              onClose();
              void a.remove();
            }}
          >
            {t('photos.deletePhoto')}
          </Button>
        </div>
        {p.composite && (
          <Button className="!h-11" icon={<Pencil className="size-[18px]" aria-hidden />} onClick={() => then(() => onEditPicture(p))}>
            {t('photoEditor.editPicture')}
          </Button>
        )}
        {canPair && !p.composite && (
          <Button className="!h-11" icon={<Columns2 className="size-[18px]" aria-hidden />} onClick={() => then(() => onBeforeAfter(p))}>
            {t('photoEditor.beforeAfterWithThis')}
          </Button>
        )}
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[13px] font-semibold text-ink-2">{t('photos.moveTo')}</span>
        <select
          value={p.category}
          onChange={(e) => {
            const to = e.target.value;
            void a.changeCategory(to);
            // The photo now belongs to another category: this panel is about a tile that is no longer here.
            if (to !== p.category) onClose();
          }}
          className={cx(inputCls, 'h-11 px-3 pe-8')}
        >
          {cats.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </label>

      {p.category === 'steps' && <StepLinkMenu photoId={p.id} />}
      <PhotoLinkButton photoId={p.id} />
    </div>
  );
}
