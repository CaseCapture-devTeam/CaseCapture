import * as RDialog from '@radix-ui/react-dialog';
import * as RMenu from '@radix-ui/react-dropdown-menu';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { create } from 'zustand';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Checkbox, IconButton, cx } from './primitives';
import { useMotionMode } from '@/features/motion/motion';

/* ---------------- Dialog / bottom sheet ---------------- */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md',
  actions,
  maxHeight = 'max-h-[92dvh]',
  sheet = false,
  onEscapeKeyDown,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Buttons in the header, before the close button (a sheet that steps through things, for example). */
  actions?: ReactNode;
  /** A Tailwind max-height class for the sheet (default: 92% of the screen). */
  maxHeight?: string;
  /** Stay a bottom sheet on every screen width (full width on a phone, centred and at most as wide as `size` allows on a tablet) instead of turning into a centred dialog from 640 px. */
  sheet?: boolean;
  /** Called when Escape is pressed: `preventDefault()` keeps the dialog open (something inside takes the key). */
  onEscapeKeyDown?: (e: KeyboardEvent) => void;
}) {
  const { t } = useTranslation();
  const m = useMotionMode();
  const w = sheet ? { sm: 'sm:max-w-[640px]', md: 'sm:max-w-xl', lg: 'sm:max-w-3xl', xl: 'sm:max-w-5xl' }[size] : { sm: 'sm:max-w-md', md: 'sm:max-w-xl', lg: 'sm:max-w-3xl', xl: 'sm:max-w-5xl' }[size];
  // Remember what had focus when the dialog opened (the button that opened it) and give focus back when it closes,
  // also for dialogs opened from a store (no Radix trigger) — otherwise keyboard focus falls to the page background.
  const opener = useRef<HTMLElement | null>(null);
  if (open && !opener.current && typeof document !== 'undefined') {
    const a = document.activeElement;
    if (a instanceof HTMLElement && a !== document.body) opener.current = a;
  }
  useEffect(() => {
    if (open) return;
    const el = opener.current;
    opener.current = null;
    if (!el || !el.isConnected) return;
    const a = document.activeElement;
    if (!a || a === document.body || a.closest('[role="dialog"]')) el.focus({ preventScroll: true });
  }, [open]);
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
                transition={{ duration: m.d(0.16) }}
              />
            </RDialog.Overlay>
            <RDialog.Content
              asChild
              forceMount
              // The photo viewer is drawn above every window (ui/Lightbox.tsx). While it is open it is part of this window for the dentist: a press in it,
              // or Escape (which closes the viewer), must not also close the window it was opened from.
              onInteractOutside={(e) => {
                if ((e.target as HTMLElement | null)?.closest?.('[data-lightbox]')) e.preventDefault();
              }}
              onEscapeKeyDown={(e) => {
                if (document.querySelector('[data-lightbox]')) e.preventDefault();
                onEscapeKeyDown?.(e);
              }}
              onCloseAutoFocus={(e) => {
                // We already returned focus to the opener; stop Radix sending it to the page background.
                e.preventDefault();
              }}
            >
              <motion.div
                className={cx(
                  'fixed z-[var(--z-modal)] flex w-full flex-col bg-surface shadow-lg outline-none',
                  maxHeight,
                  'inset-x-0 bottom-0 rounded-t-2xl',
                  sheet ? 'mx-auto' : 'sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl',
                  w,
                )}
                initial={{ opacity: 0, y: m.y(24) }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: m.y(16) }}
                transition={{ duration: m.d(0.2), ease: [0.2, 0.8, 0.2, 1] }}
              >
                <div className={cx('mx-auto mt-2 h-1 w-10 rounded-full bg-surface-3', !sheet && 'sm:hidden')} />
                <div className="flex items-start gap-3 px-5 pb-2 pt-4 sm:px-6 sm:pt-5">
                  <div className="min-w-0 flex-1">
                    <RDialog.Title className="text-[18px] font-bold tracking-[-0.01em] text-ink">{title}</RDialog.Title>
                    {description ? (
                      <RDialog.Description className="mt-1 text-[14px] leading-relaxed text-ink-3">{description}</RDialog.Description>
                    ) : (
                      <RDialog.Description className="sr-only">{typeof title === 'string' ? title : ''}</RDialog.Description>
                    )}
                  </div>
                  {actions}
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
  /** An extra choice shown as a checkbox (off at first); its state is given back with the answer. */
  option?: { label: string };
  resolve: (ok: boolean, checked?: boolean) => void;
}
/** Requests wait in a line: a second question never replaces (and silently drops) the first. */
const useConfirmStore = create<{ queue: ConfirmReq[]; push: (r: ConfirmReq) => void; shift: () => void }>((set) => ({
  queue: [],
  push: (r) => set((s) => ({ queue: [...s.queue, r] })),
  shift: () => set((s) => ({ queue: s.queue.slice(1) })),
}));

/** Drop every waiting question (each answers "no", so nobody keeps waiting): used when the dentist signs out. */
export function dismissAllConfirms(): void {
  const { queue } = useConfirmStore.getState();
  useConfirmStore.setState({ queue: [] });
  for (const r of queue) r.resolve(false);
}

export function confirmDialog(opts: Omit<ConfirmReq, 'resolve' | 'option'>): Promise<boolean> {
  return new Promise((resolve) => useConfirmStore.getState().push({ ...opts, resolve: (ok) => resolve(ok) }));
}

