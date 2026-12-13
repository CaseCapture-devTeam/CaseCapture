import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import { ANNOTATION_TEXT_SIZES, type Annotation, type EditRecipe } from '@casecapture/shared';
import { useMediaQuery } from '@/lib/hooks';
import { cx } from '@/ui/primitives';
import { paintEdited } from './draw';
import type { EditorTab, Gestures, MarkTool, TextEdit } from './editorTypes';
import {
  CROP_HANDLES,
  aspectRatio,
  annotationAt,
  annotationBounds,
  frameSize,
  identityRecipe,
  moveCrop,
  newAnnotationId,
  resizeCrop,
  translateAnnotation,
  withGeometry,
  type AspectPreset,
  type CropHandle,
  type Size,
} from './recipe';

/**
 * The picture area of the editor: the live canvas, the crop handles, the marks being drawn or selected, zoom and pan. It owns no
 * edit state; every change goes out through `Gestures`.
 */

export const MAX_ZOOM = 6;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function useElementSize(ref: RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', read);
      return () => window.removeEventListener('resize', read);
    }
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

type Pt = { x: number; y: number };

/** One finger or mouse drag that reports where it is, normalised to the stage. */
function useDrag(stageRef: RefObject<HTMLElement | null>, h: { start?: () => void; move: (at: Pt, delta: Pt) => void; end?: () => void }) {
  const active = useRef<{ id: number; sx: number; sy: number } | null>(null);
  const finish = (e: ReactPointerEvent) => {
    if (!active.current || active.current.id !== e.pointerId) return;
    active.current = null;
    h.end?.();
  };
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      active.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY };
      h.start?.();
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const a = active.current;
      const r = stageRef.current?.getBoundingClientRect();
      if (!a || a.id !== e.pointerId || !r || r.width === 0) return;
      h.move({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }, { x: (e.clientX - a.sx) / r.width, y: (e.clientY - a.sy) / r.height });
    },
    onPointerUp: finish,
    onPointerCancel: finish,
  };
}

const ARROW_STEP = 0.01;

/** Arrow keys as a normalised step (Shift = five times as far). */
function keyStep(e: ReactKeyboardEvent): Pt | null {
  const k = e.shiftKey ? ARROW_STEP * 5 : ARROW_STEP;
  switch (e.key) {
    case 'ArrowLeft':
      return { x: -k, y: 0 };
    case 'ArrowRight':
      return { x: k, y: 0 };
    case 'ArrowUp':
      return { x: 0, y: -k };
    case 'ArrowDown':
      return { x: 0, y: k };
    default:
      return null;
  }
}

/* ------------------------------ crop ------------------------------ */

interface CropLayerProps {
  recipe: EditRecipe;
  src: Size;
  aspect: AspectPreset;
  showGrid: boolean;
  stageRef: RefObject<HTMLElement | null>;
  g: Gestures;
}

const HANDLE_POS: Record<CropHandle, [number, number]> = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
const HANDLE_CURSOR: Record<CropHandle, string> = { nw: 'cursor-nwse-resize', se: 'cursor-nwse-resize', ne: 'cursor-nesw-resize', sw: 'cursor-nesw-resize', n: 'cursor-ns-resize', s: 'cursor-ns-resize', e: 'cursor-ew-resize', w: 'cursor-ew-resize' };

