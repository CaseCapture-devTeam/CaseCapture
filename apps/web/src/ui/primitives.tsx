import { createContext, forwardRef, useContext, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { clsx } from 'clsx';
import { Loader2 } from 'lucide-react';

export const cx = clsx;

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'soft';
type Size = 'sm' | 'md' | 'lg';

const variants: Record<Variant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-hover active:translate-y-px shadow-sm',
  secondary: 'bg-surface text-ink border border-line hover:border-line-strong hover:bg-surface-2 active:translate-y-px',
  ghost: 'text-ink-2 hover:bg-surface-2 hover:text-ink',
  soft: 'bg-accent-soft text-accent-text hover:brightness-95',
  danger: 'bg-danger text-white hover:brightness-110 active:translate-y-px',
};
const sizes: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-lg pointer-coarse:h-11',
  md: 'h-10 px-4 text-sm gap-2 rounded-[10px] pointer-coarse:h-11',
  lg: 'h-12 px-5 text-[15px] gap-2 rounded-xl',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cx(
        'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-semibold',
        'transition-[background-color,border-color,color,transform,filter] duration-150 ease-out',
        'disabled:pointer-events-none disabled:opacity-45',
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
});

export const IconButton = forwardRef<HTMLButtonElement, ButtonProps & { label: string }>(function IconButton(
  { label, className, size = 'md', variant = 'ghost', children, ...rest },
  ref,
) {
  // 32/40px with a mouse; 44px minimum on touch screens (the hit area is the button itself).
  const dim = size === 'sm' ? 'size-8 pointer-coarse:size-11' : size === 'lg' ? 'size-12' : 'size-10 pointer-coarse:size-11';
  return (
    <Button ref={ref} aria-label={label} title={label} variant={variant} size={size} className={cx('!px-0', dim, className)} {...rest}>
      {children}
    </Button>
  );
});

export function Card({ className, children, as: As = 'div', ...rest }: { className?: string; children: ReactNode; as?: 'div' | 'section' | 'article' } & Record<string, unknown>) {
  return (
    <As className={cx('rounded-[var(--radius)] border border-line bg-surface', className)} {...rest}>
      {children}
    </As>
  );
}

export const inputCls =
  'w-full rounded-[10px] border border-line bg-surface px-3.5 text-[15px] pointer-coarse:text-[16px] text-ink placeholder:text-ink-3 ' +
  'transition-[border-color,box-shadow] duration-150 hover:border-line-strong ' +
  'focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/20 disabled:opacity-50';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cx(inputCls, 'h-11', className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cx(inputCls, 'min-h-24 py-2.5 leading-relaxed', className)} {...rest} />;
});

