import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Check, ChevronDown, ChevronLeft, ChevronRight, ImagePlus, Sparkles, Trash2, Upload } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { photoCategoriesFor, type PhotoCategory } from '@/features/specialties/catalog';
import { addPhotos, deletePhoto, recategorize, reorderPhotos } from '@/features/photos/service';
import { db } from '@/storage/db';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { Badge, Button, Card, EmptyState, IconButton, SectionTitle, cx, inputCls } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { useLightbox } from '@/ui/Lightbox';
import { objectUrl, useMediaQuery } from '@/lib/hooks';

export function PhotosStep() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const photos = useEditor((s) => s.photos);
  const sp = getSpecialty(c.specialty);
  const cats = useMemo(() => photoCategoriesFor(sp), [sp]);
  const isTouch = useMediaQuery('(pointer: coarse)');
  const openLb = useLightbox((s) => s.open);

  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [checklistOpen, setChecklistOpen] = useState(false);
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

  const openPhoto = (p: PhotoRecord) => {
    const sorted = [...photos].sort((a, b) => a.order - b.order);
    const items = sorted.map((x) => ({ src: objectUrl(x.blob)!, caption: x.name }));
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
  const coverCount = photos.filter((p) => p.cover).length;

  return (
    <div className="flex flex-col gap-6">
      <SectionTitle title={t('steps.photos')} subtitle={t('photos.subtitle')} />

      <div className="grid gap-6 xl:grid-cols-[1fr_260px]">
        <div className="order-2 flex min-w-0 flex-col gap-6 xl:order-1">
          {/* Drop zone */}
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
              'flex flex-col items-center justify-center gap-3 rounded-[var(--radius)] border-2 border-dashed p-8 text-center',
              'transition-[border-color,background-color] duration-150',
              dragOver ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface-2',
            )}
          >
            <span className="grid size-12 place-items-center rounded-2xl bg-surface text-accent-text shadow-sm">
              <Upload className="size-5" />
            </span>
            <p className="text-[14.5px] text-ink-2">
              {dragOver ? (
                t('photos.dropActive')
              ) : (
                <>
                  {t('photos.drop')}{' '}
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="font-semibold text-accent-text underline-offset-2 hover:underline"
                  >
                    {t('photos.browse')}
                  </button>
                </>
              )}
            </p>
            {isTouch && (
              <Button variant="secondary" icon={<Camera className="size-4" />} onClick={() => cameraRef.current?.click()}>
                {t('photos.camera')}
              </Button>
            )}
            {progress && <p className="text-[13px] font-semibold text-accent-text tnum">{t('photos.processing', progress)}</p>}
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
            <>
              <p className="text-[13px] text-ink-3">{t('photos.coverSummary', { count: coverCount })}</p>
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
                          className={cx(inputCls, 'h-8 !w-auto pe-7 text-[12.5px]')}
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
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-3">
                        {list.map((p, i) => (
                          <PhotoCard
                            key={p.id}
                            p={p}
                            c={c}
                            cats={cats}
                            isFirst={i === 0}
                            isLast={i === list.length - 1}
                            onOpen={() => openPhoto(p)}
                            onMove={(dir) => void moveWithinCategory(p, dir)}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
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
    </div>
  );
}

function ToggleChip({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        'min-h-8 rounded-full border px-2.5 text-[11.5px] font-semibold transition-colors duration-150',
        active ? 'border-transparent bg-accent text-on-accent' : 'border-line bg-surface text-ink-3 hover:text-ink',
      )}
    >
      {label}
    </button>
  );
}

function PhotoCard({
  p,
  c,
  cats,
  isFirst,
  isLast,
  onOpen,
  onMove,
}: {
  p: PhotoRecord;
  c: CaseRecord;
  cats: PhotoCategory[];
  isFirst: boolean;
  isLast: boolean;
  onOpen: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const { t } = useTranslation();

  const toggleCover = async () => {
    await db.photos.update(p.id, { cover: !p.cover });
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
          await db.photos.put(p);
          await useEditor.getState().refreshPhotos();
        },
      },
    });
  };

  return (
    <Card className="flex flex-col gap-2 overflow-hidden p-2">
      <button type="button" onClick={onOpen} className="relative block aspect-[4/3] overflow-hidden rounded-lg bg-surface-2">
        <img src={objectUrl(p.thumb)} alt="" className="size-full object-cover" loading="lazy" />
      </button>
      <p className="truncate px-0.5 text-[12px] font-medium text-ink-2" title={p.name}>
        {p.name}
      </p>
      <select
        value={p.category}
        onChange={(e) => void onCategoryChange(e.target.value)}
        aria-label={t('photos.moveTo')}
        className={cx(inputCls, 'h-8 px-2 pe-6 text-[12px]')}
      >
        {cats.map((x) => (
          <option key={x.id} value={x.id}>
            {x.label}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap gap-1">
        <ToggleChip active={p.cover} label={t('photos.cover')} onClick={() => void toggleCover()} />
        <ToggleChip active={c.heroId === p.id} label={t('photos.hero')} onClick={toggleHero} />
        <ToggleChip active={c.beforeIds.includes(p.id)} label={t('photos.before')} onClick={toggleBefore} />
        <ToggleChip active={c.afterIds.includes(p.id)} label={t('photos.after')} onClick={toggleAfter} />
      </div>
      <div className="flex items-center justify-between">
        <div className="flex">
          <IconButton label={t('photos.earlier')} size="sm" disabled={isFirst} onClick={() => onMove(-1)}>
            <ChevronLeft className="size-4 rtl:rotate-180" />
          </IconButton>
          <IconButton label={t('photos.later')} size="sm" disabled={isLast} onClick={() => onMove(1)}>
            <ChevronRight className="size-4 rtl:rotate-180" />
          </IconButton>
        </div>
        <IconButton label={t('common.delete')} size="sm" onClick={() => void handleDelete()}>
          <Trash2 className="size-4" />
        </IconButton>
      </div>
    </Card>
  );
}
