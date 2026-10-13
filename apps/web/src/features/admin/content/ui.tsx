import { useEffect, type CSSProperties, type ReactNode, type SelectHTMLAttributes } from 'react';
import { Link, useLocation, type LinkProps } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CONTENT_ISSUE_CODES, type ContentIcon } from '@casecapture/shared';
import { Input, cx, inputCls } from '@/ui/primitives';
import { FieldBlock } from '@/ui/formField';
import { specialtyHue } from '@/ui/SpecialtyIcon';
import { CONTENT_ICON_COMPONENTS } from '@/features/content/icons';
import { issueKey } from './paths';

/** Small building blocks shared by the Content screens. */

/** The sentence for a problem code from the checker ("This appears twice in the same list."). */
export function issueText(t: (key: string) => string, code: string): string {
  return t(`console.content.issue.${issueKey((CONTENT_ISSUE_CODES as readonly string[]).includes(code) ? code : 'invalid_value')}`);
}

/** The red line under a field that breaks a rule. */
export function IssueLine({ code, id }: { code?: string; id?: string }) {
  const { t } = useTranslation();
  if (!code) return null;
  return (
    <p id={id} role="alert" className="text-[12.5px] font-medium text-danger">
      {issueText(t, code)}
    </p>
  );
}

/** A native drop-down styled like the other fields (a real <select>: best on phones and for screen readers). */
export function ContentSelect({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx(inputCls, 'h-11 cursor-pointer', className)} {...rest}>
      {children}
    </select>
  );
}

/** A text field with its label, a live character counter, the hint and the problem line. `path` links it to the checker. */
export function TextField({
  id,
  label,
  value,
  onChange,
  path,
  issues,
  maxLen,
  dir,
  hint,
  disabled,
  mono,
  placeholder,
  ariaLabel,
}: {
  id: string;
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  path?: string;
  issues?: Record<string, string>;
  maxLen?: number;
  dir?: 'ltr' | 'rtl';
  hint?: ReactNode;
  disabled?: boolean;
  mono?: boolean;
  placeholder?: string;
  ariaLabel?: string;
}) {
  const { t } = useTranslation();
  const code = path ? issues?.[path] : undefined;
  const near = maxLen !== undefined && value.length > maxLen * 0.8;
  return (
    <FieldBlock
      label={label}
      htmlFor={id}
      hint={hint}
      message={code ? issueText(t, code) : undefined}
      messageId={`${id}-issue`}
      status={maxLen !== undefined ? <span className={cx('text-[12px] tnum', value.length > maxLen ? 'font-bold text-danger' : near ? 'text-warn' : 'text-ink-3')}>{value.length}/{maxLen}</span> : undefined}
    >
      <Input
        id={id}
        data-path={path}
        value={value}
        dir={dir}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={!!code || undefined}
        aria-describedby={code ? `${id}-issue` : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={cx(dir === 'ltr' && 'rtl:text-right', mono && 'font-mono', code && '!border-danger')}
        autoComplete="off"
        spellCheck={false}
      />
    </FieldBlock>
  );
}

/** A specialty's icon in its own soft colour (the same colours the dentist's app uses). */
export function IconTile({ icon, id, size = 'md' }: { icon: ContentIcon | string; id: string; size?: 'sm' | 'md' | 'lg' }) {
  const Icon = (CONTENT_ICON_COMPONENTS as Record<string, (typeof CONTENT_ICON_COMPONENTS)[ContentIcon] | undefined>)[icon] ?? CONTENT_ICON_COMPONENTS.stethoscope;
  const dim = size === 'sm' ? 'size-8 rounded-lg [&>svg]:size-4' : size === 'lg' ? 'size-14 rounded-2xl [&>svg]:size-7' : 'size-11 rounded-xl [&>svg]:size-5';
  return (
    <span
      aria-hidden
      style={{ '--h': specialtyHue(id) } as CSSProperties}
      className={cx(
        'grid shrink-0 place-items-center',
        'bg-[hsl(var(--h)_75%_94%)] text-[hsl(var(--h)_62%_30%)]',
        'dark:bg-[hsl(var(--h)_35%_17%)] dark:text-[hsl(var(--h)_70%_72%)]',
        dim,
      )}
    >
      <Icon strokeWidth={2} />
    </span>
  );
}

/**
 * After a jump from the problems list (`navigate(to, { state: { focus: path } })`), scroll to the field with that
 * `data-path` and focus it. `ready` changes when the screen has drawn its fields (a tab was opened).
 */
export function useFocusFromLink(ready: unknown): void {
  const loc = useLocation();
  const target = (loc.state as { focus?: string } | null)?.focus;
  useEffect(() => {
    if (!target) return;
    const id = window.setTimeout(() => {
      const esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(target) : target.replace(/"/g, '\\"');
      const el = document.querySelector<HTMLElement>(`[data-path="${esc}"]`);
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      const focusable = el.matches('input,select,textarea,button') ? el : el.querySelector<HTMLElement>('input,select,textarea,button');
      focusable?.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(id);
  }, [target, ready]);
}

/** A link that looks like a button (a link, not a button, because it goes to another page). */
export function LinkButton({ variant = 'secondary', className, children, ...rest }: LinkProps & { variant?: 'primary' | 'secondary' }) {
  return (
    <Link
      className={cx(
        'inline-flex h-10 shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] px-4 text-sm font-semibold pointer-coarse:h-11',
        'transition-[background-color,border-color,color,transform] duration-150 ease-out active:translate-y-px',
        variant === 'primary' ? 'bg-accent text-on-accent shadow-sm hover:bg-accent-hover' : 'border border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2',
        className,
      )}
      {...rest}
    >
      {children}
    </Link>
  );
}