export function Field({ label, hint, htmlFor, children, className, aside }: { label: ReactNode; hint?: ReactNode; htmlFor?: string; children: ReactNode; className?: string; aside?: ReactNode }) {
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="text-[13px] font-semibold text-ink-2">
          {label}
        </label>
        {aside}
      </div>
      {children}
      {hint && <p className="text-[12.5px] leading-snug text-ink-3">{hint}</p>}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, className, size = 'md' }: { value: T; options: { value: T; label: ReactNode; ariaLabel?: string }[]; onChange: (v: T) => void; className?: string; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <div role="radiogroup" className={cx('inline-flex flex-wrap gap-1 rounded-xl bg-surface-2 p-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          aria-label={o.ariaLabel}
          onClick={() => onChange(o.value)}
          className={cx(
            'rounded-[9px] font-semibold transition-[background-color,color,box-shadow] duration-150',
            size === 'sm' ? 'px-2.5 py-1 text-[12.5px] pointer-coarse:min-h-11 pointer-coarse:min-w-11' : size === 'lg' ? 'min-h-11 px-4 text-[14px]' : 'px-3.5 py-1.5 text-[13.5px] pointer-coarse:min-h-11',
            value === o.value ? 'bg-surface text-ink shadow-sm' : 'text-ink-3 hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({ tone = 'neutral', children, className }: { tone?: 'neutral' | 'accent' | 'warn' | 'danger' | 'ok'; children: ReactNode; className?: string }) {
  const tones = {
    neutral: 'bg-surface-2 text-ink-2',
    accent: 'bg-accent-soft text-accent-text',
    warn: 'bg-warn-soft text-warn',
    danger: 'bg-danger-soft text-danger',
    ok: 'bg-ok-soft text-ok',
  };
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold', tones[tone], className)}>{children}</span>;
}

export function Switch({ checked, onChange, label, id, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; id?: string; disabled?: boolean }) {
  return (
    <label htmlFor={id} className={cx('inline-flex select-none items-center gap-3', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx(
          'relative h-6 w-10 shrink-0 rounded-full transition-colors duration-150',
          // 44 px tap area on touch screens (an invisible frame around the 40x24 switch); the drawn size does not change.
          "pointer-coarse:after:absolute pointer-coarse:after:-inset-[10px] pointer-coarse:after:content-['']",
          checked ? 'bg-accent' : 'bg-surface-3',
        )}
      >
        <span className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-transform duration-150 ease-out start-0.5', checked && 'translate-x-4 rtl:-translate-x-4')} />
      </button>
      {label && <span className="text-[14.5px] font-medium text-ink">{label}</span>}
    </label>
  );
}

export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="inline-flex cursor-pointer select-none items-center gap-2.5 text-[14px] font-medium text-ink">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-[18px] rounded accent-[var(--accent)]" />
      {children}
    </label>
  );
}

export function EmptyState({ icon, title, body, action, className }: { icon?: ReactNode; title: ReactNode; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col items-center px-6 py-14 text-center', className)}>
      {icon && <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent-text">{icon}</div>}
      <h3 className="text-[17px] font-semibold text-ink">{title}</h3>
      {body && <p className="mt-1.5 max-w-sm text-[14px] leading-relaxed text-ink-3">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-ink-2">{children}</kbd>;
}

/**
 * What a layout puts at the end of every page header's title row on phones (the app shell puts the sync + bell cluster here, since
 * phones have no side rail). A context so `ui` never has to import from `features`; a page header outside such a layout (the owner
 * console has its own) gets nothing.
 */
const PageHeaderSlot = createContext<ReactNode>(null);
export const PageHeaderSlotProvider = PageHeaderSlot.Provider;

/**
 * A page's title, subtitle and actions. Below 768px the layout's slot (if any) sits at the end of the TITLE row, never next to the
 * actions; from 768px up it is not drawn.
 */
/** `titleClassName` replaces the size of the title (a card that carries the page's header, like the team case's, uses a smaller one). */
export function PageHeader({ title, subtitle, actions, className, titleClassName }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; className?: string; titleClassName?: string }) {
  const slot = useContext(PageHeaderSlot);
  return (
    <div className={cx('flex flex-wrap items-end justify-between gap-4', className)}>
      <div className={cx('min-w-0', slot && 'max-md:w-full')}>
        <div className="flex items-center justify-between gap-3">
          <h1 className={cx('min-w-0 break-words font-bold leading-tight tracking-[-0.02em] text-ink', titleClassName ?? 'text-[26px] sm:text-[30px]')}>{title}</h1>
          {slot && (
            <div data-testid="page-header-slot" className="shrink-0 md:hidden">
              {slot}
            </div>
          )}
        </div>
        {subtitle && <p className="mt-1 text-[14.5px] text-ink-3">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SectionTitle({ title, subtitle, aside }: { title: ReactNode; subtitle?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-[22px] font-bold leading-tight tracking-[-0.015em] text-ink">{title}</h2>
        {subtitle && <p className="mt-1 max-w-[68ch] text-[14px] leading-relaxed text-ink-3">{subtitle}</p>}
      </div>
      {aside}
    </div>
  );
}
