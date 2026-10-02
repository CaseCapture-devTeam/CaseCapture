import { useEffect } from 'react';
import { create } from 'zustand';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

interface LB {
  items: { src: string; caption?: string }[];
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
  const { items, index, close, go } = useLightbox();
  const open = index >= 0 && items[index];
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
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="pointer-events-auto fixed inset-0 z-[var(--z-modal)] flex flex-col bg-[rgb(6_9_14/0.94)]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={close}
          role="dialog"
          aria-modal="true"
        >
          <div className="flex items-center justify-between p-3 text-[13px] text-white/70">
            <span className="tnum">
              {index + 1} / {items.length}
              {items[index].caption ? ` · ${items[index].caption}` : ''}
            </span>
            <button type="button" aria-label={t('common.close')} className="grid size-11 place-items-center rounded-full text-white hover:bg-white/10" onClick={close}>
              <X className="size-5" />
            </button>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 pb-6">
            <motion.img
              key={items[index].src}
              src={items[index].src}
              alt=""
              data-patient-photo
              className="max-h-full max-w-full rounded-lg object-contain shadow-lg"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.16 }}
              onClick={(e) => e.stopPropagation()}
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
    </AnimatePresence>
  );
}