/** Like `confirmDialog`, with one extra choice (a checkbox, off at first): resolves with the answer and the box. */
export function confirmDialogWithOption(opts: Omit<ConfirmReq, 'resolve'>): Promise<{ ok: boolean; checked: boolean }> {
  return new Promise((resolve) => useConfirmStore.getState().push({ ...opts, resolve: (ok, checked) => resolve({ ok, checked: ok && checked === true }) }));
}

export function ConfirmHost() {
  const { t } = useTranslation();
  const req = useConfirmStore((s) => s.queue[0]) ?? null;
  const shift = useConfirmStore((s) => s.shift);
  const [checked, setChecked] = useState(false);
  // Every question starts with the box off.
  useEffect(() => setChecked(false), [req]);
  const close = (ok: boolean) => {
    req?.resolve(ok, checked);
    shift();
  };
  return (
    <Dialog
      open={!!req}
      onOpenChange={(o) => !o && close(false)}
      title={req?.title ?? ''}
      description={req?.body}
      size="sm"
      children={
        req?.option ? (
          <div className="pt-1">
            <Checkbox checked={checked} onChange={setChecked}>
              {req.option.label}
            </Checkbox>
          </div>
        ) : undefined
      }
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
  header,
  align = 'end',
  open,
  onOpenChange,
}: {
  trigger: ReactNode;
  items: MenuItem[];
  /** Optional non-interactive block above the items (who is signed in, say). Not a menu item: arrow keys skip it. */
  header?: ReactNode;
  align?: 'start' | 'end';
  /** Optional control from outside (e.g. a long-press on a card opens its menu). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const picked = useRef(false);
  /**
   * Run the chosen action one tick AFTER the menu has closed, so a confirm dialog (or any other dialog) never opens
   * while the menu is still closing and fighting it for focus. A failure is shown, not swallowed.
   */
  const choose = (run: () => unknown) => {
    picked.current = true;
    setTimeout(() => {
      Promise.resolve()
        .then(run)
        .catch((e: unknown) => {
          console.error('Menu action failed', e);
          toast(t('common.somethingFailed'), { tone: 'error' });
        });
    }, 0);
  };
  return (
    // Not modal: a modal menu locks the page (pointer-events: none on the body) and a clash with a dialog can leave it stuck.
    <RMenu.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <RMenu.Trigger asChild>{trigger}</RMenu.Trigger>
      <RMenu.Portal>
        <RMenu.Content
          align={align}
          sideOffset={6}
          onCloseAutoFocus={(e) => {
            // After a choice the next dialog owns the focus; do not pull it back to the ⋯ button.
            if (picked.current) {
              picked.current = false;
              e.preventDefault();
            }
          }}
          // above windows and sheets: a menu opened from inside one (the stage of a step in the tooth pop-up's sheet) must not open behind it
          className="z-[calc(var(--z-modal)_+_2)] min-w-52 rounded-xl border border-line bg-surface p-1.5 shadow-lg data-[state=open]:animate-[menu-in_140ms_ease-out]"
        >
          {header && <div className="px-2.5 pb-1.5 pt-1">{header}</div>}
          {header && <RMenu.Separator className="mb-1 h-px bg-line" />}
          {items.map((it, i) => (
            <div key={i}>
              {it.separatorBefore && <RMenu.Separator className="my-1 h-px bg-line" />}
              <RMenu.Item
                disabled={it.disabled}
                onSelect={() => choose(it.onSelect)}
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
  /** How long it stays (ms). Default: 3.2 s, or 6 s with an action. A longer message asks for longer. */
  duration?: number;
}
const useToasts = create<{ list: Toast[]; push: (t: Omit<Toast, 'id'>) => void; drop: (id: number) => void }>((set, get) => ({
  list: [],
  push: (t) => {
    const id = Date.now() + Math.random();
    set({ list: [...get().list.slice(-2), { ...t, id }] });
    setTimeout(() => get().drop(id), t.duration ?? (t.action ? 6000 : 3200));
  },
  drop: (id) => set({ list: get().list.filter((x) => x.id !== id) }),
}));

export const toast = (msg: ReactNode, opts: { tone?: Toast['tone']; action?: Toast['action']; duration?: number } = {}) =>
  useToasts.getState().push({ msg, tone: opts.tone ?? 'default', action: opts.action, duration: opts.duration });

export function ToastHost() {
  const m = useMotionMode();
  const list = useToasts((s) => s.list);
  const drop = useToasts((s) => s.drop);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-[var(--z-toast)] flex flex-col items-center gap-2 px-4 lg:bottom-6">
      <AnimatePresence initial={false}>
        {list.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: m.y(12), scale: m.s(0.98) }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: m.y(6), transition: { duration: m.d(0.12), ease: 'easeIn' } }}
            transition={{ duration: m.d(0.18), ease: [0.2, 0.8, 0.2, 1] }}
            role="status"
            className={cx(
              'pointer-events-auto flex max-w-md items-center gap-3 rounded-xl px-4 py-3 text-[14px] font-medium shadow-lg',
              'bg-toast text-on-toast',
            )}
          >
            {t.tone === 'ok' && <span className="size-2 shrink-0 rounded-full bg-toast-ok" />}
            {t.tone === 'error' && <span className="size-2 shrink-0 rounded-full bg-toast-error" />}
            <span className="min-w-0">{t.msg}</span>
            {t.action && (
              <button
                type="button"
                className="ms-1 shrink-0 rounded-md px-2 py-1 text-[13px] font-bold text-toast-action hover:bg-current/10"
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
