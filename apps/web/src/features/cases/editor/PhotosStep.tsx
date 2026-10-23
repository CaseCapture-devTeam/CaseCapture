import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Columns2, ImagePlus, Upload } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { addPhotos, recategorize, reorderPhotos, resortUnsorted } from '@/features/photos/service';
import { useSorterProblem } from '@/features/photos/sorter/useSorterProblem';
import { moveToCategory, reorderWithinCategory } from '@/features/photos/reorder';
import type { PhotoRecord } from '@/domain/types';
import { Button, EmptyState, SectionTitle, Segmented, cx } from '@/ui/primitives';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { useLightbox } from '@/ui/Lightbox';
import { objectUrl, useMediaQuery } from '@/lib/hooks';
import { GuideButton } from '@/features/guide/GuideButton';
import { CoverStrip } from './CoverStripCard';
import { toast } from '@/ui/overlays';
import { trackAlbumStoryView, trackFeature } from '@/features/sync/caseEvents';
import { dropPointLinks } from './pointPhotoActions';
import { PhotoDropBar } from './PhotoDropBar';
import { PhotoSection } from './PhotoSection';
import { UnsortedGroup } from './UnsortedGroup';
import { SorterNotice } from './SorterNotice';
import { PhotosByStory } from './PhotosByStory';
import { DiagnosisPointsContext, useDiagnosisPoints, usePointsFromContext } from './useDiagnosisPoints';
import { DropZones, DropZonesContext, type DropHit } from './photoDrop';
import { scrollBehavior } from '@/features/motion/motion';
import { placeContextOf } from '@/features/photos/phase/phases';
import { stepDays } from '@/features/photos/phase/stepNames';
import { PhotosByVisit } from './photoPhase/PhotosByVisit';
import { ShotChecklist } from './photoPhase/ShotChecklist';
import { SuggestedPairs } from './photoPhase/SuggestedPairs';
import { WhenBar } from './photoPhase/WhenBar';

// The editors are heavy (canvas drawing, handles, gestures) and only needed on request: they load as their own chunks.
const EditorDialog = lazy(() => import('@/features/photos/editor/EditorDialog'));
const BeforeAfterDialog = lazy(() => import('@/features/photos/editor/BeforeAfterDialog'));

/** How the album is arranged, remembered per device: by type (the categories), by case story (diagnosis, treatment steps, not linked yet) or by visit (start, each visit, final). */
type AlbumView = 'type' | 'story' | 'visit';
const VIEW_KEY = 'cc.photosView';
function readView(): AlbumView {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v === 'story' || v === 'visit' ? v : 'type';
  } catch {
    return 'type'; // no storage (a private window): the usual view
  }
}
function saveView(v: AlbumView): void {
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    /* the choice just does not outlive this screen */
  }
}

export function PhotosStep() {
  // Where photos can be dropped while one is dragged (the other categories' grids, headers and the chip bar); one per page.
  const [zones] = useState(() => new DropZones());
  // The diagnosis points (with their photos) are worked out ONCE for the whole album: the cards, the link dialog and the "By case story" view read them. With the
  // owner's connected-flow switch off there are no diagnosis photos (null).
  const cycleOn = useGlobalFeatures().cycle;
  const points = useDiagnosisPoints(cycleOn);
  return (
    <DiagnosisPointsContext.Provider value={cycleOn ? points : null}>
      <DropZonesContext.Provider value={zones}>
        <PhotosStepBody zones={zones} />
      </DropZonesContext.Provider>
    </DiagnosisPointsContext.Provider>
  );
}

