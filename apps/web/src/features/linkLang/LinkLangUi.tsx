import { useLayoutEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import { applyLinkLang, langFromSearch, rememberLinkLang, restoreAppLang, wantedLinkLang, type LinkLang } from './linkLang';

/**
 * Wraps a link page: before the page draws anything, the app's words and the page's direction are put in the language the link opens in (see linkLang.ts), so nothing flashes in the dentist's
 * own language first; and when the page is left they go back. It draws nothing for the moment that takes.
 */
export function LinkLangGate({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const { search } = useLocation();
  useLayoutEffect(() => {
    let live = true;
    // (the router's address and the browser's are the same page; asking both only matters where a test or a frame keeps them apart)
    const want = langFromSearch(search) ?? wantedLinkLang(typeof window === 'undefined' ? '' : window.location.search);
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
 */
export function LinkLangSwitch({ lang, onChange, className, tone }: { lang: LinkLang; onChange: (lang: LinkLang) => void; className?: string; /** `bar`: on a bar with colours of its own (the clinic's bar): the words keep the bar's colour. */ tone?: 'bar' }) {
  const { t } = useTranslation();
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
        'inline-flex h-11 min-w-11 select-none items-center justify-center rounded-full px-2.5 text-[13px] font-semibold leading-none outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50',
        'transition-[background-color,color] duration-150 ease-out motion-reduce:transition-none',
        tone === 'bar' ? (lang === l ? 'bg-current/20' : 'opacity-75 hover:bg-current/10') : lang === l ? 'bg-accent text-on-accent' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
      )}
    >
      {label}
    </button>
  );
  return (
    <div role="group" aria-label={t('linkLang.label')} data-link-lang className={cx('inline-flex h-11 shrink-0 items-stretch rounded-full ring-1 ring-inset', tone === 'bar' ? 'ring-current/35' : 'ring-line', className)}>
      {one('en', 'EN', 'English')}
      {one('ar', 'العربية', 'العربية')}
    </div>
  );
}