function CropHandleButton({ handle, recipe, src, ratio, stageRef, g }: { handle: CropHandle; recipe: EditRecipe; src: Size; ratio: number | null; stageRef: RefObject<HTMLElement | null>; g: Gestures }) {
  const { t } = useTranslation();
  const frame = frameSize(src, recipe.rotate90);
  // The marks stay on the same part of the picture while the crop moves: every step is worked out from where the drag began.
  const base = useRef(recipe);
  const drag = useDrag(stageRef, {
    start: () => {
      base.current = recipe;
    },
    move: (_at, d) => {
      const next = resizeCrop(base.current.crop, handle, d.x, d.y, ratio, frame, recipe.straighten);
      g.live(withGeometry(base.current, src, (r) => void (r.crop = next)));
    },
    end: g.end,
  });
  const [px, py] = HANDLE_POS[handle];
  const c = recipe.crop;
  return (
    <button
      type="button"
      aria-label={t(`photoEditor.crop.handle.${handle}`)}
      {...drag}
      onKeyDown={(e) => {
        const s = keyStep(e);
        if (!s) return;
        e.preventDefault();
        // An arrow key moves the handle in that direction on screen.
        const next = resizeCrop(recipe.crop, handle, s.x, s.y, ratio, frame, recipe.straighten);
        g.live(withGeometry(recipe, src, (r) => void (r.crop = next)));
      }}
      onKeyUp={(e) => {
        if (keyStep(e)) g.end();
      }}
      style={{ left: `${(c.x + px * c.w) * 100}%`, top: `${(c.y + py * c.h) * 100}%` }}
      className={cx('pointer-events-auto absolute z-10 grid size-11 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center rounded-full outline-none', HANDLE_CURSOR[handle], 'group/handle')}
    >
      <span className="size-3.5 rounded-[3px] border border-black/50 bg-white shadow group-focus-visible/handle:ring-2 group-focus-visible/handle:ring-accent group-focus-visible/handle:ring-offset-2 group-focus-visible/handle:ring-offset-black" />
    </button>
  );
}

function CropLayer({ recipe, src, aspect, showGrid, stageRef, g }: CropLayerProps) {
  const { t } = useTranslation();
  const frame = frameSize(src, recipe.rotate90);
  const c = recipe.crop;
  const portrait = c.h * frame.h > c.w * frame.w;
  const ratio = aspectRatio(aspect, frame, portrait);
  const base = useRef(recipe);
  const move = useDrag(stageRef, {
    start: () => {
      base.current = recipe;
    },
    move: (_at, d) => {
      const next = moveCrop(base.current.crop, d.x, d.y, frame, recipe.straighten);
      g.live(withGeometry(base.current, src, (r) => void (r.crop = next)));
    },
    end: g.end,
  });
  const pct = (n: number) => `${n * 100}%`;
  return (
    <div className="pointer-events-none absolute inset-0">
      {/* Everything outside the crop is dimmed. */}
      <div className="absolute inset-x-0 top-0 bg-black/55" style={{ height: pct(c.y) }} />
      <div className="absolute inset-x-0 bottom-0 bg-black/55" style={{ height: pct(1 - c.y - c.h) }} />
      <div className="absolute start-0 bg-black/55" style={{ top: pct(c.y), height: pct(c.h), width: pct(c.x) }} />
      <div className="absolute end-0 bg-black/55" style={{ top: pct(c.y), height: pct(c.h), width: pct(1 - c.x - c.w) }} />
      {showGrid && (
        <div
          aria-hidden
          className="absolute inset-0 opacity-60"
          style={{
            backgroundImage: 'linear-gradient(to right, rgb(255 255 255 / 0.5) 1px, transparent 1px), linear-gradient(to bottom, rgb(255 255 255 / 0.5) 1px, transparent 1px)',
            backgroundSize: '12.5% 12.5%',
          }}
        />
      )}
      <div
        role="group"
        aria-label={t('photoEditor.crop.area')}
        tabIndex={0}
        {...move}
        onKeyDown={(e) => {
          const s = keyStep(e);
          if (!s) return;
          e.preventDefault();
          const next = moveCrop(recipe.crop, s.x, s.y, frame, recipe.straighten);
          g.live(withGeometry(recipe, src, (r) => void (r.crop = next)));
        }}
        onKeyUp={(e) => {
          if (keyStep(e)) g.end();
        }}
        className="pointer-events-auto absolute cursor-move touch-none border-2 border-white outline-none focus-visible:ring-2 focus-visible:ring-accent"
        style={{ left: pct(c.x), top: pct(c.y), width: pct(c.w), height: pct(c.h) }}
      >
        <span aria-hidden className="absolute inset-y-0 start-1/3 w-px bg-white/45" />
        <span aria-hidden className="absolute inset-y-0 start-2/3 w-px bg-white/45" />
        <span aria-hidden className="absolute inset-x-0 top-1/3 h-px bg-white/45" />
        <span aria-hidden className="absolute inset-x-0 top-2/3 h-px bg-white/45" />
      </div>
      {CROP_HANDLES.map((h) => (
        <CropHandleButton key={h} handle={h} recipe={recipe} src={src} ratio={ratio} stageRef={stageRef} g={g} />
      ))}
    </div>
  );
}

