import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as RDialog from '@radix-ui/react-dialog';
import { ArrowLeftRight, Loader2, RotateCcw, X } from 'lucide-react';
import { defaultBeforeAfterLayout, type BeforeAfterLayout, type CompositeInfo } from '@casecapture/shared';
import type { PhotoRecord } from '@/domain/types';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { db } from '@/storage/db';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import { fullPhotosMessage } from '@/features/drive/photosMessage';
import { addCompositePhoto, updateCompositePhoto } from '@/features/photos/service';
import { trackFeature } from '@/features/sync/caseEvents';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { Button, Field, Input, Segmented, Switch, cx, inputCls } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { compositeGeometry, dragPan, paintComposite, renderComposite, zoomAbout } from './composite';
import { ensureFonts } from './draw';
import { FULL_DIALOG_CLASS, FULL_DIALOG_OVERLAY_CLASS } from './fullDialog';
import type { Size } from './recipe';
import { useSourceImage } from './useSourceImage';

/**
 * The before/after maker: two photos of the case become ONE new photo (side by side or one above the other), each half filled by its
 * photo, with a zoom and a drag to line the two up, an optional thin divider and optional labels. The new photo is an ordinary photo
 * of the case in the chosen category, placed right after the pair; it remembers its settings so the dentist can change it later.
 */

