import { useLayoutEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import { applyLinkLang, langFromSearch, rememberLinkLang, restoreAppLang, wantedLinkLang, type LinkLang } from './linkLang';

/**
 * Wraps a link page: before the page draws anything, the app's words and the page's direction are put in the language the link opens in (see linkLang.ts), so nothing flashes in the dentist's
 * own language first; and when the page is left they go back. It draws nothing for the moment that takes.
 *
 * `forced`: the page has no language switch and always opens in this language, whatever the address (`?lang=`), this browser's saved choice or the visitor's browser says (the shared case, which is
 * read by dentists: it is English).
 */
export function LinkLangGate({ children, forced }: { children: ReactNode; forced?: LinkLang }) {
  const [ready, setReady] = useState(false);
  const { search } = useLocation();
  useLayoutEffect(() => {
    let live = true;
    // (the router's address and the browser's are the same page; asking both only matters where a test or a frame keeps them apart)
    const want = forced ?? langFromSearch(search) ?? wantedLinkLang(typeof window === 'undefined' ? '' : window.location.search);
    void applyLinkLang(want).then(() => live && setReady(true));
    return () => {
      live = false;
      restoreAppLang();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chosen once, when the page is opened: a later switch is the visitor's
  }, []);
  return ready ? <>{children}</> : null;
}

/** Change the language of a link page and remember the choice in this browser. */
export async function chooseLinkLang(lang: LinkLang): Promise<void> {
  rememberLinkLang(lang);
  await applyLinkLang(lang);
}

/**
 * The switch in the top bar of a link page: `EN | العربية`. Two buttons side by side (each 44 px high and at least 44 px wide), the current language marked, reachable and usable by keyboard, and the
 * same in a dark bar and a light one (it only uses the colour tokens). The labels are each language's own name, so a person who cannot read the page can still find theirs.
 *
 * On a screen too narrow for two buttons next to the bar's other buttons it becomes ONE button that says the other language ("العربية" on the English page, "EN" on the Arabic one): under 360 px
 * wide, or (`collapse="phone"`, for a bar that holds more) under 640 px. Only one of the two is on screen at a time.
 */
export function LinkLangSwitch({
  lang,
  onChange,
  className,
  tone,
  collapse = 'narrow',
  compact = false,
}: {
  lang: LinkLang;
  onChange: (lang: LinkLang) => void;
  className?: string;
  /** `bar`: on a bar with colours of its own (the clinic's bar): the words keep the bar's colour. */
  tone?: 'bar';
  /** `tablet`: one button under 768 px (the share page's bar, which holds more), two segments from there up. */
  collapse?: 'narrow' | 'phone' | 'tablet';
  /** The two segments are 36 px tall instead of 44 (the tap area stays 44 px high: it reaches beyond the drawn button), for a bar on a wide screen where a 44 px pill looks heavy. */
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const bar = tone === 'bar';
  const focus = 'outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50';
  const one = (l: LinkLang, label: string, name: string) => (
    <button
      key={l}
      type="button"
      lang={l}
      aria-pressed={lang === l}
      aria-label={name}
      title={name}
      data-testid={`link-lang-${l}`}
      onClick={() => lang !== l && onChange(l)}
      className={cx(
        'relative inline-flex min-w-11 select-none items-center justify-center rounded-full px-2.5 text-[13px] font-semibold leading-none',
        compact ? 'h-9 after:absolute after:inset-x-0 after:-inset-y-[4px] after:content-[""]' : 'h-11',
        focus,
        'transition-[background-color,color] duration-150 ease-out motion-reduce:transition-none',
        bar ? (lang === l ? 'bg-current/20' : 'opacity-75 hover:bg-current/10') : lang === l ? 'bg-accent text-on-accent' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
      )}
    >
      {label}
    </button>
  );
  const other: LinkLang = lang === 'en' ? 'ar' : 'en';
  const otherName = other === 'en' ? 'English' : 'العربية';
  return (
    <>
      <div
        role="group"
        aria-label={t('linkLang.label')}
        data-link-lang
        className={cx('inline-flex shrink-0 items-stretch rounded-full ring-1 ring-inset', compact ? 'h-9' : 'h-11', bar ? 'ring-current/35' : 'ring-line', collapse === 'tablet' ? 'max-md:hidden' : collapse === 'phone' ? 'max-sm:hidden' : 'max-[359px]:hidden', className)}
      >
        {one('en', 'EN', 'English')}
        {one('ar', 'العربية', 'العربية')}
      </div>
      <button
        type="button"
        lang={other}
        aria-label={otherName}
        title={otherName}
        data-testid="link-lang-toggle"
        data-link-lang-toggle
        onClick={() => onChange(other)}
        className={cx(
          'inline-flex h-11 min-w-11 shrink-0 select-none items-center justify-center rounded-full text-[13px] font-semibold leading-none ring-1 ring-inset',
          compact ? 'px-2' : 'px-2.5',
          focus,
          'transition-[background-color,color] duration-150 ease-out motion-reduce:transition-none',
          bar ? 'ring-current/35 hover:bg-current/10' : 'text-ink-2 ring-line hover:bg-surface-2 hover:text-ink',
          collapse === 'tablet' ? 'md:hidden' : collapse === 'phone' ? 'sm:hidden' : 'min-[360px]:hidden',
          className,
        )}
      >
        {other === 'en' ? 'EN' : 'العربية'}
      </button>
    </>
  );
}