/* ------------------------------ marks ------------------------------ */

function MarkHandle({ at, label, stageRef, onStart, onMove, onEnd, cursor = 'cursor-pointer' }: { at: Pt; label: string; stageRef: RefObject<HTMLElement | null>; onStart: () => void; onMove: (p: Pt) => void; onEnd: () => void; cursor?: string }) {
  const drag = useDrag(stageRef, { start: onStart, move: (p) => onMove(p), end: onEnd });
  return (
    <button
      type="button"
      aria-label={label}
      {...drag}
      style={{ left: at.x, top: at.y }}
      className={cx('pointer-events-auto absolute z-10 grid size-11 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center rounded-full outline-none', cursor, 'group/handle')}
    >
      <span className="size-3.5 rounded-full border border-black/60 bg-white shadow group-focus-visible/handle:ring-2 group-focus-visible/handle:ring-accent" />
    </button>
  );
}

interface MarkLayerProps {
  recipe: EditRecipe;
  selected: Annotation | null;
  css: Size;
  stageRef: RefObject<HTMLElement | null>;
  g: Gestures;
  onDelete: () => void;
}

/** The box, the grab handles and the delete button of the selected mark. */
function MarkLayer({ recipe, selected, css, stageRef, g, onDelete }: MarkLayerProps) {
  const { t } = useTranslation();
  if (!selected) return null;
  const replace = (next: Annotation) => g.live({ ...recipe, annotations: recipe.annotations.map((a) => (a.id === next.id ? next : a)) });
  const b = annotationBounds(selected, css);
  const handles: { at: Pt; label: string; move: (p: Pt) => void }[] = [];
  if (selected.type === 'arrow') {
    handles.push({ at: { x: selected.from.x * css.w, y: selected.from.y * css.h }, label: t('photoEditor.mark.arrowStart'), move: (p) => replace({ ...selected, from: p }) });
    handles.push({ at: { x: selected.to.x * css.w, y: selected.to.y * css.h }, label: t('photoEditor.mark.arrowEnd'), move: (p) => replace({ ...selected, to: p }) });
  } else if (selected.type === 'ellipse') {
    const sized = (p: Pt) => replace({ ...selected, rx: Math.max(0.005, Math.abs(p.x - selected.cx)), ry: Math.max(0.005, Math.abs(p.y - selected.cy)) });
    handles.push({ at: { x: (selected.cx + selected.rx) * css.w, y: (selected.cy + selected.ry) * css.h }, label: t('photoEditor.mark.resize'), move: sized });
    handles.push({ at: { x: (selected.cx - selected.rx) * css.w, y: (selected.cy - selected.ry) * css.h }, label: t('photoEditor.mark.resize'), move: sized });
  }
  return (
    <div className="pointer-events-none absolute inset-0">
      <div
        aria-hidden
        className="absolute rounded-sm border-2 border-dashed border-white shadow-[0_0_0_1px_rgb(0_0_0/0.55)]"
        style={{ left: b.x, top: b.y, width: Math.max(8, b.w), height: Math.max(8, b.h) }}
      />
      {handles.map((h, i) => (
        <MarkHandle key={i} at={h.at} label={h.label} stageRef={stageRef} onStart={() => undefined} onMove={h.move} onEnd={g.end} />
      ))}
      <button
        type="button"
        aria-label={t('photoEditor.mark.delete')}
        title={t('photoEditor.mark.delete')}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onDelete}
        style={{ left: Math.min(css.w - 22, Math.max(22, b.x + b.w + 6)), top: Math.max(22, b.y - 6) }}
        className="pointer-events-auto absolute z-10 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-danger text-white shadow-md"
      >
        <Trash2 className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/* ------------------------------ the stage ------------------------------ */

export interface StageProps {
  preview: HTMLCanvasElement | null;
  src: Size;
  recipe: EditRecipe;
  draft: Annotation | null;
  setDraft: (a: Annotation | null) => void;
  tab: EditorTab;
  comparing: boolean;
  zoom: number;
  setZoom: (z: number) => void;
  aspect: AspectPreset;
  showGrid: boolean;
  tool: MarkTool;
  color: string;
  width: number;
  textSize: number;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  textEdit: TextEdit | null;
  setTextEdit: (t: TextEdit | null) => void;
  onTextCommit: (value: string) => void;
  g: Gestures;
  disabled: boolean;
  label: string;
}

type Drag =
  | { kind: 'pan' }
  | { kind: 'move'; id: string; start: Pt; orig: Annotation }
  | { kind: 'draw'; tool: 'arrow' | 'ellipse' | 'pen'; start: Pt; id: string; pts: [number, number][] }
  | { kind: 'text'; start: Pt; px: number; py: number }
  | { kind: 'pinch'; dist: number; zoom: number }
  | { kind: 'none' };

export function EditorStage(p: StageProps) {
  const { t } = useTranslation();
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const vp = useElementSize(viewportRef);
  const coarse = useMediaQuery('(pointer: coarse)');
  const frame = frameSize(p.src, p.recipe.rotate90);
  const crop = p.recipe.crop;

  /* ---- size on screen ---- */
  const aspect = p.comparing ? p.src.w / p.src.h : p.tab === 'crop' ? frame.w / frame.h : (crop.w * frame.w) / (crop.h * frame.h);
  // Room around the picture for the handles that sit on its edge.
  const boxW = Math.max(40, (vp.w || 800) - 52);
  const boxH = Math.max(40, (vp.h || 600) - 52);
  let fitW = boxW;
  let fitH = fitW / aspect;
  if (fitH > boxH) {
    fitH = boxH;
    fitW = fitH * aspect;
  }
  const cssW = Math.max(40, Math.round(fitW * p.zoom));
  const cssH = Math.max(40, Math.round(fitH * p.zoom));
  const css = useMemo<Size>(() => ({ w: cssW, h: cssH }), [cssW, cssH]);

  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const k = Math.min(1, 2400 / (Math.max(cssW, cssH) * dpr));
  const canvasW = Math.max(1, Math.round(cssW * dpr * k));
  const canvasH = Math.max(1, Math.round(cssH * dpr * k));

  const paintRecipe = useMemo(() => (p.draft ? { ...p.recipe, annotations: [...p.recipe.annotations, p.draft] } : p.recipe), [p.recipe, p.draft]);
  const skipMark = p.textEdit?.id ?? undefined;

  /* ---- painting (one repaint per frame, from a preview-sized copy) ---- */
  useEffect(() => {
    const c = canvasRef.current;
    const preview = p.preview;
    if (!c || !preview) return;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 16) as unknown as number;
    const caf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : (id: number) => window.clearTimeout(id);
    const id = raf(() => {
      if (c.width !== canvasW) c.width = canvasW;
      if (c.height !== canvasH) c.height = canvasH;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      if (p.comparing) paintEdited(ctx, preview, p.src, identityRecipe(), canvasW, canvasH);
      else paintEdited(ctx, preview, p.src, paintRecipe, canvasW, canvasH, { frameOnly: p.tab === 'crop', skipMark });
    });
    return () => caf(id);
  }, [p.preview, p.src, paintRecipe, p.tab, p.comparing, canvasW, canvasH, skipMark]);

  /* ---- zoom around a point, and pan ---- */
  const focus = useRef<{ u: number; v: number; cx: number; cy: number } | null>(null);
  const zoomAt = (z: number, clientX: number, clientY: number) => {
    const r = stageRef.current?.getBoundingClientRect();
    if (r && r.width > 0) focus.current = { u: (clientX - r.left) / r.width, v: (clientY - r.top) / r.height, cx: clientX, cy: clientY };
    p.setZoom(clamp(z, 1, MAX_ZOOM));
  };
  useLayoutEffect(() => {
    const f = focus.current;
    const vpEl = viewportRef.current;
    const st = stageRef.current;
    if (!f || !vpEl || !st) return;
    focus.current = null;
    const r = st.getBoundingClientRect();
    vpEl.scrollLeft += r.left + f.u * r.width - f.cx;
    vpEl.scrollTop += r.top + f.v * r.height - f.cy;
  }, [cssW, cssH]);
  const zoomRef = useRef(p.zoom);
  zoomRef.current = p.zoom;
  const zoomAtRef = useRef(zoomAt);
  zoomAtRef.current = zoomAt;
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAtRef.current(zoomRef.current * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016)), e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  /* ---- pointers ---- */
  const pts = useRef(new Map<number, Pt>());
  const drag = useRef<Drag>({ kind: 'none' });
  const space = useRef(false);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLButtonElement)) space.current = true;
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') space.current = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const norm = (e: { clientX: number; clientY: number }): Pt => {
    const r = stageRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const tol = coarse ? 16 : 9;
  const selected = p.selectedId ? (p.recipe.annotations.find((a) => a.id === p.selectedId) ?? null) : null;

  const beginMark = (e: ReactPointerEvent<HTMLDivElement>) => {
    const at = norm(e);
    if (p.tool === 'select') {
      const hit = annotationAt(p.recipe.annotations, css, at.x * css.w, at.y * css.h, tol);
      if (hit) {
        p.setSelectedId(hit.id ?? null);
        drag.current = { kind: 'move', id: hit.id!, start: at, orig: hit };
      } else {
        p.setSelectedId(null);
        drag.current = p.zoom > 1 ? { kind: 'pan' } : { kind: 'none' };
      }
      return;
    }
    if (p.tool === 'text') {
      drag.current = { kind: 'text', start: at, px: e.clientX, py: e.clientY };
      return;
    }
    p.setSelectedId(null);
    const id = newAnnotationId();
    drag.current = { kind: 'draw', tool: p.tool, start: at, id, pts: [[at.x, at.y]] };
    p.setDraft(draftFor(p.tool, id, at, at, [[at.x, at.y]]));
  };

  const draftFor = (tool: 'arrow' | 'ellipse' | 'pen', id: string, a: Pt, b: Pt, pen: [number, number][]): Annotation => {
    if (tool === 'arrow') return { type: 'arrow', id, from: a, to: b, color: p.color, width: p.width };
    if (tool === 'ellipse') return { type: 'ellipse', id, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, rx: Math.abs(b.x - a.x) / 2, ry: Math.abs(b.y - a.y) / 2, color: p.color, width: p.width };
    return { type: 'pen', id, points: pen.slice(0, 1500), color: p.color, width: p.width };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (p.disabled) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (pts.current.size === 2) {
      // A second finger: whatever the first one started is dropped, and the two fingers zoom and move the picture.
      if (drag.current.kind === 'draw') p.setDraft(null);
      if (drag.current.kind === 'move') p.g.end();
      const [a, b] = [...pts.current.values()] as [Pt, Pt];
      drag.current = { kind: 'pinch', dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), zoom: p.zoom };
      return;
    }
    if (pts.current.size > 2 || p.comparing) return;
    if ((e.pointerType === 'mouse' && e.button === 1) || space.current) {
      drag.current = { kind: 'pan' };
      e.preventDefault();
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (p.tab === 'annotate') beginMark(e);
    else drag.current = p.zoom > 1 ? { kind: 'pan' } : { kind: 'none' };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const prev = pts.current.get(e.pointerId);
    if (!prev) return;
    const now = { x: e.clientX, y: e.clientY };
    pts.current.set(e.pointerId, now);
    const d = drag.current;
    const vpEl = viewportRef.current;
    if (d.kind === 'pinch' && pts.current.size >= 2) {
      const [a, b] = [...pts.current.values()] as [Pt, Pt];
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      if (vpEl) {
        // The middle of the two fingers also drags the picture along.
        const other = [...pts.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
        if (other) {
          vpEl.scrollLeft -= (now.x - prev.x) / 2;
          vpEl.scrollTop -= (now.y - prev.y) / 2;
        }
      }
      zoomAt(d.zoom * (dist / d.dist), cx, cy);
      return;
    }
    if (pts.current.size !== 1) return;
    if (d.kind === 'pan' && vpEl) {
      vpEl.scrollLeft -= now.x - prev.x;
      vpEl.scrollTop -= now.y - prev.y;
    } else if (d.kind === 'move') {
      const at = norm(e);
      p.g.live({ ...p.recipe, annotations: p.recipe.annotations.map((a) => (a.id === d.id ? translateAnnotation(d.orig, at.x - d.start.x, at.y - d.start.y) : a)) });
    } else if (d.kind === 'draw') {
      const at = norm(e);
      if (d.tool === 'pen') {
        const last = d.pts[d.pts.length - 1]!;
        if (Math.hypot((at.x - last[0]) * css.w, (at.y - last[1]) * css.h) >= 2.5) d.pts.push([at.x, at.y]);
      }
      p.setDraft(draftFor(d.tool, d.id, d.start, at, d.pts));
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const had = pts.current.delete(e.pointerId);
    if (!had) return;
    const d = drag.current;
    if (d.kind === 'pinch') {
      if (pts.current.size < 2) drag.current = { kind: 'none' };
      return;
    }
    drag.current = { kind: 'none' };
    if (d.kind === 'move') {
      p.g.end();
    } else if (d.kind === 'draw') {
      const at = norm(e);
      const made = draftFor(d.tool, d.id, d.start, at, d.pts);
      p.setDraft(null);
      // A tap with the pen leaves a dot; an arrow or a circle needs a real drag.
      const bigEnough = d.tool === 'pen' || Math.hypot((at.x - d.start.x) * css.w, (at.y - d.start.y) * css.h) > 10;
      if (bigEnough) {
        p.g.step({ ...p.recipe, annotations: [...p.recipe.annotations, made] });
        p.setSelectedId(made.id ?? null);
      }
    } else if (d.kind === 'text') {
      if (Math.hypot(e.clientX - d.px, e.clientY - d.py) < 8) {
        const size = ANNOTATION_TEXT_SIZES[p.textSize] ?? ANNOTATION_TEXT_SIZES[1];
        p.setTextEdit({ id: null, x: clamp(d.start.x, 0, 0.95), y: clamp(d.start.y - size / 2, 0, 0.95), value: '', color: p.color, size });
      }
    }
  };
  const onPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    pts.current.delete(e.pointerId);
    const d = drag.current;
    drag.current = { kind: 'none' };
    if (d.kind === 'draw') p.setDraft(null);
    if (d.kind === 'move') p.g.end();
  };

  /* ---- keyboard on the picture ---- */
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (p.disabled || p.tab !== 'annotate' || p.textEdit) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
      e.preventDefault();
      deleteSelected();
      return;
    }
    if (e.key === 'Escape' && selected) {
      p.setSelectedId(null);
      return;
    }
    const s = keyStep(e);
    if (s && selected) {
      e.preventDefault();
      p.g.live({ ...p.recipe, annotations: p.recipe.annotations.map((a) => (a.id === selected.id ? translateAnnotation(a, s.x, s.y) : a)) });
      return;
    }
    if (e.key === 'Enter' && selected?.type === 'text') {
      e.preventDefault();
      editText(selected);
      return;
    }
    if (e.key === 'Enter' && p.tool !== 'select' && p.tool !== 'pen') {
      // Without a mouse: Enter puts a new mark in the middle (move it with the arrow keys).
      e.preventDefault();
      const id = newAnnotationId();
      if (p.tool === 'text') {
        const size = ANNOTATION_TEXT_SIZES[p.textSize] ?? ANNOTATION_TEXT_SIZES[1];
        p.setTextEdit({ id: null, x: 0.4, y: 0.45, value: '', color: p.color, size });
        return;
      }
      const made: Annotation =
        p.tool === 'arrow'
          ? { type: 'arrow', id, from: { x: 0.3, y: 0.5 }, to: { x: 0.65, y: 0.5 }, color: p.color, width: p.width }
          : { type: 'ellipse', id, cx: 0.5, cy: 0.5, rx: 0.15, ry: 0.15 * (css.w / css.h), color: p.color, width: p.width };
      p.g.step({ ...p.recipe, annotations: [...p.recipe.annotations, made] });
      p.setSelectedId(id);
    }
  };
  const onKeyUp = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (p.tab === 'annotate' && selected && keyStep(e)) p.g.end();
  };
  const editText = (a: Extract<Annotation, { type: 'text' }>) => p.setTextEdit({ id: a.id ?? null, x: a.x, y: a.y, value: a.text, color: a.color, size: a.size });
  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (p.disabled || p.tab !== 'annotate' || p.tool !== 'select') return;
    const at = norm(e);
    const hit = annotationAt(p.recipe.annotations, css, at.x * css.w, at.y * css.h, tol);
    if (hit?.type === 'text') editText(hit);
  };
  const deleteSelected = () => {
    if (!selected) return;
    p.g.step({ ...p.recipe, annotations: p.recipe.annotations.filter((a) => a.id !== selected.id) });
    p.setSelectedId(null);
  };

  /* ---- the text being typed ---- */
  const te = p.textEdit;
  const taRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (te) taRef.current?.focus();
  }, [te?.id, te === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const cursor = p.comparing ? 'default' : p.tab === 'annotate' ? (p.tool === 'select' ? 'default' : p.tool === 'text' ? 'text' : 'crosshair') : 'default';

  return (
    <div ref={viewportRef} className="scroll-thin absolute inset-0 flex overflow-auto p-6">
      <div
        ref={stageRef}
        role="group"
        aria-label={p.label}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onDoubleClick={onDoubleClick}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        data-testid="editor-stage"
        style={{ width: cssW, height: cssH, cursor }}
        className="relative m-auto shrink-0 touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <canvas ref={canvasRef} className="block size-full" data-patient-photo aria-hidden />
        {!p.comparing && p.tab === 'crop' && <CropLayer recipe={p.recipe} src={p.src} aspect={p.aspect} showGrid={p.showGrid} stageRef={stageRef} g={p.g} />}
        {!p.comparing && p.tab === 'annotate' && !te && <MarkLayer recipe={p.recipe} selected={selected} css={css} stageRef={stageRef} g={p.g} onDelete={deleteSelected} />}
        {te && (
          <textarea
            ref={taRef}
            value={te.value}
            dir="auto"
            rows={1}
            aria-label={t('photoEditor.mark.textLabel')}
            placeholder={t('photoEditor.mark.textPlaceholder')}
            onChange={(e) => p.setTextEdit({ ...te, value: e.target.value })}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                p.onTextCommit(te.value);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                p.setTextEdit(null);
              }
              e.stopPropagation();
            }}
            onBlur={() => p.onTextCommit(te.value)}
            style={{ left: `${te.x * 100}%`, top: `${te.y * 100}%`, fontSize: Math.max(14, te.size * Math.max(cssW, cssH)), color: te.color, minWidth: '8ch', maxWidth: `${(1 - te.x) * 100}%` }}
            className="absolute z-20 resize-none overflow-hidden rounded-md border border-white/70 bg-black/45 px-2 py-1 font-semibold leading-tight outline-none placeholder:text-white/60 focus:border-accent"
          />
        )}
      </div>
    </div>
  );
}
