import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Check, FolderOpen, ImageOff } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { addPhotos } from '@/features/photos/service';
import { PhotoPickerDialog } from '@/features/photos/PhotoPickerDialog';
import { usePhotoHealth } from '@/features/photos/health/store';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { toothText } from '@/features/specialties/widgets/teeth/numbering';
import { Button, cx } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { PHOTO_POINTS_MAX, POINT_PHOTOS_MAX } from '../pointPhotos';
import { linkPointPhotos, setPointPhotoIds, unlinkFromPoint } from './pointPhotoActions';
import { useSheetOpenFlag } from './pointSheetFlag';
import { useCaseTeeth } from './StepTeeth';
import { usablePhotoIds } from './StepPhotos';

/** What the sheet adds photos to: the point's key, its words, and the tooth the photos are about (when there is exactly one). */
export interface PointTarget {
  key: string;
  label: string;
  tooth?: string;
}

/** The most photos of the case shown in the sheet's own strip (the picker shows all of them). */
const STRIP_MAX = 14;
/** ...of which at least this many are for photos not on the point yet. */
const STRIP_ROOM = 6;

/**
 * "Add a photo to: <point>": two big choices, Camera or files (the photos go into the case's "Diagnosis photos" and are attached to the point) and From this
 * case's photos (a strip of the case's photos to tap on or off, and the full picker). Both write the same link (`pointPhotos`); a photo picked from the case
 * stays in its own category. It says plainly when this device cannot open pictures (nothing can be added or attached then) or when the point is full.
 * `target` null = closed; the sheet keeps showing the last point while it slides away.
 */
export function PointPhotoSheet({ target, onClose }: { target: PointTarget | null; onClose: () => void }) {
  const last = useRef<PointTarget | null>(target);
  if (target) last.current = target;
  const shown = target ?? last.current;
  if (!shown) return null;
  return <SheetBody target={shown} open={!!target} onClose={onClose} />;
}

