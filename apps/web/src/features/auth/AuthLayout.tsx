import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FileDown, Languages, Moon, ShieldCheck, Sparkles, Sun, SunMoon } from 'lucide-react';
import { BrandLogo } from '@/ui/BrandLogo';
import { IconButton } from '@/ui/primitives';
import { setLang } from '@/i18n';
import { useTheme } from '@/app/stores';
import { useMediaQuery } from '@/lib/hooks';
import { LazyStory } from '@/features/howItWorks/LazyStory';
import { cx } from '@/ui/primitives';

/** Width at which the brand panel beside the form appears (Tailwind `lg`). */
const WIDE_QUERY = '(min-width: 64rem)';

/**
 * Frame for every sign-in screen. Large screens: a dark brand panel beside the form card. Phones: one column
 * with the logo on top. Language and theme switches live here because nobody can reach Settings before signing in.
 *
 * `story` (sign-in and sign-up only) adds the animated "How it works" loop: inside the brand panel on wide screens, as a compact strip
 * above the form card on narrower ones. It loads by itself after the form is up (see LazyStory), reserves its space so nothing shifts,
 * and comes AFTER the form in the page's order (tab order and reading order) while being drawn before it.
 */
export function AuthLayout({ children, story = false }: { children: ReactNode; story?: boolean }) {
  const { t, i18n } = useTranslation();
  const { mode, setMode } = useTheme();
  const wide = useMediaQuery(WIDE_QUERY);
  const nextMode = mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light';
  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : SunMoon;
  const points = [
    { icon: FileDown, text: t('auth.point1') },
    { icon: Languages, text: t('auth.point2') },
    { icon: ShieldCheck, text: t('auth.point3') },
  ];

  return (
    <div className="min-h-dvh bg-bg lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      {/* Form side */}
      <div className="relative flex min-h-dvh flex-col px-4 pb-10 pt-4 sm:px-8 lg:min-h-0">
        <div className="flex items-center justify-between lg:justify-end">
          <BrandLogo variant="full" className="h-11 w-auto lg:hidden" />
          <div className="flex items-center gap-1">
            <IconButton label={i18n.language === 'ar' ? 'English' : 'العربية'} className="!size-11" onClick={() => setLang(i18n.language === 'ar' ? 'en' : 'ar')}>
              <Languages className="size-5" />
            </IconButton>
            <IconButton label={t(`settings.${mode}`)} className="!size-11" onClick={() => setMode(nextMode)}>
              <ThemeIcon className="size-5" />
            </IconButton>
          </div>
        </div>
        <main className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center gap-2 pb-4 pt-2 sm:py-8">
          <div className={cx('rounded-[var(--radius)] border border-line bg-surface shadow-md sm:p-8', story ? 'p-5' : 'p-6')}>{children}</div>
          {/* Drawn above the card, but placed after it so the form is first for the keyboard and screen readers. */}
          {story && !wide && (
            <div className="order-first [@media(max-height:620px)]:hidden" data-testid="story-strip-slot">
              <LazyStory variant="strip" />
            </div>
          )}
        </main>
      </div>
      {/* Brand panel — large screens only */}
      <aside className="relative hidden flex-col justify-between gap-6 overflow-hidden bg-grad-hero p-10 text-white lg:order-first lg:flex xl:p-12">
        <BrandLogo variant="full" tone="onDark" className="h-16 w-auto self-start xl:h-20" />
        <div className="w-full max-w-md" style={story ? { maxWidth: 'min(28rem, max(15rem, calc((100dvh - 28rem) * 1.2857)))' } : undefined}>
          {!story && (
            <span className="mb-5 inline-grid size-12 place-items-center rounded-2xl bg-white/10 text-white">
              <Sparkles className="size-6" aria-hidden />
            </span>
          )}
          <p className={cx('font-bold leading-[1.2] tracking-[-0.02em]', story ? 'mb-5 text-[22px] [@media(max-height:820px)]:hidden xl:text-[26px]' : 'text-[30px]')}>{t('auth.brandTagline')}</p>
          {story && wide && <LazyStory variant="panel" />}
          <ul className={cx('mt-9 flex-col gap-5', story ? 'mt-7 hidden [@media(min-height:900px)]:flex' : 'flex')}>
            {points.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-start gap-3.5 text-[15px] leading-snug text-white">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/10 text-white">
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                <span className="pt-1.5">{text}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-[12.5px] text-white">{t('app.tagline')}</p>
      </aside>
    </div>
  );
}

/** Title + subtitle at the top of a form card. */
export function AuthHeading({ title, subtitle }: { title: ReactNode; subtitle?: ReactNode }) {
  return (
    <header className="mb-6">
      <h1 className="text-[26px] font-bold leading-tight tracking-[-0.02em] text-ink">{title}</h1>
      {subtitle && <p className="mt-1.5 text-[14.5px] leading-relaxed text-ink-3">{subtitle}</p>}
    </header>
  );
}
