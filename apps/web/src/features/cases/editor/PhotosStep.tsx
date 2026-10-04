import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Check, ChevronDown, Columns2, ImagePlus, Sparkles, Star, Upload } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { addPhotos, recategorize, reorderPhotos } from '@/features/photos/service';
import { reorderWithinCategory } from '@/features/photos/reorder';
import type { PhotoRecord } from '@/domain/types';
import { Badge, Button, Card, EmptyState, SectionTitle, cx, inputCls } from '@/ui/primitives';
import { useLightbox } from '@/ui/Lightbox';
import { objectUrl, useMediaQuery } from '@/lib/hooks';
import { COVER_MAX, coverPreview } from './coverStrip';
import { PendingBadge } from '@/features/drive/PendingPhotos';
import { toast } from '@/ui/overlays';
import { PhotoGrid } from './PhotoGrid';

// The editors are heavy (canvas drawing, handles, gestures) and only needed on request: they load as their own chunks.
const EditorDialog = lazy(() => import('@/features/photos/editor/EditorDialog'));
const BeforeAfterDialog = lazy(() => import('@/features/photos/editor/BeforeAfterDialog'));

export function PhotosStep() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const storedPhotos = useEditor((s) => s.photos);
  const sp = getSpecialty(c.specialty);
  const cats = useMemo(() => photoCategoriesFor(sp), [sp]);
  // A photo whose category the specialty no longer has (the dentist removed it from their template) is shown under "Don't use", as the export treats it. The photo itself is untouched.
  const photos = useMemo(() => {
    const known = new Set(cats.map((x) => x.id));
    return storedPhotos.some((p) => !known.has(p.category)) ? storedPhotos.map((p) => (known.has(p.category) ? p : { ...p, category: 'unused' })) : storedPhotos;
  }, [storedPhotos, cats]);
  const isTouch = useMediaQuery('(pointer: coarse)');
  const openLb = useLightbox((s) => s.open);

  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [editing, setEditing] = useState<PhotoRecord | null>(null);
  const [maker, setMaker] = useState<{ editing: PhotoRecord | null; leftId: string | null; rightId: string | null } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const ingest = async (files: FileList | File[] | null) => {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    const cur = useEditor.getState().c;
    if (!cur) return;
    const curCats = photoCategoriesFor(getSpecialty(cur.specialty));
    setProgress({ done: 0, total: list.length });
    await addPhotos(cur.id, cur.specialty, curCats, list, (done, total) => setProgress({ done, total }));
    setProgress(null);
    await useEditor.getState().refreshPhotos();
  };

  const ingestRef = useRef(ingest);
  useEffect(() => {
    ingestRef.current = ingest;
  });
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) void ingestRef.current(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  /** The photos a before/after picture can be made from (made pictures are not offered again). */
  const plain = useMemo(() => photos.filter((p) => !p.composite), [photos]);
  const plainIds = useMemo(() => new Set(plain.map((p) => p.id)), [plain]);
  /** Edit a photo: a before/after picture opens the maker (while both its photos are still in the case), anything else the editor. */
  const startEdit = (p: PhotoRecord) => {
    if (p.composite && plainIds.has(p.composite.leftId) && plainIds.has(p.composite.rightId)) setMaker({ editing: p, leftId: null, rightId: null });
    else setEditing(p);
  };
  /** The maker, with the case's "before" and "after" photos filled in (and `p` in the slot that fits it). */
  const startMaker = (p?: PhotoRecord) => {
    let leftId = c.beforeIds.find((id) => plainIds.has(id)) ?? null;
    let rightId = c.afterIds.find((id) => plainIds.has(id)) ?? null;
    if (p) {
      if (c.afterIds.includes(p.id) && !c.beforeIds.includes(p.id)) rightId = p.id;
      else leftId = p.id;
    }
    setMaker({ editing: null, leftId, rightId });
  };
  const afterEdit = async () => {
    await useEditor.getState().refreshPhotos();
  };

  const openPhoto = (p: PhotoRecord) => {
    const sorted = [...photos].sort((a, b) => a.order - b.order);
    const items = sorted.map((x) => ({ src: objectUrl(x.blob)!, caption: x.name, origSrc: x.orig ? objectUrl(x.orig) : undefined, onEdit: () => startEdit(x) }));
    const idx = sorted.findIndex((x) => x.id === p.id);
    openLb(items, idx);
  };

  /** A photo was dragged (or moved by the keyboard) to a new place among its category's photos. Only that category's order changes. */
  const reorderIn = async (category: string, from: number, to: number) => {
    const ids = reorderWithinCategory(photos, category, from, to);
    // Draw the new order at once (a refresh from the database would leave the tile in its old place for a moment), then save it.
    const place = new Map(ids.map((id, i) => [id, i]));
    useEditor.setState((s) => ({ photos: s.photos.map((p) => ({ ...p, order: place.get(p.id) ?? p.order })).sort((a, b) => a.order - b.order) }));
    try {
      await reorderPhotos(ids);
    } catch (e) {
      console.error('Could not save the new photo order', e);
      toast(t('common.somethingFailed'), { tone: 'error' });
    } finally {
      await useEditor.getState().refreshPhotos();
    }
  };

  const moveAll = async (list: PhotoRecord[], to: string) => {
    for (const p of list) await recategorize(p, to, c.specialty);
    await useEditor.getState().refreshPhotos();
  };

  const nonEmptyCats = cats.filter((cat) => photos.some((p) => p.category === cat.id));
  /** The "hold and drag" hint is shown once, under the first category that has something to reorder. */
  const hintCat = nonEmptyCats.find((cat) => photos.filter((p) => p.category === cat.id).length >= 2)?.id;
  const cover = useMemo(() => coverPreview(photos, cats), [photos, cats]);

  /** Scroll a photo's card into view and flash it, so the cover strip doubles as a table of contents. */
  const jumpTo = (id: string) => {
    const el = document.getElementById(`photo-${id}`);
    if (!el) return;
    const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
    setFlashId(id);
    window.setTimeout(() => setFlashId((cur) => (cur === id ? null : cur)), 1400);
  };

  return (
    <div className="flex flex-col gap-6">
      <SectionTitle
        title={t('steps.photos')}
        subtitle={t('photos.subtitle')}
        aside={
          plain.length >= 2 ? (
            <Button variant="secondary" size="sm" icon={<Columns2 className="size-4" aria-hidden />} onClick={() => startMaker()}>
              {t('photoEditor.makeBeforeAfter')}
            </Button>
          ) : undefined
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_260px]">
        <div className="order-2 flex min-w-0 flex-col gap-6 xl:order-1">
          {photos.length > 0 && <CoverStrip cover={cover} onJump={jumpTo} />}

          {/* Drop zone: the whole dashed area opens the file picker (an invisible button covers it). */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              void ingest(e.dataTransfer.files);
            }}
            className={cx(
              'group relative flex flex-col items-center justify-center gap-3 rounded-[var(--radius)] border-2 border-dashed p-8 text-center',
              'transition-[border-color,background-color] duration-150',
              dragOver ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface-2 hover:border-accent hover:bg-accent-soft/30',
            )}
          >
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              aria-label={t('photos.pick')}
              className="absolute inset-0 cursor-pointer rounded-[var(--radius)]"
            />
            <span className="pointer-events-none grid size-12 place-items-center rounded-2xl bg-surface text-accent-text shadow-sm transition-transform duration-150 group-hover:-translate-y-0.5">
              <Upload className="size-5" />
            </span>
            <p className="pointer-events-none text-[14.5px] text-ink-2">
              {dragOver ? (
                t('photos.dropActive')
              ) : (
                <>
                  {t('photos.drop')} <span className="font-semibold text-accent-text underline-offset-2 group-hover:underline">{t('photos.browse')}</span>
                </>
              )}
            </p>
            {isTouch && (
              <Button variant="secondary" icon={<Camera className="size-4" />} onClick={() => cameraRef.current?.click()} className="relative min-h-11">
                {t('photos.camera')}
              </Button>
            )}
            {progress && (
              <p className="pointer-events-none text-[13px] font-semibold text-accent-text tnum" role="status">
                {t('photos.processing', progress)}
              </p>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                void ingest(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                void ingest(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          {photos.length === 0 ? (
            <EmptyState icon={<ImagePlus className="size-6" />} title={t('photos.empty')} body={t('photos.tips')} />
          ) : (
            <div className="flex flex-col gap-6">
              {nonEmptyCats.map((cat) => {
                const list = photos.filter((p) => p.category === cat.id).sort((a, b) => a.order - b.order);
                return (
                  <div key={cat.id}>
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-[14.5px] font-bold text-ink">{cat.label}</h3>
                        <Badge>{list.length}</Badge>
                      </div>
                      <select
                        value=""
                        onChange={(e) => {
                          if (e.target.value) void moveAll(list, e.target.value);
                          e.target.value = '';
                        }}
                        aria-label={t('photos.moveAll')}
                        className={cx(inputCls, 'h-8 !w-auto pe-7 text-[12.5px] pointer-coarse:h-11')}
                      >
                        <option value="">{t('photos.moveAll')}</option>
                        {cats
                          .filter((x) => x.id !== cat.id)
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.label}
                            </option>
                          ))}
                      </select>
                    </div>
                    {cat.id === hintCat && <p className="-mt-1 mb-2.5 text-[12px] text-ink-3">{t('photos.reorderHint')}</p>}
                    <PhotoGrid
                      list={list}
                      c={c}
                      cats={cats}
                      flashId={flashId}
                      canPair={plain.length >= 2}
                      onOpen={openPhoto}
                      onEdit={startEdit}
                      onEditPicture={setEditing}
                      onBeforeAfter={startMaker}
                      onReorder={(from, to) => void reorderIn(cat.id, from, to)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Guided shot checklist */}
        <div className="order-1 xl:order-2">
          <Card className="p-4 sm:p-5">
            <button
              type="button"
              onClick={() => setChecklistOpen((o) => !o)}
              className="flex w-full items-center justify-between gap-2 xl:pointer-events-none"
            >
              <span className="flex items-center gap-2 text-[14px] font-bold text-ink">
                <Sparkles className="size-4 text-accent-text" />
                {t('photos.shotList')}
              </span>
              <ChevronDown className={cx('size-4 text-ink-3 transition-transform duration-150 xl:hidden', checklistOpen && 'rotate-180')} />
            </button>
            <p className="mt-1 text-[12.5px] leading-snug text-ink-3">{t('photos.shotListHint')}</p>
            <ul className={cx('mt-3 flex-col gap-1.5', checklistOpen ? 'flex' : 'hidden xl:flex')}>
              {sp.shots.map((shot, i) => {
                // The n-th shot of a category is done once that category holds at least n photos.
                const nth = sp.shots.slice(0, i).filter((x) => x.cat === shot.cat).length;
                const done = photos.filter((p) => p.category === shot.cat).length > nth;
                return (
                  <li key={`${shot.cat}-${i}`} className="flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-[13px]">
                    <span
                      className={cx(
                        'grid size-5 shrink-0 place-items-center rounded-full',
                        done ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-3',
                      )}
                    >
                      {done && <Check className="size-3.5" />}
                    </span>
                    <span className={cx(done ? 'text-ink-3 line-through' : 'text-ink')}>{shot.label}</span>
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      </div>

      <Suspense fallback={null}>
        {editing && <EditorDialog key={editing.id} photo={editing} specialty={c.specialty} onClose={() => setEditing(null)} onSaved={afterEdit} />}
        {maker && (
          <BeforeAfterDialog
            caseId={c.id}
            specialty={c.specialty}
            photos={photos}
            cats={cats}
            editing={maker.editing}
            initialLeftId={maker.leftId}
            initialRightId={maker.rightId}
            onClose={() => setMaker(null)}
            onSaved={afterEdit}
          />
        )}
      </Suspense>
    </div>
  );
}

/** The row of photos that will appear on the cover slide (or a faded guess when none are picked). */
function CoverStrip({ cover, onJump }: { cover: ReturnType<typeof coverPreview<PhotoRecord>>; onJump: (id: string) => void }) {
  const { t } = useTranslation();
  const auto = cover.chosen.length === 0;
  const list = auto ? cover.auto : cover.chosen;
  return (
    <section aria-labelledby="cover-strip-title" className="rounded-[var(--radius)] border border-line bg-surface p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h3 id="cover-strip-title" className="flex items-center gap-1.5 text-[14px] font-bold text-ink">
          <Star className="size-4 text-accent-text" aria-hidden />
          {t('photos.cover')}
          <span className="tnum text-[12.5px] font-semibold text-ink-3">
            {list.length}/{COVER_MAX}
          </span>
        </h3>
        <p className="text-[12.5px] text-ink-3">
          {auto ? t('photos.coverAuto') : cover.over > 0 ? t('photos.coverOver') : t('photos.coverTapStar')}
        </p>
      </div>
      {list.length > 0 ? (
        <ul className="no-scrollbar mt-2.5 flex gap-2 overflow-x-auto pb-0.5">
          {list.map((p, i) => (
            <li key={p.id} className="shrink-0">
              <button
                type="button"
                onClick={() => onJump(p.id)}
                aria-label={t('photos.jumpTo', { name: p.name })}
                title={p.name}
                className={cx(
                  'relative block size-16 overflow-hidden rounded-lg bg-surface-2 transition-transform duration-150 hover:-translate-y-0.5 pointer-coarse:size-20',
                  auto ? 'border-2 border-dashed border-line-strong opacity-70' : 'border border-line',
                )}
              >
                <img data-patient-photo src={objectUrl(p.thumb)} alt="" className="size-full object-cover" loading="lazy" />
                {p.pending && <PendingBadge />}
                <span className="absolute start-1 top-1 grid size-5 place-items-center rounded-full bg-rail/80 text-xs font-bold text-white tnum">
                  {i + 1}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[13px] text-ink-3">{t('photos.coverNone')}</p>
      )}
    </section>
  );
}