function SheetBody({ target, open, onClose }: { target: PointTarget; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c);
  const photos = useEditor((s) => s.photos);
  const stuck = usePhotoHealth((s) => s.state) === 'stuck';
  const { system } = useCaseTeeth(c);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const filesRef = useRef<HTMLInputElement>(null);
  useSheetOpenFlag(open);

  const linked = useMemo(() => (c?.pointPhotos?.points[target.key] ?? []).map((x) => x.id), [c?.pointPhotos, target.key]);
  const usable = useMemo(() => (c ? usablePhotoIds(photos, c.specialty) : new Set<string>()), [photos, c]);
  const linkedNow = new Set(linked.filter((id) => usable.has(id)));
  const full = linked.length >= POINT_PHOTOS_MAX;

  // The strip keeps the order it had when the sheet opened (the photos already on the point first), so a tap never moves a photo away from the finger.
  const [stripIds, setStripIds] = useState<string[]>([]);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setError('');
      const sorted = [...photos].filter((p) => usable.has(p.id)).sort((a, b) => a.order - b.order);
      const on = new Set(linked);
      // The photos already on the point come first (up to a few, so a point with many photos still leaves room to attach another), then the rest of the case.
      const mine = sorted.filter((p) => on.has(p.id)).slice(0, STRIP_MAX - STRIP_ROOM);
      const rest = sorted.filter((p) => !mine.includes(p));
      setStripIds([...mine, ...rest].map((p) => p.id).slice(0, STRIP_MAX));
    }
  }
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const strip = stripIds.flatMap((id) => (byId.has(id) && usable.has(id) ? [byId.get(id)!] : []));
  const cats = useMemo(() => (c ? photoCategoriesFor(getSpecialty(c.specialty)) : []), [c]);

  const say = (r: { added: number; refused: number }, how: 'added' | 'attached', cut = 0) => {
    if (r.added) toast(t(`pointPhotos.${how}`, { count: r.added, point: target.label }));
    if (r.refused) toast(t('pointPhotos.tooMany', { count: r.refused, max: PHOTO_POINTS_MAX }), { tone: 'error' });
    if (cut) toast(t('pointPhotos.roomFor', { count: Math.max(0, POINT_PHOTOS_MAX - linked.length) }), { tone: 'error' });
  };

  const ingest = async (files: File[]) => {
    const cur = useEditor.getState().c;
    if (!cur || !files.length) return;
    if (stuck) return setError(t('pointPhotos.stuck'));
    const room = POINT_PHOTOS_MAX - (cur.pointPhotos?.points[target.key]?.length ?? 0);
    if (room <= 0) return setError(t('pointPhotos.full', { max: POINT_PHOTOS_MAX }));
    setError('');
    setBusy({ done: 0, total: files.length });
    try {
      const added = await addPhotos(cur.id, cur.specialty, photoCategoriesFor(getSpecialty(cur.specialty)), files, (done, total) => setBusy({ done, total }), { category: 'diagnosis' });
      await useEditor.getState().refreshPhotos();
      if (!added.length) {
        setError(t('pointPhotos.unreadable'));
        return;
      }
      // Photos beyond the room stay in the case (in "Diagnosis photos") but are not attached.
      const r = linkPointPhotos(target.key, added.slice(0, room).map((p) => p.id), target.tooth, 'add');
      say(r, 'added', added.length - Math.min(room, added.length));
      onClose();
    } catch (e) {
      console.error('Could not add the diagnosis photos', e);
      setError(t('pointPhotos.failed'));
    } finally {
      setBusy(null);
    }
  };
  const fromInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    void ingest(files);
  };

  const toggle = (id: string) => {
    if (stuck) return setError(t('pointPhotos.stuck'));
    if (linkedNow.has(id)) {
      unlinkFromPoint(target.key, id);
      return;
    }
    const r = linkPointPhotos(target.key, [id], target.tooth, 'pick');
    if (r.refused) setError(full ? t('pointPhotos.full', { max: POINT_PHOTOS_MAX }) : t('pointPhotos.tooMany', { count: r.refused, max: PHOTO_POINTS_MAX }));
    else setError('');
  };

  const blocked = !!busy || stuck;
  const title = (
    <>
      <span className="block text-[12px] font-bold uppercase tracking-wide text-accent-text">{t('pointPhotos.sheetEyebrow')}</span>
      <span className="block break-words">{target.label}</span>
    </>
  );
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(o) => !o && !busy && onClose()}
        title={title}
        description={target.tooth ? `${t('pointPhotos.sheetTooth', { n: toothText(target.tooth, system) })} · ${t('pointPhotos.sheetHint')}` : t('pointPhotos.sheetHint')}
        size="sm"
        sheet
        footer={
          <Button variant="primary" disabled={!!busy} onClick={onClose} data-point-sheet-done>
            {t('common.done')}
          </Button>
        }
      >
        <div data-point-photo-sheet={target.key} className="flex flex-col gap-4 pt-1">
          {stuck && (
            <p role="alert" data-point-stuck className="flex items-start gap-2 rounded-xl bg-danger-soft px-3.5 py-2.5 text-[13px] font-semibold text-danger">
              <ImageOff className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t('pointPhotos.stuck')}
            </p>
          )}
          {!stuck && full && (
            <p role="status" data-point-full className="rounded-xl bg-warn-soft px-3.5 py-2.5 text-[13px] font-semibold text-warn">
              {t('pointPhotos.full', { max: POINT_PHOTOS_MAX })}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              data-point-camera-files
              disabled={blocked || full}
              onClick={() => filesRef.current?.click()}
              className="flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-xl border border-accent bg-accent-soft/50 px-2 text-center text-[14px] font-bold text-accent-text outline-none transition-colors hover:bg-accent-soft focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:opacity-50"
            >
              <Camera className="size-6" aria-hidden />
              {t('pointPhotos.cameraOrFiles')}
            </button>
            <button
              type="button"
              data-point-from-case
              disabled={blocked}
              onClick={() => setPicking(true)}
              className="flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-2 text-center text-[14px] font-bold text-ink outline-none transition-colors hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:opacity-50"
            >
              <FolderOpen className="size-6 text-ink-2" aria-hidden />
              {t('pointPhotos.fromCase')}
            </button>
          </div>
          <input ref={filesRef} data-point-files type="file" accept="image/*" multiple className="hidden" onChange={fromInput} />

          <section aria-label={t('pointPhotos.stripTitle')} className="flex flex-col gap-1.5">
            <h3 className="text-[12.5px] font-semibold text-ink-3">{t('pointPhotos.stripTitle')}</h3>
            {strip.length === 0 ? (
              <p className="text-[13px] text-ink-3">{t('pointPhotos.stripEmpty')}</p>
            ) : (
              <ul data-point-strip className="scroll-thin -mx-1 flex gap-2 overflow-x-auto px-1 py-1.5">
                {strip.map((p) => {
                  const on = linkedNow.has(p.id);
                  return (
                    <li key={p.id} className="shrink-0">
                      <button
                        type="button"
                        data-strip-photo={p.id}
                        aria-pressed={on}
                        aria-label={t('pointPhotos.stripPhoto', { name: p.name })}
                        title={p.name}
                        disabled={blocked}
                        onClick={() => toggle(p.id)}
                        className={cx(
                          'relative block size-16 overflow-hidden rounded-lg border-2 bg-surface-2 outline-none transition-[border-color] duration-150 focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:opacity-50 pointer-coarse:size-[4.5rem]',
                          on ? 'border-accent' : 'border-line',
                        )}
                      >
                        <img data-patient-photo src={thumbUrl(p)} alt="" draggable={false} loading="lazy" className={cx('size-full', p.composite ? 'object-contain' : 'object-cover')} />
                        {on && (
                          <span aria-hidden className="absolute end-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-accent text-on-accent">
                            <Check className="size-3.5" />
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {busy && (
            <p role="status" className="flex items-center gap-2.5 text-[13.5px] font-semibold text-accent-text tnum">
              <span className="size-4 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden />
              {t('pointPhotos.adding', busy)}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-[13px] font-semibold text-danger">
              {error}
            </p>
          )}
        </div>
      </Dialog>
      <PhotoPickerDialog
        open={picking && open}
        onClose={() => setPicking(false)}
        photos={photos}
        cats={cats}
        mode="multi"
        max={POINT_PHOTOS_MAX}
        selected={[...linkedNow]}
        onApply={(ids) => {
          setPicking(false);
          say(setPointPhotoIds(target.key, ids, target.tooth), 'attached');
        }}
        title={t('pointPhotos.pickTitle')}
        hint={t('pointPhotos.pickHint')}
      />
    </>
  );
}