export interface BeforeAfterDialogProps {
  caseId: string;
  specialty: string;
  /** Every photo of the case. */
  photos: PhotoRecord[];
  cats: PhotoCategory[];
  /** A before/after photo being changed (its settings are loaded). */
  editing?: PhotoRecord | null;
  initialLeftId?: string | null;
  initialRightId?: string | null;
  /** Used when the dentist has chosen no category: normally the "after" photo's own. */
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export default function BeforeAfterDialog({ caseId, specialty, photos, cats, editing, initialLeftId, initialRightId, onClose, onSaved }: BeforeAfterDialogProps) {
  const { t } = useTranslation();
  // Made pictures are not offered as sources (they would be a picture of a picture).
  const candidates = useMemo(() => photos.filter((p) => !p.composite && p.id !== editing?.id).sort((a, b) => a.order - b.order), [photos, editing?.id]);

  const initial = useMemo(() => {
    const c = editing?.composite;
    const left = c?.leftId ?? initialLeftId ?? candidates[0]?.id ?? '';
    const right = c?.rightId ?? initialRightId ?? candidates.find((p) => p.id !== left)?.id ?? '';
    const layout: BeforeAfterLayout = c?.layout ?? defaultBeforeAfterLayout(t('photoEditor.ba.before'), t('photoEditor.ba.after'));
    const after = candidates.find((p) => p.id === right);
    const category = editing?.category ?? after?.category ?? cats[0]?.id ?? 'unused';
    return { left, right, layout, category };
    // The first values only: later changes are the dentist's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [leftId, setLeftId] = useState(initial.left);
  const [rightId, setRightId] = useState(initial.right);
  const [layout, setLayout] = useState<BeforeAfterLayout>(initial.layout);
  const [category, setCategory] = useState(initial.category);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const left = candidates.find((p) => p.id === leftId) ?? null;
  const right = candidates.find((p) => p.id === rightId) ?? null;
  const same = !!left && left.id === right?.id;
  const dirty = leftId !== initial.left || rightId !== initial.right || category !== initial.category || JSON.stringify(layout) !== JSON.stringify(initial.layout);

  const requestClose = useCallback(async () => {
    if (busy) return;
    if (dirty) {
      const ok = await confirmDialog({
        title: t('photoEditor.discardTitle'),
        body: t('photoEditor.ba.discardBody'),
        confirmLabel: t('photoEditor.discard'),
        cancelLabel: t('photoEditor.keepEditing'),
        danger: true,
      });
      if (!ok) return;
    }
    onClose();
  }, [busy, dirty, onClose, t]);

  const create = async () => {
    if (!left || !right || same || busy) return;
    setBusy(true);
    setError(null);
    try {
      // The full pictures are needed (photos restored from Google Drive start as small previews).
      try {
        await ensureFullPhotos(caseId, { photoIds: [left.id, right.id] });
      } catch (e) {
        setError(fullPhotosMessage(e, t));
        setBusy(false);
        return;
      }
      const [l, r] = await Promise.all([db.photos.get(left.id), db.photos.get(right.id)]);
      if (!l || !r) {
        setError(t('photoEditor.ba.gone'));
        setBusy(false);
        return;
      }
      const picture = await renderComposite(l.blob, r.blob, layout);
      const composite: CompositeInfo = { kind: 'beforeAfter', leftId: l.id, rightId: r.id, layout };
      if (editing) {
        await updateCompositePhoto(editing.id, { category, picture, composite });
      } else {
        const base = r.name.replace(/\.[^.]+$/, '') || 'photo';
        await addCompositePhoto({ caseId, category, name: `${base}-${t('photoEditor.ba.nameSuffix')}.jpg`, picture, composite });
      }
      void trackFeature('before_after', specialty);
      toast(t(editing ? 'photoEditor.ba.updated' : 'photoEditor.ba.created'), { tone: 'ok' });
      await onSaved();
      onClose();
    } catch (e) {
      console.error('Making the before/after picture failed', e);
      setError(t('photoEditor.ba.failed'));
      setBusy(false);
    }
  };

  const setSide = (which: 'left' | 'right', side: BeforeAfterLayout['left']) => setLayout((l) => ({ ...l, [which]: side }));
  const swap = () => {
    setLeftId(rightId);
    setRightId(leftId);
    // The zoom and position travel with their photo; the words stay where they are (the left one says "before").
    setLayout((l) => ({ ...l, left: l.right, right: l.left }));
  };

  return (
    <RDialog.Root open onOpenChange={(o) => !o && void requestClose()}>
      <RDialog.Portal>
        <RDialog.Overlay className={FULL_DIALOG_OVERLAY_CLASS} />
        <RDialog.Content
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            void requestClose();
          }}
          onInteractOutside={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className={FULL_DIALOG_CLASS}
        >
          <RDialog.Description className="sr-only">{t('photoEditor.ba.description')}</RDialog.Description>
          <header className="flex items-center gap-2 border-b border-line px-2.5 py-2 safe-top sm:px-3">
            <Button onClick={() => void requestClose()} disabled={busy} icon={<X className="size-4 sm:hidden" aria-hidden />} className="!px-2.5 sm:!px-4" aria-label={t('common.cancel')}>
              <span className="hidden sm:inline">{t('common.cancel')}</span>
            </Button>
            <RDialog.Title className="min-w-0 flex-1 truncate px-1 text-[15px] font-bold tracking-[-0.01em] sm:text-[17px]">
              {t(editing ? 'photoEditor.ba.titleEdit' : 'photoEditor.ba.title')}
            </RDialog.Title>
            <Button variant="primary" onClick={() => void create()} disabled={!left || !right || same || candidates.length < 2 || (!!editing && !dirty)} loading={busy}>
              {busy ? t('photoEditor.ba.creating') : t(editing ? 'photoEditor.ba.update' : 'photoEditor.ba.create')}
            </Button>
          </header>

          {candidates.length < 2 ? (
            <div className="grid flex-1 place-items-center p-6 text-center text-[14px] text-ink-2">{t('photoEditor.ba.need')}</div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
              <div className="relative min-h-0 flex-1 bg-stage text-on-stage">
                {left && right ? <CompositePreview left={left} right={right} layout={layout} setSide={setSide} busy={busy} /> : null}
                {busy && (
                  <div role="status" className="absolute inset-0 z-30 grid place-items-center bg-black/55">
                    <div className="flex items-center gap-3 rounded-xl bg-surface px-4 py-3 text-[14px] font-semibold text-ink shadow-lg">
                      <Loader2 className="size-5 animate-spin text-accent-text" aria-hidden />
                      {t('photoEditor.ba.creating')}
                    </div>
                  </div>
                )}
              </div>

              <div className="scroll-thin max-h-[46dvh] min-h-0 shrink-0 overflow-y-auto border-t border-line bg-surface p-4 safe-bottom lg:max-h-none lg:w-[360px] lg:border-s lg:border-t-0">
                <div className="flex flex-col gap-5">
                  {error && (
                    <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-[13px] font-medium text-danger">
                      {error}
                    </p>
                  )}
                  <div className="flex flex-col gap-3">
                    <PhotoPick id="ba-before" label={t('photoEditor.ba.pickBefore')} value={leftId} onChange={setLeftId} photos={candidates} cats={cats} disabled={busy} />
                    <Button variant="ghost" size="sm" icon={<ArrowLeftRight className="size-4" aria-hidden />} onClick={swap} disabled={busy} className="self-start">
                      {t('photoEditor.ba.swap')}
                    </Button>
                    <PhotoPick id="ba-after" label={t('photoEditor.ba.pickAfter')} value={rightId} onChange={setRightId} photos={candidates} cats={cats} disabled={busy} />
                    {same && (
                      <p role="alert" className="text-[12.5px] font-medium text-warn">
                        {t('photoEditor.ba.sameTitle')}
                      </p>
                    )}
                  </div>

                  <section className="flex flex-col gap-3">
                    <h3 className="text-[12px] font-bold uppercase tracking-wide text-ink-3">{t('photoEditor.ba.layout')}</h3>
                    <Segmented
                      size="sm"
                      value={layout.orientation}
                      onChange={(v) => setLayout((l) => ({ ...l, orientation: v }))}
                      options={[
                        { value: 'side', label: t('photoEditor.ba.side') },
                        { value: 'stacked', label: t('photoEditor.ba.stacked') },
                      ]}
                    />
                    <Switch id="ba-divider" checked={layout.divider} onChange={(v) => setLayout((l) => ({ ...l, divider: v }))} label={t('photoEditor.ba.divider')} />
                    <Switch id="ba-labels" checked={layout.showLabels} onChange={(v) => setLayout((l) => ({ ...l, showLabels: v }))} label={t('photoEditor.ba.showLabels')} />
                    {layout.showLabels && (
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                        <Field label={t('photoEditor.ba.beforeLabel')} htmlFor="ba-before-label">
                          <Input id="ba-before-label" dir="auto" maxLength={40} value={layout.beforeLabel} onChange={(e) => setLayout((l) => ({ ...l, beforeLabel: e.target.value }))} />
                        </Field>
                        <Field label={t('photoEditor.ba.afterLabel')} htmlFor="ba-after-label">
                          <Input id="ba-after-label" dir="auto" maxLength={40} value={layout.afterLabel} onChange={(e) => setLayout((l) => ({ ...l, afterLabel: e.target.value }))} />
                        </Field>
                      </div>
                    )}
                  </section>

                  <section className="flex flex-col gap-3">
                    <h3 className="text-[12px] font-bold uppercase tracking-wide text-ink-3">{t('photoEditor.ba.align')}</h3>
                    <p className="text-[12.5px] leading-snug text-ink-3">{t('photoEditor.ba.alignHint')}</p>
                    {(['left', 'right'] as const).map((which) => {
                      const label = which === 'left' ? t('photoEditor.ba.before') : t('photoEditor.ba.after');
                      return (
                        <div key={which} className="flex flex-col gap-1">
                          <label htmlFor={`ba-zoom-${which}`} className="text-[13px] font-semibold text-ink-2">
                            {t('photoEditor.ba.zoomOf', { which: label })}
                          </label>
                          <input
                            id={`ba-zoom-${which}`}
                            type="range"
                            dir="ltr"
                            min={1}
                            max={4}
                            step={0.05}
                            value={layout[which].zoom}
                            disabled={busy}
                            onChange={(e) => {
                              const z = Number(e.target.value);
                              const p = which === 'left' ? left : right;
                              if (!p) return;
                              const geo = compositeGeometry(left ? { w: left.w, h: left.h } : { w: 1, h: 1 }, right ? { w: right.w, h: right.h } : { w: 1, h: 1 }, layout);
                              const cell = geo.cells[which === 'left' ? 0 : 1];
                              setSide(which, zoomAbout(layout[which], { w: p.w, h: p.h }, { w: cell.w, h: cell.h }, z, 0.5, 0.5));
                            }}
                            className="h-11 w-full cursor-pointer accent-accent"
                          />
                        </div>
                      );
                    })}
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<RotateCcw className="size-4" aria-hidden />}
                      disabled={busy}
                      onClick={() => setLayout((l) => ({ ...l, left: { zoom: 1, panX: 0, panY: 0 }, right: { zoom: 1, panX: 0, panY: 0 } }))}
                      className="self-start"
                    >
                      {t('photoEditor.ba.resetAlign')}
                    </Button>
                  </section>

                  <Field label={t('photoEditor.ba.category')} htmlFor="ba-category">
                    <select id="ba-category" value={category} disabled={busy} onChange={(e) => setCategory(e.target.value)} className={cx(inputCls, 'h-11')}>
                      {cats.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              </div>
            </div>
          )}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

function PhotoPick({ id, label, value, onChange, photos, cats, disabled }: { id: string; label: string; value: string; onChange: (id: string) => void; photos: PhotoRecord[]; cats: PhotoCategory[]; disabled: boolean }) {
  const current = photos.find((p) => p.id === value);
  return (
    <div className="flex items-end gap-3">
      <Field label={label} htmlFor={id} className="min-w-0 flex-1">
        <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={cx(inputCls, 'h-11')}>
          {photos.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {cats.find((c) => c.id === p.category)?.label ?? p.category}
            </option>
          ))}
        </select>
      </Field>
      <span className="size-11 shrink-0 overflow-hidden rounded-lg bg-surface-2">
        {current && <img data-patient-photo src={thumbUrl(current)} alt="" className="size-full object-cover" />}
      </span>
    </div>
  );
}

/* ------------------------------ the live preview ------------------------------ */

function CompositePreview({ left, right, layout, setSide, busy }: { left: PhotoRecord; right: PhotoRecord; layout: BeforeAfterLayout; setSide: (w: 'left' | 'right', s: BeforeAfterLayout['left']) => void; busy: boolean }) {
  const { t } = useTranslation();
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  // The picture to paint from: the full photo, or its small preview while the full one is still in Google Drive.
  const li = useSourceImage(left.pending ? left.thumb : left.blob);
  const ri = useSourceImage(right.pending ? right.thumb : right.blob);
  const ls = useMemo<Size>(() => ({ w: left.w, h: left.h }), [left.w, left.h]);
  const rs = useMemo<Size>(() => ({ w: right.w, h: right.h }), [right.w, right.h]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const read = () => setBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    read();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', read);
      return () => window.removeEventListener('resize', read);
    }
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    void ensureFonts();
  }, []);

