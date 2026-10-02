import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Camera, Check, ChevronDown, Columns2, Crown, Ellipsis, History, ImagePlus, Pencil, Sparkles, Star, Trash2, Upload } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { photoCategoriesFor, type PhotoCategory } from '@/features/specialties/catalog';
import { addPhotos, deletePhoto, recategorize, reorderPhotos, restorePhoto, setPhotoCover } from '@/features/photos/service';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { Badge, Button, Card, EmptyState, SectionTitle, cx, inputCls } from '@/ui/primitives';
import { Menu, toast } from '@/ui/overlays';
import { useLightbox } from '@/ui/Lightbox';
import { objectUrl, useMediaQuery } from '@/lib/hooks';
import { COVER_MAX, coverPreview } from './coverStrip';
import { PendingBadge } from '@/features/drive/PendingPhotos';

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

  const moveWithinCategory = async (p: PhotoRecord, dir: -1 | 1) => {
    const sorted = [...photos].sort((a, b) => a.order - b.order);
    const catIdxs: number[] = [];
    sorted.forEach((x, i) => {
      if (x.category === p.category) catIdxs.push(i);
    });
    const pos = sorted.findIndex((x) => x.id === p.id);
    const posInCat = catIdxs.indexOf(pos);
    const swapWith = catIdxs[posInCat + dir];
    if (swapWith === undefined) return;
    [sorted[pos], sorted[swapWith]] = [sorted[swapWith], sorted[pos]];
    await reorderPhotos(sorted.map((x) => x.id));
    await useEditor.getState().refreshPhotos();
  };

  const moveAll = async (list: PhotoRecord[], to: string) => {
    for (const p of list) await recategorize(p, to, c.specialty);
    await useEditor.getState().refreshPhotos();
  };

  const nonEmptyCats = cats.filter((cat) => photos.some((p) => p.category === cat.id));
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
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3">
                      {list.map((p, i) => (
                        <PhotoCard
                          key={p.id}
                          p={p}
                          c={c}
                          cats={cats}
                          isFirst={i === 0}
                          isLast={i === list.length - 1}
                          flash={flashId === p.id}
                          onOpen={() => openPhoto(p)}
                          onMove={(dir) => void moveWithinCategory(p, dir)}
                          onEdit={() => startEdit(p)}
                          onEditPicture={() => setEditing(p)}
                          onBeforeAfter={plain.length >= 2 && !p.composite ? () => startMaker(p) : undefined}
                        />
                      ))}
                    </div>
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

/** A round icon toggle on top of a photo. Hover shows its name (title); a long press on touch shows it too. */
function RoleToggle({ on, label, icon, onClick }: { on: boolean; label: string; icon: ReactNode; onClick: () => void }) {
  const [tip, setTip] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const suppress = useRef(false);
  const clear = () => window.clearTimeout(timer.current);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <span className="relative">
      <button
        type="button"
        aria-pressed={on}
        aria-label={label}
        title={label}
        onClick={() => {
          if (suppress.current) {
            suppress.current = false;
            return;
          }
          onClick();
        }}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse') return;
          clear();
          timer.current = window.setTimeout(() => {
            suppress.current = true;
            setTip(true);
            timer.current = window.setTimeout(() => setTip(false), 1600);
          }, 450);
        }}
        onPointerUp={clear}
        onPointerCancel={clear}
        onPointerLeave={clear}
        onContextMenu={(e) => e.preventDefault()}
        className={cx(
          'grid size-8 place-items-center rounded-full shadow-sm backdrop-blur-sm pointer-coarse:size-11',
          'transition-[background-color,color,transform] duration-150 active:scale-95',
          on ? 'bg-accent text-on-accent' : 'bg-rail/70 text-white hover:bg-rail',
        )}
      >
        <span className={cx('grid place-items-center [&>svg]:size-4', on && '[&>svg]:fill-current')}>{icon}</span>
      </button>
      {tip && (
        <span
          role="status"
          className="pointer-events-none absolute start-0 top-full z-[var(--z-popover)] mt-1 whitespace-nowrap rounded-md bg-rail px-2 py-1 text-[12px] font-semibold text-white shadow-lg"
        >
          {label}
        </span>
      )}
    </span>
  );
}

