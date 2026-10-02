import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as RDialog from '@radix-ui/react-dialog';
import * as Tabs from '@radix-ui/react-tabs';
import { Eye, Loader2, Maximize2, Redo2, RotateCcw, Undo2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { ANNOTATION_COLORS, ANNOTATION_TEXT_SIZES, ANNOTATION_WIDTHS, identityRecipe, type Annotation, type EditRecipe } from '@casecapture/shared';
import type { PhotoRecord } from '@/domain/types';
import { db } from '@/storage/db';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import { fullPhotosMessage } from '@/features/drive/photosMessage';
import { renderInBackground } from '@/features/photos/pipeline';
import { replacePhotoImage } from '@/features/photos/service';
import { trackFeature } from '@/features/sync/caseEvents';
import { Button, IconButton, cx } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { AdjustPanel, AnnotatePanel, CropPanel } from './EditorPanels';
import { EditorStage, MAX_ZOOM } from './EditorStage';
import { FULL_DIALOG_CLASS, FULL_DIALOG_OVERLAY_CLASS } from './fullDialog';
import type { EditorTab, Gestures, MarkTool, TextEdit } from './editorTypes';
import { canRedo, canUndo, commit, push, redo, showLive, startHistory, undo, type History } from './history';
import { isIdentityRecipe, newAnnotationId, recipesEqual, type AspectPreset } from './recipe';
import { useSourceImage } from './useSourceImage';

/**
 * The photo editor: crop & rotate, brightness & contrast, and marks (arrows, circles, a free pen, words). Non-destructive: the
 * untouched picture is kept (`orig`) and the edit is saved as a small recipe next to the rendered result (`blob`), so the dentist
 * can come back, change anything, or go back to the original. Saving never touches the reuse-guard fingerprint, so an edit never
 * costs a case.
 */

export interface EditorDialogProps {
  photo: PhotoRecord;
  /** For the anonymous usage count (the specialty word only). */
  specialty: string;
  onClose: () => void;
  /** The photo was saved (the caller reloads its list). */
  onSaved: () => void | Promise<void>;
}

type Load = { kind: 'loading'; done: number; total: number; waiting: boolean } | { kind: 'error'; message: string } | { kind: 'ready'; photo: PhotoRecord };

export default function EditorDialog({ photo, specialty, onClose, onSaved }: EditorDialogProps) {
  const { t } = useTranslation();
  const [load, setLoad] = useState<Load>(photo.pending ? { kind: 'loading', done: 0, total: 1, waiting: true } : { kind: 'ready', photo });
  const dirtyRef = useRef(false);
  const busyRef = useRef(false);
  const cancelText = useRef<() => boolean>(() => false);

  // A photo that is only a small preview (restored from Google Drive) is completed first, with the usual progress message.
  useEffect(() => {
    if (!photo.pending) {
      setLoad({ kind: 'ready', photo });
      return;
    }
    let alive = true;
    (async () => {
      try {
        await ensureFullPhotos(photo.caseId, { photoIds: [photo.id], onProgress: (done, total) => alive && setLoad({ kind: 'loading', done, total, waiting: true }) });
        const fresh = await db.photos.get(photo.id);
        if (!fresh || fresh.pending) throw new Error('not complete');
        if (alive) setLoad({ kind: 'ready', photo: fresh });
      } catch (e) {
        if (alive) setLoad({ kind: 'error', message: fullPhotosMessage(e, t) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [photo, t]);

  const requestClose = useCallback(async () => {
    if (busyRef.current) return;
    if (dirtyRef.current) {
      const ok = await confirmDialog({
        title: t('photoEditor.discardTitle'),
        body: t('photoEditor.discardBody'),
        confirmLabel: t('photoEditor.discard'),
        cancelLabel: t('photoEditor.keepEditing'),
        danger: true,
      });
      if (!ok) return;
    }
    onClose();
  }, [onClose, t]);

  return (
    <RDialog.Root open onOpenChange={(o) => !o && void requestClose()}>
      <RDialog.Portal>
        <RDialog.Overlay className={FULL_DIALOG_OVERLAY_CLASS} />
        <RDialog.Content
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            if (!cancelText.current()) void requestClose();
          }}
          // A stray tap outside must never throw away an edit session: only the buttons close it.
          onInteractOutside={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className={FULL_DIALOG_CLASS}
        >
          <RDialog.Description className="sr-only">{t('photoEditor.description')}</RDialog.Description>
          {load.kind === 'ready' ? (
            <EditorBody
              photo={load.photo}
              specialty={specialty}
              requestClose={requestClose}
              onDirty={(d) => void (dirtyRef.current = d)}
              onBusy={(b) => void (busyRef.current = b)}
              registerCancelText={(fn) => void (cancelText.current = fn)}
              onSaved={async () => {
                await onSaved();
                onClose();
              }}
            />
          ) : (
            <>
              <header className="flex items-center gap-2 border-b border-line px-3 py-2 safe-top">
                <RDialog.Title className="min-w-0 flex-1 truncate px-1 text-[16px] font-bold">{t('photoEditor.title')}</RDialog.Title>
                <Button onClick={() => void requestClose()}>{t('common.close')}</Button>
              </header>
              <div className="grid flex-1 place-items-center p-6 text-center" role="status">
                {load.kind === 'loading' ? (
                  <div className="flex flex-col items-center gap-3">
                    <Loader2 className="size-6 animate-spin text-accent-text" aria-hidden />
                    <p className="text-[14px] font-medium text-ink-2">{t('drive.photos.downloadingProgress', { done: Math.min(load.done + 1, load.total), total: load.total })}</p>
                  </div>
                ) : (
                  <p className="max-w-sm text-[14px] font-medium text-danger">{load.message}</p>
                )}
              </div>
            </>
          )}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

interface BodyProps {
  photo: PhotoRecord;
  specialty: string;
  requestClose: () => Promise<void>;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
  registerCancelText: (fn: () => boolean) => void;
  onSaved: () => Promise<void>;
}

function EditorBody({ photo, specialty, requestClose, onDirty, onBusy, registerCancelText, onSaved }: BodyProps) {
  const { t } = useTranslation();
  /** The untouched picture every edit starts from: the stored original, or (first edit) the picture the photo has now. */
  const source = photo.orig ?? photo.blob;
  const image = useSourceImage(source);
  const initial = useMemo<EditRecipe>(() => photo.edit ?? identityRecipe(), [photo.edit]);

  /* ---- the recipe and its undo steps ---- */
  const [hist, setHist] = useState<History<EditRecipe>>(() => startHistory(initial));
  const histRef = useRef(hist);
  const gestureBase = useRef<EditRecipe | null>(null);
  const apply = useCallback((f: (h: History<EditRecipe>) => History<EditRecipe>) => {
    histRef.current = f(histRef.current);
    setHist(histRef.current);
  }, []);
  const g = useMemo<Gestures>(
    () => ({
      live: (next) => {
        gestureBase.current ??= histRef.current.present;
        apply((h) => showLive(h, next));
      },
      end: () => {
        const base = gestureBase.current;
        gestureBase.current = null;
        if (base) apply((h) => commit(h, base, recipesEqual));
      },
      step: (next) => {
        gestureBase.current = null;
        apply((h) => push(h, next, recipesEqual));
      },
    }),
    [apply],
  );
  const recipe = hist.present;
  const dirty = !recipesEqual(recipe, initial);
  const identity = isIdentityRecipe(recipe);
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);

  /* ---- what is selected, drawn and typed ---- */
  const [tab, setTab] = useState<EditorTab>('crop');
  const [aspect, setAspect] = useState<AspectPreset>('free');
  const [showGrid, setShowGrid] = useState(false);
  const [tool, setTool] = useState<MarkTool>('arrow');
  const [color, setColor] = useState<string>(ANNOTATION_COLORS[0]);
  const [width, setWidth] = useState<number>(ANNOTATION_WIDTHS[1]);
  const [textSize, setTextSize] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Annotation | null>(null);
  const [textEdit, setTextEditState] = useState<TextEdit | null>(null);
  const textEditRef = useRef<TextEdit | null>(null);
  const setTextEdit = useCallback((v: TextEdit | null) => {
    textEditRef.current = v;
    setTextEditState(v);
  }, []);
  const [zoom, setZoom] = useState(1);
  const [comparing, setComparing] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    onBusy(saving);
  }, [saving, onBusy]);
  useEffect(() => {
    registerCancelText(() => {
      if (!textEditRef.current) return false;
      setTextEdit(null);
      return true;
    });
  }, [registerCancelText, setTextEdit]);

  const selected = selectedId ? (recipe.annotations.find((a) => a.id === selectedId) ?? null) : null;
  useEffect(() => {
    if (selectedId && !recipe.annotations.some((a) => a.id === selectedId)) setSelectedId(null);
  }, [recipe.annotations, selectedId]);

  const changeTab = (next: string) => {
    setTab(next as EditorTab);
    setZoom(1);
    setDraft(null);
    setTextEdit(null);
    setShowGrid(false);
  };

  const commitText = (value: string) => {
    const te = textEditRef.current;
    if (!te) return;
    setTextEdit(null);
    const text = value.replace(/\s+$/, '');
    if (te.id) {
      g.step({
        ...histRef.current.present,
        annotations: histRef.current.present.annotations.flatMap((a) => (a.id !== te.id ? [a] : text ? [{ ...a, text } as Annotation] : [])),
      });
    } else if (text) {
      const id = newAnnotationId();
      g.step({ ...histRef.current.present, annotations: [...histRef.current.present.annotations, { type: 'text', id, x: te.x, y: te.y, text, color: te.color, size: te.size }] });
      setSelectedId(id);
    }
  };
  const deleteSelected = () => {
    if (!selected) return;
    g.step({ ...recipe, annotations: recipe.annotations.filter((a) => a.id !== selected.id) });
    setSelectedId(null);
  };

  /* ---- buttons ---- */
  const askReset = async () => {
    const ok = await confirmDialog({ title: t('photoEditor.resetTitle'), body: t('photoEditor.resetBody'), confirmLabel: t('photoEditor.resetConfirm'), danger: true });
    if (!ok) return;
    setSelectedId(null);
    setTextEdit(null);
    setAspect('free');
    g.step(identityRecipe());
  };

  const save = async () => {
    if (saving || !dirty) return;
    setSaving(true);
    try {
      if (identity) {
        // Back to the original: its picture comes back byte for byte, and the stored original and recipe are let go.
        const r = await renderInBackground(source, identityRecipe());
        await replacePhotoImage(photo.id, r.blob, r.thumb, r.w, r.h, r.mime, null);
      } else {
        const r = await renderInBackground(source, recipe);
        await replacePhotoImage(photo.id, r.blob, r.thumb, r.w, r.h, r.mime, { orig: source, recipe });
      }
      void trackFeature('photo_edit', specialty);
      toast(t('photoEditor.saved'), { tone: 'ok' });
      onDirty(false);
      await onSaved();
    } catch (e) {
      console.error('Saving the edited photo failed', e);
      toast(t('photoEditor.saveFailed'), { tone: 'error' });
      setSaving(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    // Inside a text box the browser's own undo is for the words, not the picture.
    const el = e.target as HTMLElement;
    if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type !== 'range')) return;
    const k = e.key.toLowerCase();
    if (k === 'z') {
      e.preventDefault();
      apply((h) => (e.shiftKey ? redo(h) : undo(h)));
    } else if (k === 'y') {
      e.preventDefault();
      apply(redo);
    }
  };

  const zoomBy = (f: number) => setZoom((z) => Math.min(MAX_ZOOM, Math.max(1, z * f)));
  const busy = saving;
  const stageLabel = t('photoEditor.stage');

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <header className="flex items-center gap-1.5 border-b border-line px-2.5 py-2 safe-top sm:px-3">
        <Button onClick={() => void requestClose()} disabled={busy} icon={<X className="size-4 sm:hidden" aria-hidden />} className="!px-2.5 sm:!px-4" aria-label={t('common.cancel')}>
          <span className="hidden sm:inline">{t('common.cancel')}</span>
        </Button>
        <RDialog.Title className="min-w-0 flex-1 truncate px-1 text-[15px] font-bold tracking-[-0.01em] max-sm:sr-only sm:text-[17px]">{t('photoEditor.title')}</RDialog.Title>
        <span className="flex-1 sm:hidden" />
        <IconButton label={t('photoEditor.undo')} disabled={busy || !canUndo(hist)} onClick={() => apply(undo)}>
          <Undo2 className="size-[18px] rtl:-scale-x-100" aria-hidden />
        </IconButton>
        <IconButton label={t('photoEditor.redo')} disabled={busy || !canRedo(hist)} onClick={() => apply(redo)}>
          <Redo2 className="size-[18px] rtl:-scale-x-100" aria-hidden />
        </IconButton>
        <Button variant="primary" onClick={() => void save()} disabled={!dirty || image.status !== 'ready'} loading={saving}>
          {saving ? t('photoEditor.saving') : t('common.save')}
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* The picture: always a neutral dark, so colours and tones read the same in light and dark mode. */}
        <div className="flex min-h-0 flex-1 flex-col bg-stage text-on-stage">
          <div className="relative min-h-0 flex-1">
            {image.status === 'ready' && image.size ? (
              <EditorStage
                preview={image.preview}
                src={image.size}
                recipe={recipe}
                draft={draft}
                setDraft={setDraft}
                tab={tab}
                comparing={comparing}
                zoom={zoom}
                setZoom={setZoom}
                aspect={aspect}
                showGrid={showGrid}
                tool={tool}
                color={color}
                width={width}
                textSize={textSize}
                selectedId={selectedId}
                setSelectedId={setSelectedId}
                textEdit={textEdit}
                setTextEdit={setTextEdit}
                onTextCommit={commitText}
                g={g}
                disabled={busy}
                label={stageLabel}
              />
            ) : (
              <div className="grid size-full place-items-center p-6 text-center" role="status">
                {image.status === 'error' ? <p className="max-w-xs text-[14px] font-medium">{t('photoEditor.openFailed')}</p> : <Loader2 className="size-6 animate-spin" aria-label={t('photoEditor.preparing')} />}
              </div>
            )}
            {comparing && (
              <span role="status" className="pointer-events-none absolute start-3 top-3 rounded-full bg-black/70 px-3 py-1 text-[12.5px] font-semibold text-white">
                {t('photoEditor.showingOriginal')}
              </span>
            )}
            {saving && (
              <div role="status" className="absolute inset-0 z-30 grid place-items-center bg-black/55">
                <div className="flex items-center gap-3 rounded-xl bg-surface px-4 py-3 text-[14px] font-semibold text-ink shadow-lg">
                  <Loader2 className="size-5 animate-spin text-accent-text" aria-hidden />
                  {t('photoEditor.saving')}
                </div>
              </div>
            )}
          </div>

          {image.status === 'ready' && (
            <div role="toolbar" dir="ltr" aria-label={t('photoEditor.view')} className="mx-auto mb-2 flex items-center gap-0.5 rounded-full bg-white/10 p-1 text-white">
              <ToolbarButton label={t('photoEditor.zoomOut')} onClick={() => zoomBy(1 / 1.4)} disabled={zoom <= 1}>
                <ZoomOut className="size-[18px]" aria-hidden />
              </ToolbarButton>
              <span className="tnum min-w-11 text-center text-[12.5px] font-semibold" aria-live="polite">
                {Math.round(zoom * 100)}%
              </span>
              <ToolbarButton label={t('photoEditor.zoomIn')} onClick={() => zoomBy(1.4)} disabled={zoom >= MAX_ZOOM}>
                <ZoomIn className="size-[18px]" aria-hidden />
              </ToolbarButton>
              <ToolbarButton label={t('photoEditor.zoomFit')} onClick={() => setZoom(1)} disabled={zoom === 1}>
                <Maximize2 className="size-[17px]" aria-hidden />
              </ToolbarButton>
              <span className="mx-0.5 h-5 w-px bg-white/25" aria-hidden />
              <ToolbarButton label={t('photoEditor.compare')} disabled={identity || busy} pressed={comparing} holdable onHold={setComparing}>
                <Eye className="size-[18px]" aria-hidden />
              </ToolbarButton>
              <ToolbarButton label={t('photoEditor.reset')} onClick={() => void askReset()} disabled={busy || identity}>
                <RotateCcw className="size-[17px]" aria-hidden />
              </ToolbarButton>
            </div>
          )}
        </div>

        {/* The tools. */}
        <Tabs.Root value={tab} onValueChange={changeTab} className="flex max-h-[44dvh] min-h-0 shrink-0 flex-col border-t border-line bg-surface lg:max-h-none lg:w-[340px] lg:border-s lg:border-t-0">
          <Tabs.List aria-label={t('photoEditor.tools')} className="grid shrink-0 grid-cols-3 gap-1 border-b border-line p-1.5">
            {(['crop', 'adjust', 'annotate'] as const).map((id) => (
              <Tabs.Trigger
                key={id}
                value={id}
                disabled={busy}
                className="min-h-11 rounded-lg px-2 text-[13px] font-semibold text-ink-3 outline-none transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent data-[state=active]:bg-accent-soft data-[state=active]:text-accent-text"
              >
                {t(`photoEditor.tab.${id}`)}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <div key={tab} className="scroll-thin min-h-0 flex-1 overflow-y-auto p-4 safe-bottom">
            <Tabs.Content value="crop" className="outline-none">
              {image.size && <CropPanel recipe={recipe} src={image.size} g={g} disabled={busy} aspect={aspect} setAspect={setAspect} setShowGrid={setShowGrid} />}
            </Tabs.Content>
            <Tabs.Content value="adjust" className="outline-none">
              <AdjustPanel recipe={recipe} g={g} disabled={busy} />
            </Tabs.Content>
            <Tabs.Content value="annotate" className="outline-none">
              <AnnotatePanel
                recipe={recipe}
                g={g}
                disabled={busy}
                tool={tool}
                setTool={setTool}
                color={color}
                setColor={setColor}
                width={width}
                setWidth={setWidth}
                textSize={textSize}
                setTextSize={setTextSize}
                selected={selected}
                setSelectedId={(id) => {
                  setSelectedId(id);
                  const a = id ? recipe.annotations.find((x) => x.id === id) : null;
                  if (a) {
                    setColor(a.color);
                    if ('width' in a) setWidth(a.width);
                    if (a.type === 'text') setTextSize(Math.max(0, ANNOTATION_TEXT_SIZES.findIndex((s) => Math.abs(s - a.size) < 1e-9)));
                  }
                }}
                onDelete={deleteSelected}
              />
            </Tabs.Content>
          </div>
        </Tabs.Root>
      </div>
    </div>
  );
}

function ToolbarButton({
  label,
  onClick,
  disabled,
  children,
  pressed,
  holdable,
  onHold,
}: {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  pressed?: boolean;
  /** Active only while held down (pointer or Space/Enter). */
  holdable?: boolean;
  onHold?: (on: boolean) => void;
}) {
  const hold = holdable
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          onHold?.(true);
        },
        onPointerUp: () => onHold?.(false),
        onPointerCancel: () => onHold?.(false),
        onBlur: () => onHold?.(false),
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            onHold?.(true);
          }
        },
        onKeyUp: (e: React.KeyboardEvent) => {
          if (e.key === ' ' || e.key === 'Enter') onHold?.(false);
        },
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
      }
    : { onClick };
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={holdable ? !!pressed : undefined}
      disabled={disabled}
      {...hold}
      className={cx(
        'grid size-10 touch-none place-items-center rounded-full outline-none transition-colors hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white disabled:opacity-35 pointer-coarse:size-11',
        pressed && 'bg-white/25',
      )}
    >
      {children}
    </button>
  );
}