  const geo = useMemo(() => compositeGeometry(ls, rs, layout, Number.POSITIVE_INFINITY), [ls, rs, layout]);
  const aspect = geo.w / geo.h;
  const boxW = Math.max(40, (box.w || 800) - 28);
  const boxH = Math.max(40, (box.h || 600) - 28);
  let w = boxW;
  let h = w / aspect;
  if (h > boxH) {
    h = boxH;
    w = h * aspect;
  }
  const cssW = Math.round(w);
  const cssH = Math.round(h);
  const k = cssW / geo.w;
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const cw = Math.max(1, Math.round(cssW * dpr));
  const ch = Math.max(1, Math.round(cssH * dpr));
  const ready = li.status === 'ready' && ri.status === 'ready';

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !ready || !li.preview || !ri.preview) return;
    const id = requestAnimationFrame(() => {
      if (c.width !== cw) c.width = cw;
      if (c.height !== ch) c.height = ch;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      paintComposite(ctx, { left: li.preview!, leftSize: ls, right: ri.preview!, rightSize: rs }, layout, cw, ch);
    });
    return () => cancelAnimationFrame(id);
  }, [ready, li.preview, ri.preview, ls, rs, layout, cw, ch]);

  /* ---- dragging, pinching and wheel inside a half ---- */
  const cells = geo.cells;
  const whichAt = (clientX: number, clientY: number): 0 | 1 | null => {
    const r = stageRef.current?.getBoundingClientRect();
    if (!r) return null;
    const x = (clientX - r.left) / k;
    const y = (clientY - r.top) / k;
    if (x >= cells[0].x && x <= cells[0].x + cells[0].w && y >= cells[0].y && y <= cells[0].y + cells[0].h) return 0;
    if (x >= cells[1].x && x <= cells[1].x + cells[1].w && y >= cells[1].y && y <= cells[1].y + cells[1].h) return 1;
    return null;
  };
  const sideOf = (i: 0 | 1) => (i === 0 ? ('left' as const) : ('right' as const));
  const sizeOf = (i: 0 | 1) => (i === 0 ? ls : rs);
  const cellSize = (i: 0 | 1): Size => ({ w: cells[i].w, h: cells[i].h });

  const pts = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ which: 0 | 1; pinch: number | null; zoom: number } | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (busy) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const which = drag.current?.which ?? whichAt(e.clientX, e.clientY);
    if (which === null) return;
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      drag.current = { which, pinch: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), zoom: layoutRef.current[sideOf(which)].zoom };
    } else if (pts.current.size === 1) drag.current = { which, pinch: null, zoom: layoutRef.current[sideOf(which)].zoom };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prev = pts.current.get(e.pointerId);
    const d = drag.current;
    if (!prev || !d) return;
    const now = { x: e.clientX, y: e.clientY };
    pts.current.set(e.pointerId, now);
    const side = layoutRef.current[sideOf(d.which)];
    if (d.pinch !== null && pts.current.size >= 2) {
      const [a, b] = [...pts.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const r = stageRef.current!.getBoundingClientRect();
      const cell = cells[d.which];
      const fx = clamp(((a.x + b.x) / 2 - r.left) / k - cell.x, 0, cell.w) / cell.w;
      const fy = clamp(((a.y + b.y) / 2 - r.top) / k - cell.y, 0, cell.h) / cell.h;
      setSide(sideOf(d.which), zoomAbout(side, sizeOf(d.which), cellSize(d.which), d.zoom * (dist / d.pinch), fx, fy));
    } else if (pts.current.size === 1) {
      setSide(sideOf(d.which), dragPan(side, sizeOf(d.which), cellSize(d.which), (now.x - prev.x) / k, (now.y - prev.y) / k));
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size === 0) drag.current = null;
    else if (pts.current.size === 1 && drag.current) drag.current = { ...drag.current, pinch: null, zoom: layoutRef.current[sideOf(drag.current.which)].zoom };
  };

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const which = whichAtRef.current(e.clientX, e.clientY);
      if (which === null) return;
      e.preventDefault();
      const side = layoutRef.current[sideOf(which)];
      const r = stageRef.current!.getBoundingClientRect();
      const cell = geoRef.current.cells[which];
      const kk = kRef.current;
      const fx = clamp((e.clientX - r.left) / kk - cell.x, 0, cell.w) / cell.w;
      const fy = clamp((e.clientY - r.top) / kk - cell.y, 0, cell.h) / cell.h;
      const size = which === 0 ? lsRef.current : rsRef.current;
      setSideRef.current(sideOf(which), zoomAbout(side, size, { w: cell.w, h: cell.h }, side.zoom * Math.exp(-e.deltaY * 0.0016), fx, fy));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  const whichAtRef = useRef(whichAt);
  whichAtRef.current = whichAt;
  const geoRef = useRef(geo);
  geoRef.current = geo;
  const kRef = useRef(k);
  kRef.current = k;
  const lsRef = useRef(ls);
  lsRef.current = ls;
  const rsRef = useRef(rs);
  rsRef.current = rs;
  const setSideRef = useRef(setSide);
  setSideRef.current = setSide;

  const key = (i: 0 | 1) => (e: React.KeyboardEvent) => {
    const step = (e.shiftKey ? 0.1 : 0.03) * Math.min(cells[i].w, cells[i].h);
    const side = layout[sideOf(i)];
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setSide(sideOf(i), zoomAbout(side, sizeOf(i), cellSize(i), side.zoom + 0.1, 0.5, 0.5));
      return;
    } else if (e.key === '-') {
      e.preventDefault();
      setSide(sideOf(i), zoomAbout(side, sizeOf(i), cellSize(i), side.zoom - 0.1, 0.5, 0.5));
      return;
    } else return;
    e.preventDefault();
    setSide(sideOf(i), dragPan(side, sizeOf(i), cellSize(i), dx, dy));
  };

  const failed = li.status === 'error' || ri.status === 'error';
  return (
    <div ref={boxRef} className="absolute inset-0 flex p-3">
      {failed ? (
        <p className="m-auto max-w-xs text-center text-[14px] font-medium">{t('photoEditor.openFailed')}</p>
      ) : !ready ? (
        <Loader2 className="m-auto size-6 animate-spin" aria-label={t('photoEditor.ba.loading')} />
      ) : (
        <div
          ref={stageRef}
          role="group"
          aria-label={t('photoEditor.ba.preview')}
          data-testid="ba-stage"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          style={{ width: cssW, height: cssH }}
          className="relative m-auto shrink-0 cursor-grab touch-none select-none active:cursor-grabbing"
        >
          <canvas ref={canvasRef} className="block size-full" data-patient-photo aria-hidden />
          {([0, 1] as const).map((i) => (
            <div
              key={i}
              role="group"
              tabIndex={0}
              aria-label={t('photoEditor.ba.half', { which: i === 0 ? t('photoEditor.ba.before') : t('photoEditor.ba.after') })}
              onKeyDown={key(i)}
              style={{ left: cells[i].x * k, top: cells[i].y * k, width: cells[i].w * k, height: cells[i].h * k }}
              className="pointer-events-none absolute outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
            />
          ))}
        </div>
      )}
    </div>
  );
}