function PhotoCard({
  p,
  c,
  cats,
  isFirst,
  isLast,
  flash,
  onOpen,
  onMove,
  onEdit,
  onEditPicture,
  onBeforeAfter,
}: {
  p: PhotoRecord;
  c: CaseRecord;
  cats: PhotoCategory[];
  isFirst: boolean;
  isLast: boolean;
  flash: boolean;
  onOpen: () => void;
  onMove: (dir: -1 | 1) => void;
  onEdit: () => void;
  /** For a before/after picture: edit it as a plain picture instead of in the maker. */
  onEditPicture: () => void;
  onBeforeAfter?: () => void;
}) {
  const { t } = useTranslation();

  const isCover = p.cover;
  const isHero = c.heroId === p.id;
  const isBefore = c.beforeIds.includes(p.id);
  const isAfter = c.afterIds.includes(p.id);

  const toggleCover = async () => {
    await setPhotoCover(p.id, !p.cover);
    await useEditor.getState().refreshPhotos();
  };
  const toggleHero = () => {
    useEditor.getState().update((d) => {
      d.heroId = d.heroId === p.id ? null : p.id;
    });
  };
  const toggleBefore = () => {
    useEditor.getState().update((d) => {
      d.beforeIds = d.beforeIds.includes(p.id) ? d.beforeIds.filter((x) => x !== p.id) : [...d.beforeIds, p.id];
    });
  };
  const toggleAfter = () => {
    useEditor.getState().update((d) => {
      d.afterIds = d.afterIds.includes(p.id) ? d.afterIds.filter((x) => x !== p.id) : [...d.afterIds, p.id];
    });
  };
  const onCategoryChange = async (to: string) => {
    if (to === p.category) return;
    const from = p.autoCategory;
    await recategorize(p, to, c.specialty);
    await useEditor.getState().refreshPhotos();
    if (from && from !== to) {
      const label = cats.find((x) => x.id === to)?.label ?? to;
      toast(t('photos.learned', { cat: label }));
    }
  };
  const handleDelete = async () => {
    await deletePhoto(p.id);
    useEditor.getState().update((d) => {
      if (d.heroId === p.id) d.heroId = null;
      d.beforeIds = d.beforeIds.filter((x) => x !== p.id);
      d.afterIds = d.afterIds.filter((x) => x !== p.id);
    });
    await useEditor.getState().refreshPhotos();
    toast(t('photos.deleted'), {
      action: {
        label: t('common.undo'),
        run: async () => {
          await restorePhoto(p);
          await useEditor.getState().refreshPhotos();
        },
      },
    });
  };

  const badges = [
    isCover && t('photos.roleCover'),
    isHero && t('photos.hero'),
    isBefore && t('photos.before'),
    isAfter && t('photos.after'),
    p.composite && t('photoEditor.beforeAfterBadge'),
    p.edit && t('photoEditor.edited'),
  ].filter(Boolean) as string[];

  return (
    <Card
      id={`photo-${p.id}`}
      className={cx('group/card flex scroll-mt-24 flex-col gap-2 overflow-hidden p-2 transition-shadow duration-200', flash && 'ring-2 ring-accent')}
    >
      <div className="relative overflow-hidden rounded-lg bg-surface-2">
        <button type="button" onClick={onOpen} aria-label={`${t('photos.view')}: ${p.name}`} className="block aspect-[4/3] w-full">
          {/* A before/after picture is wide: the whole of it is shown, not just its middle. */}
          <img data-patient-photo src={objectUrl(p.thumb)} alt="" className={cx('size-full', p.composite ? 'object-contain' : 'object-cover')} loading="lazy" />
        </button>
        {p.pending && <PendingBadge label />}
        <div className="absolute start-1.5 top-1.5 grid grid-cols-4 gap-1 pointer-coarse:grid-cols-2 pointer-coarse:gap-1.5">
          <RoleToggle on={isCover} label={t('photos.tipCover')} icon={<Star />} onClick={() => void toggleCover()} />
          <RoleToggle on={isHero} label={t('photos.tipHero')} icon={<Crown />} onClick={toggleHero} />
          <RoleToggle on={isBefore} label={t('photos.tipBefore')} icon={<History />} onClick={toggleBefore} />
          <RoleToggle on={isAfter} label={t('photos.tipAfter')} icon={<Sparkles />} onClick={toggleAfter} />
        </div>
        <div className="absolute end-1.5 top-1.5">
          <Menu
            trigger={
              <button
                type="button"
                aria-label={t('photos.options')}
                title={t('photos.options')}
                className="grid size-8 place-items-center rounded-full bg-rail/70 text-white shadow-sm backdrop-blur-sm transition-colors duration-150 hover:bg-rail pointer-coarse:size-11"
              >
                <Ellipsis className="size-4" />
              </button>
            }
            items={[
              { label: t(p.composite ? 'photoEditor.editPair' : 'photoEditor.edit'), icon: <Pencil />, onSelect: onEdit },
              ...(p.composite ? [{ label: t('photoEditor.editPicture'), icon: <Pencil />, onSelect: onEditPicture }] : []),
              ...(onBeforeAfter ? [{ label: t('photoEditor.beforeAfterWithThis'), icon: <Columns2 />, onSelect: onBeforeAfter }] : []),
              { label: t('photos.earlier'), separatorBefore: true, icon: <ArrowLeft className="rtl:rotate-180" />, disabled: isFirst, onSelect: () => onMove(-1) },
              { label: t('photos.later'), icon: <ArrowRight className="rtl:rotate-180" />, disabled: isLast, onSelect: () => onMove(1) },
              { label: t('common.delete'), icon: <Trash2 />, danger: true, separatorBefore: true, onSelect: () => void handleDelete() },
            ]}
          />
        </div>
        <button
          type="button"
          onClick={onEdit}
          aria-label={`${t(p.composite ? 'photoEditor.editPair' : 'photoEditor.edit')}: ${p.name}`}
          title={t(p.composite ? 'photoEditor.editPair' : 'photoEditor.edit')}
          className={cx(
            'absolute end-1.5 top-10 grid size-8 place-items-center rounded-full bg-rail/70 text-white shadow-sm backdrop-blur-sm transition-[opacity,background-color] duration-150 hover:bg-rail',
            'opacity-0 focus-visible:opacity-100 group-hover/card:opacity-100 pointer-coarse:top-14 pointer-coarse:size-11 pointer-coarse:opacity-100',
          )}
        >
          <Pencil className="size-4" aria-hidden />
        </button>
        {badges.length > 0 && (
          <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex flex-wrap gap-1" aria-hidden>
            {badges.map((b) => (
              <span key={b} className="rounded-full bg-rail/80 px-2 py-0.5 text-xs font-semibold text-white backdrop-blur-sm">
                {b}
              </span>
            ))}
          </div>
        )}
      </div>
      <p className="truncate px-0.5 text-[12.5px] font-medium text-ink-2" title={p.name}>
        {p.name}
        {p.edit && <span className="sr-only"> ({t('photoEditor.edited')})</span>}
      </p>
      <select
        value={p.category}
        onChange={(e) => void onCategoryChange(e.target.value)}
        aria-label={t('photos.moveTo')}
        className={cx(inputCls, 'h-9 px-2 pe-6 text-[12.5px] pointer-coarse:h-11')}
      >
        {cats.map((x) => (
          <option key={x.id} value={x.id}>
            {x.label}
          </option>
        ))}
      </select>
    </Card>
  );
}
