import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { AnimatePresence, motion } from 'motion/react';
import { useMotionMode } from '@/features/motion/motion';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Eye, EyeOff, Pencil, X } from 'lucide-react';

/** An extra button in the viewer's header for the photo on show: the viewer closes first, then `onSelect` runs (so a question it asks is never hidden behind the viewer). */
export interface LightboxAction {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  onSelect: () => void;
}

export interface LightboxItem {
  src: string;
  caption?: string;
  /** The untouched picture of an edited photo: offered as "Show original". */
  origSrc?: string;
  /** Opens the photo editor for this photo (the viewer closes first). */
  onEdit?: () => void;
  /** More buttons for this photo, before the edit button (take it off a finding, delete it...). */
  actions?: LightboxAction[];
  /** The picture itself could not be shown (its bytes cannot be read or decoded): the owner of the item swaps in something else. */
  onError?: () => void;
}

interface LB {
  items: LightboxItem[];
  index: number;
  open: (items: LB['items'], index?: number) => void;
  close: () => void;
  go: (d: number) => void;
}
export const useLightbox = create<LB>((set, get) => ({
  items: [],
  index: -1,
  open: (items, index = 0) => set({ items, index }),
  close: () => set({ index: -1 }),
  go: (d) => {
    const { items, index } = get();
    if (items.length) set({ index: (index + d + items.length) % items.length });
  },
}));

export function LightboxHost() {
  const { t } = useTranslation();
  const m = useMotionMode();
  const { items, index, close, go } = useLightbox();
  const open = index >= 0 && items[index];
  const [showOrig, setShowOrig] = useState(false);
  // Moving to another photo (or closing) always shows the edited picture again.
  useEffect(() => setShowOrig(false), [index, items]);
  useEffect(() => {
    if (!open) return;
    const rtl = document.documentElement.dir === 'rtl';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowRight') go(rtl ? -1 : 1);
      if (e.key === 'ArrowLeft') go(rtl ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close, go]);
  // Drawn at the end of the page, above everything: a photo opened from inside a window (the team page's "All photos", a sheet) must show over that window, not behind it.
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          data-lightbox
          className="pointer-events-auto fixed inset-0 z-[calc(var(--z-modal)_+_5)] flex flex-col bg-[rgb(6_9_14/0.94)]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: m.d(0.16) }}
          onClick={close}
          role="dialog"
          aria-modal="true"
        >
          <div className="flex items-center justify-between p-3 text-[13px] text-white/70">
            <span className="tnum min-w-0 flex-1 truncate">
              {index + 1} / {items.length}
              {items[index].caption ? ` · ${items[index].caption}` : ''}
            </span>
            <span className="flex shrink-0 items-center gap-1">
              {items[index].origSrc && (
                <button
                  type="button"
                  aria-pressed={showOrig}
                  title={showOrig ? t('photoEditor.showEdited') : t('photoEditor.showOriginal')}
                  className="flex h-11 min-w-11 items-center justify-center gap-2 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold text-white hover:bg-white/10"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowOrig((v) => !v);
                  }}
                >
                  {showOrig ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                  <span className="max-sm:sr-only">{showOrig ? t('photoEditor.showEdited') : t('photoEditor.showOriginal')}</span>
                </button>
              )}
              {items[index].actions?.map((a) => (
                <button
                  key={a.label}
                  type="button"
                  data-lightbox-action
                  title={a.label}
                  className={`flex h-11 min-w-11 items-center justify-center gap-2 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold ${a.danger ? 'bg-danger text-on-danger hover:opacity-90' : 'text-white hover:bg-white/10'}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    close();
                    a.onSelect();
                  }}
                >
                  {a.icon}
                  <span className="max-sm:sr-only">{a.label}</span>
                </button>
              ))}
              {items[index].onEdit && (
                <button
                  type="button"
                  title={t('photoEditor.edit')}
                  className="flex h-11 min-w-11 items-center justify-center gap-2 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold text-white hover:bg-white/10"
                  onClick={(e) => {
                    e.stopPropagation();
                    const edit = items[index]!.onEdit!;
                    close();
                    edit();
                  }}
                >
                  <Pencil className="size-4" aria-hidden />
                  <span className="max-sm:sr-only">{t('photoEditor.edit')}</span>
                </button>
              )}
              <button type="button" aria-label={t('common.close')} className="grid size-11 place-items-center rounded-full text-white hover:bg-white/10" onClick={close}>
                <X className="size-5" />
              </button>
            </span>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 pb-6">
            <motion.img
              key={showOrig && items[index].origSrc ? items[index].origSrc : items[index].src}
              src={showOrig && items[index].origSrc ? items[index].origSrc : items[index].src}
              alt=""
              data-patient-photo
              className="max-h-full max-w-full rounded-lg object-contain shadow-lg"
              initial={{ opacity: 0, scale: m.s(0.98) }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: m.d(0.16) }}
              onClick={(e) => e.stopPropagation()}
              onError={() => items[index]?.onError?.()}
            />
            {items.length > 1 && (
              <>
                <button type="button" aria-label={t('common.previous')} onClick={(e) => { e.stopPropagation(); go(-1); }} className="absolute start-3 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20">
                  <ChevronLeft className="size-5 rtl:rotate-180" />
                </button>
                <button type="button" aria-label={t('common.next')} onClick={(e) => { e.stopPropagation(); go(1); }} className="absolute end-3 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20">
                  <ChevronRight className="size-5 rtl:rotate-180" />
                </button>
              </>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
