import * as RDialog from '@radix-ui/react-dialog';
import * as RMenu from '@radix-ui/react-dropdown-menu';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { create } from 'zustand';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton, cx } from './primitives';

/* ---------------- Dialog / bottom sheet ---------------- */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const { t } = useTranslation();
  const w = { sm: 'sm:max-w-md', md: 'sm:max-w-xl', lg: 'sm:max-w-3xl', xl: 'sm:max-w-5xl' }[size];
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <RDialog.Portal forceMount>
            <RDialog.Overlay asChild forceMount>
              <motion.div
                className="fixed inset-0 z-[var(--z-modal)] bg-[rgb(8_12_18/0.55)] backdrop-blur-[2px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
              />
            </RDialog.Overlay>
            <RDialog.Content asChild forceMount>
              <motion.div
                className={cx(
                  'fixed z-[var(--z-modal)] flex max-h-[92dvh] w-full flex-col bg-surface shadow-lg outline-none',
                  'inset-x-0 bottom-0 rounded-t-2xl sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl',
                  w,
                )}
                initial={{ opacity: 0, y: 24 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 16 }}
                transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
              >
                <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-surface-3 sm:hidden" />
                <div className="flex items-start gap-3 px-5 pb-2 pt-4 sm:px-6 sm:pt-5">
                  <div className="min-w-0 flex-1">
                    <RDialog.Title className="text-[18px] font-bold tracking-[-0.01em] text-ink">{title}</RDialog.Title>
                    {description ? (
                      <RDialog.Description className="mt-1 text-[14px] leading-relaxed text-ink-3">{description}</RDialog.Description>
                    ) : (
                      <RDialog.Description className="sr-only">{typeof title === 'string' ? title : ''}</RDialog.Description>
                    )}
                  </div>
                  <RDialog.Close asChild>
                    <IconButton label={t('common.close')} size="sm" className="-me-2">
                      <X className="size-[18px]" />
                    </IconButton>
                  </RDialog.Close>
                </div>
                <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 pb-5 sm:px-6">{children}</div>
                {footer && <div className="safe-bottom flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3.5 sm:px-6">{footer}</div>}
              </motion.div>
            </RDialog.Content>
          </RDialog.Portal>
        )}
      </AnimatePresence>
    </RDialog.Root>
  );
}

/* ---------------- Confirm (promise-based) ---------------- */
interface ConfirmReq {
  title: string;
  body?: string;
  confirmLabel?: string;
  /** Words for the dismiss button (default "Cancel"): use something clearer when the action itself is a cancellation. */
  cancelLabel?: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}
const useConfirmStore = create<{ req: ConfirmReq | null; set: (r: ConfirmReq | null) => void }>((set) => ({ req: null, set: (req) => set({ req }) }));

export function confirmDialog(opts: Omit<ConfirmReq, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => useConfirmStore.getState().set({ ...opts, resolve }));
}

export function ConfirmHost() {
  const { t } = useTranslation();
  const req = useConfirmStore((s) => s.req);
  const set = useConfirmStore((s) => s.set);
  const close = (ok: boolean) => {
    req?.resolve(ok);
    set(null);
  };
  return (
    <Dialog
      open={!!req}
      onOpenChange={(o) => !o && close(false)}
      title={req?.title ?? ''}
      description={req?.body}
      size="sm"
      footer={
        <>
          <Button onClick={() => close(false)}>{req?.cancelLabel ?? t('common.cancel')}</Button>
          <Button variant={req?.danger ? 'danger' : 'primary'} onClick={() => close(true)} autoFocus>
            {req?.confirmLabel ?? t('common.confirm')}
          </Button>
        </>
      }
    />
  );
}

/* ---------------- Dropdown menu ---------------- */
export interface MenuItem {
  label: ReactNode;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
}
export function Menu({
  trigger,
  items,
  align = 'end',
  open,
  onOpenChange,
}: {
  trigger: ReactNode;
  items: MenuItem[];
  align?: 'start' | 'end';
  /** Optional control from outside (e.g. a long-press on a card opens its menu). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <RMenu.Root open={open} onOpenChange={onOpenChange}>
      <RMenu.Trigger asChild>{trigger}</RMenu.Trigger>
      <RMenu.Portal>
        <RMenu.Content
          align={align}
          sideOffset={6}
          className="z-[var(--z-popover)] min-w-52 rounded-xl border border-line bg-surface p-1.5 shadow-lg data-[state=open]:animate-[menu-in_140ms_ease-out]"
        >
          {items.map((it, i) => (
            <div key={i}>
              {it.separatorBefore && <RMenu.Separator className="my-1 h-px bg-line" />}
              <RMenu.Item
                disabled={it.disabled}
                onSelect={it.onSelect}
                className={cx(
                  'flex cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 py-2 text-[14px] font-medium outline-none',
                  'data-[highlighted]:bg-surface-2 data-[disabled]:opacity-40',
                  it.danger ? 'text-danger' : 'text-ink',
                )}
              >
                {it.icon && <span className="grid size-4 place-items-center text-ink-3 [&>svg]:size-4">{it.icon}</span>}
                {it.label}
              </RMenu.Item>
            </div>
          ))}
        </RMenu.Content>
      </RMenu.Portal>
    </RMenu.Root>
  );
}

/* ---------------- Toasts ---------------- */
interface Toast {
  id: number;
  msg: ReactNode;
  tone: 'default' | 'ok' | 'error';
  action?: { label: string; run: () => void };
}
const useToasts = create<{ list: Toast[]; push: (t: Omit<Toast, 'id'>) => void; drop: (id: number) => void }>((set, get) => ({
  list: [],
  push: (t) => {
    const id = Date.now() + Math.random();
    set({ list: [...get().list.slice(-2), { ...t, id }] });
    setTimeout(() => get().drop(id), t.action ? 6000 : 3200);
  },
  drop: (id) => set({ list: get().list.filter((x) => x.id !== id) }),
}));

export const toast = (msg: ReactNode, opts: { tone?: Toast['tone']; action?: Toast['action'] } = {}) =>
  useToasts.getState().push({ msg, tone: opts.tone ?? 'default', action: opts.action });

export function ToastHost() {
  const list = useToasts((s) => s.list);
  const drop = useToasts((s) => s.drop);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-[var(--z-toast)] flex flex-col items-center gap-2 px-4 lg:bottom-6">
      <AnimatePresence initial={false}>
        {list.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, transition: { duration: 0.12, ease: 'easeIn' } }}
            transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
            role="status"
            className={cx(
              'pointer-events-auto flex max-w-md items-center gap-3 rounded-xl px-4 py-3 text-[14px] font-medium shadow-lg',
              'bg-[#161c26] text-[#eef2f6] dark:bg-[#e9edf2] dark:text-[#141a22]',
            )}
          >
            {t.tone === 'ok' && <span className="size-2 shrink-0 rounded-full bg-[#34d399]" />}
            {t.tone === 'error' && <span className="size-2 shrink-0 rounded-full bg-[#f87171]" />}
            <span className="min-w-0">{t.msg}</span>
            {t.action && (
              <button
                type="button"
                className="ms-1 shrink-0 rounded-md px-2 py-1 text-[13px] font-bold text-[#5eead4] hover:bg-white/10 dark:text-[#0d7a70] dark:hover:bg-black/5"
                onClick={() => {
                  t.action!.run();
                  drop(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