function PhotosStepBody({ zones }: { zones: DropZones }) {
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
  // The photos the sorter was not sure about wait in their own group at the top (their category is only where they are filed meanwhile). "Don't use" shows nowhere else, so a photo there is never waiting.
  const waiting = useMemo(() => photos.filter((p) => p.unsure && p.category !== 'unused'), [photos]);
  const filed = useMemo(() => (waiting.length ? photos.filter((p) => !(p.unsure && p.category !== 'unused')) : photos), [photos, waiting]);
  const isTouch = useMediaQuery('(pointer: coarse)');
  const openLb = useLightbox((s) => s.open);
  // The diagnosis points were worked out once for the whole album (see PhotosStep); with the connected flow off there are none (null).
  const points = usePointsFromContext();
  const [view, setViewState] = useState<AlbumView>(readView);
  const setView = (v: AlbumView) => {
    setViewState(v);
    saveView(v);
  };
  const story = view === 'story' && photos.length > 0;
  const byVisit = view === 'visit' && photos.length > 0;
  useEffect(() => {
    if (story) void trackAlbumStoryView(useEditor.getState().c!);
  }, [story]);

  // (The sorter's engines are no longer started here: they load when the first photo is sorted and are made ready again only after an import ends, see photos/sorter/warm.ts.)
  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  /** What a screen reader hears after a photo was dropped on another category. */
  const [moveNote, setMoveNote] = useState('');
  const [editing, setEditing] = useState<PhotoRecord | null>(null);
  const [maker, setMaker] = useState<{ editing: PhotoRecord | null; leftId: string | null; rightId: string | null } | null>(null);
  // One calm line when the sorter could not work in this browser (it hides picture details, or its engine could not start); it only shows while photos wait in "Not sorted yet".
  const sorter = useSorterProblem();
  const lookAtSorter = sorter.look;
  const hasWaiting = waiting.length > 0;
  useEffect(() => {
    if (hasWaiting) void lookAtSorter(useEditor.getState().photos.filter((p) => p.unsure && p.category !== 'unused').length, useEditor.getState().photos.length);
  }, [hasWaiting, lookAtSorter]);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const ingest = async (files: FileList | File[] | null, fresh = false) => {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    const cur = useEditor.getState().c;
    if (!cur) return;
    const curCats = photoCategoriesFor(getSpecialty(cur.specialty));
    setProgress({ done: 0, total: list.length });
    // Where each photo sits in the treatment (start, during, final) is worked out from its camera date and the case; the editor knows whether every step is ticked.
    const spNow = getSpecialty(cur.specialty);
    const placeContext = placeContextOf(cur, { complete: stepDays(cur, spNow).complete });
    await addPhotos(cur.id, cur.specialty, curCats, list, (done, total) => setProgress({ done, total }), { placeContext, ...(fresh ? { fresh: true } : {}) });
    setProgress(null);
    await useEditor.getState().refreshPhotos();
    const now = useEditor.getState().photos;
    void lookAtSorter(now.filter((p) => p.unsure && p.category !== 'unused').length, now.length);
  };

  /** "Sort these photos": tries again for everything waiting in "Not sorted yet". */
  const sortAgain = async () => {
    const cur = useEditor.getState().c;
    if (!cur) return { sorted: 0, remaining: 0 };
    const r = await resortUnsorted(useEditor.getState().photos, cur.specialty, photoCategoriesFor(getSpecialty(cur.specialty)));
    await useEditor.getState().refreshPhotos();
    const now = useEditor.getState().photos;
    await lookAtSorter(now.filter((p) => p.unsure && p.category !== 'unused').length, now.length);
    return r;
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

  /**
   * A photo was dropped on another category (`hit.slot`: its place among that category's photos). It goes the way a change of category
   * always goes (`recategorize`, so the auto-sorter learns, with the same "learned" note), then the order is saved so it sits where it was
   * dropped. The page shows the move at once; a failure says so and the page is read from the database again.
   */
  const moveAway = async (id: string, hit: DropHit) => {
    const shown = photos.find((p) => p.id === id);
    if (!shown || shown.category === hit.category) return;
    const stored = storedPhotos.find((p) => p.id === id) ?? shown;
    void trackFeature('photo_drag_category', c.specialty); // a drop on another category's grid, header or chip
    const ids = moveToCategory(photos, id, hit.category, hit.slot);
    const place = new Map(ids.map((x, i) => [x, i]));
    const members = ids.filter((x) => (x === id ? hit.category : photos.find((p) => p.id === x)?.category) === hit.category);
    const label = cats.find((x) => x.id === hit.category)?.label ?? hit.category;
    useEditor.setState((s) => ({ photos: s.photos.map((p) => ({ ...p, category: p.id === id ? hit.category : p.category, order: place.get(p.id) ?? p.order })).sort((a, b) => a.order - b.order) }));
    try {
      await recategorize(stored, hit.category, c.specialty, cats);
      if (hit.category === 'unused') dropPointLinks(id); // "Don't use" shows nowhere: the photo leaves the diagnosis points
      await reorderPhotos(ids);
      if (stored.autoCategory && stored.autoCategory !== hit.category) toast(t('photos.learned', { cat: label }));
      setMoveNote(t('photos.movedTo', { cat: label, pos: members.indexOf(id) + 1, total: members.length }));
    } catch (e) {
      console.error('Could not move the photo to another category', e);
      toast(t('common.somethingFailed'), { tone: 'error' });
    } finally {
      await useEditor.getState().refreshPhotos();
    }
  };
  const moveAwayRef = useRef(moveAway);
  useEffect(() => {
    moveAwayRef.current = moveAway;
    zones.mover = (id, hit) => void moveAwayRef.current(id, hit);
  });

  const moveAll = async (list: PhotoRecord[], to: string) => {
    for (const p of list) {
      await recategorize(p, to, c.specialty, cats);
      if (to === 'unused') dropPointLinks(p.id);
    }
    await useEditor.getState().refreshPhotos();
  };

  const nonEmptyCats = cats.filter((cat) => filed.some((p) => p.category === cat.id));

  /** One photo of "Not sorted yet" was given a category (a tap on a chip): it leaves the group and the sorter learns from it. */
  const chooseOne = async (p: PhotoRecord, category: string) => {
    const stored = storedPhotos.find((x) => x.id === p.id) ?? p;
    try {
      await recategorize(stored, category, c.specialty, cats);
      setMoveNote(t('sorter.unsorted.chosen', { cat: cats.find((x) => x.id === category)?.label ?? category }));
    } catch (e) {
      console.error('Could not put the photo in a category', e);
      toast(t('common.somethingFailed'), { tone: 'error' });
    } finally {
      await useEditor.getState().refreshPhotos();
    }
  };
  const chooseOneRef = useRef(chooseOne);
  useEffect(() => {
    chooseOneRef.current = chooseOne;
  });
  const onChoose = useCallback((p: PhotoRecord, category: string) => void chooseOneRef.current(p, category), []);
  /** "All these are...": the whole group is given one category. */
  const chooseAll = async (list: PhotoRecord[], category: string) => {
    try {
      for (const p of list) await recategorize(storedPhotos.find((x) => x.id === p.id) ?? p, category, c.specialty, cats);
      setMoveNote(t('sorter.unsorted.chosen', { cat: cats.find((x) => x.id === category)?.label ?? category }));
    } catch (e) {
      console.error('Could not put the photos in a category', e);
      toast(t('common.somethingFailed'), { tone: 'error' });
    } finally {
      await useEditor.getState().refreshPhotos();
    }
  };
  /** The "hold and drag" hint is shown once, under the first category, whenever there is something to drag: two photos, or a photo and somewhere else to put it. */
  const hintCat = photos.length >= 2 || (photos.length >= 1 && cats.length > 1) ? nonEmptyCats[0]?.id : undefined;

  /** Scroll a photo's card into view and flash it, so the cover strip doubles as a table of contents. */
  const jumpTo = (id: string) => {
    const el = document.getElementById(`photo-${id}`);
    if (!el) return;
    el.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
    setFlashId(id);
    window.setTimeout(() => setFlashId((cur) => (cur === id ? null : cur)), 1400);
  };

  return (
    <div className="flex flex-col gap-6">
      <SectionTitle
        title={t('steps.photos')}
        subtitle={t('photos.subtitle')}
        aside={
          <div className="flex items-center gap-2">
            {plain.length >= 2 && (
              <Button variant="secondary" size="sm" icon={<Columns2 className="size-4" aria-hidden />} onClick={() => startMaker()}>
                {t('photoEditor.makeBeforeAfter')}
              </Button>
            )}
            <GuideButton id="photos" />
          </div>
        }
      />

      {photos.length > 0 && (
        <div className="-mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Segmented
            size="sm"
            value={view}
            onChange={setView}
            className="[&>button]:min-h-9"
            options={[
              { value: 'type' as const, label: t('pointPhotos.byType'), ariaLabel: `${t('pointPhotos.viewLabel')}: ${t('pointPhotos.byType')}` },
              { value: 'story' as const, label: t('pointPhotos.byStory'), ariaLabel: `${t('pointPhotos.viewLabel')}: ${t('pointPhotos.byStory')}` },
              { value: 'visit' as const, label: t('photoPhase.byVisit'), ariaLabel: `${t('pointPhotos.viewLabel')}: ${t('photoPhase.byVisit')}` },
            ]}
          />
          {story && <span className="text-[12.5px] text-ink-3">{t('pointPhotos.storyHint')}</span>}
          {byVisit && <span className="text-[12.5px] text-ink-3">{t('photoPhase.visitHint')}</span>}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_260px]">
        <div className="order-2 flex min-w-0 flex-col gap-6 xl:order-1">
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
                void ingest(e.target.files, true);
                e.target.value = '';
              }}
            />
          </div>

          {/* Photos with no camera date: asked once, for the whole batch. Then the before/after pairs the app matched by itself. */}
          {photos.length > 0 && <WhenBar photos={photos} />}
          {photos.length > 0 && <SuggestedPairs photos={photos} cats={cats} />}

          {/* The cover strip comes after the drop box: first the photos go in, then the dentist picks which ones lead the cover. */}
          {photos.length > 0 && <CoverStrip photos={photos} cats={cats} onJump={jumpTo} />}

          {/* "Not sorted yet" comes first in every arrangement (by type, by case story, by visit): it is a to-do, and its photos are left out of the views below until they are chosen. */}
            {waiting.length > 0 && sorter.problem && <SorterNotice problem={sorter.problem} onSort={sortAgain} />}
            {waiting.length > 0 && (
              <UnsortedGroup
                list={waiting.slice().sort((a, b) => a.order - b.order)}
                c={c}
                cats={cats}
                flashId={flashId}
                canPair={plain.length >= 2}
                onOpen={openPhoto}
                onEdit={startEdit}
                onEditPicture={setEditing}
                onBeforeAfter={startMaker}
                onChoose={onChoose}
                onChooseAll={(list, to) => void chooseAll(list, to)}
              />
            )}
          {photos.length === 0 ? (
            <EmptyState icon={<ImagePlus className="size-6" />} title={t('photos.empty')} body={t('photos.tips')} />
          ) : story ? (
            <PhotosByStory points={points} photos={filed} />
          ) : byVisit ? (
            <PhotosByVisit photos={filed} cats={cats} canPair={plain.length >= 2} onOpen={openPhoto} onEdit={startEdit} onEditPicture={setEditing} onBeforeAfter={startMaker} />
          ) : (
            <div className="flex flex-col gap-6">
              {nonEmptyCats.map((cat) => (
                <PhotoSection
                  key={cat.id}
                  cat={cat}
                  list={filed.filter((p) => p.category === cat.id).sort((a, b) => a.order - b.order)}
                  c={c}
                  cats={cats}
                  flashId={flashId}
                  canPair={plain.length >= 2}
                  showHint={cat.id === hintCat}
                  onOpen={openPhoto}
                  onEdit={startEdit}
                  onEditPicture={setEditing}
                  onBeforeAfter={startMaker}
                  onReorder={(category, from, to) => void reorderIn(category, from, to)}
                  onMoveAll={(list, to) => void moveAll(list, to)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Guided shot checklist: folded on a phone, always open from the xl width; counted per phase once photos have a place (see ShotChecklist). */}
        <div className="order-1 xl:order-2">
          <ShotChecklist photos={filed} cats={cats} />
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
      {/* After the grids' own live regions: a drop on another category is announced here (the grid it came from may be gone by then). */}
      <div className="sr-only" aria-live="polite">
        {moveNote}
      </div>
      <PhotoDropBar cats={cats} />
    </div>
  );
}
