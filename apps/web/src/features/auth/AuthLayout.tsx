import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FileDown, Languages, Moon, ShieldCheck, Sparkles, Sun, SunMoon } from 'lucide-react';
import { BrandLogo } from '@/ui/BrandLogo';
import { IconButton } from '@/ui/primitives';
import { setLang } from '@/i18n';
import { useTheme } from '@/app/stores';

/**
 * Frame for every sign-in screen. Large screens: a dark brand panel beside the form card. Phones: one column
 * with the logo on top. Language and theme switches live here because nobody can reach Settings before signing in.
 */
export function AuthLayout({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const { mode, setMode } = useTheme();
  const nextMode = mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light';
  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : SunMoon;
  const points = [
    { icon: FileDown, text: t('auth.point1') },
    { icon: Languages, text: t('auth.point2') },
    { icon: ShieldCheck, text: t('auth.point3') },
  ];

  return (
    <div className="min-h-dvh bg-bg lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      {/* Brand panel — large screens only */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-rail p-12 text-white lg:flex xl:p-16">
        <BrandLogo variant="full" tone="onDark" className="h-16 w-auto self-start xl:h-20" />
        <div className="max-w-md">
          <span className="mb-5 inline-grid size-12 place-items-center rounded-2xl bg-white/10 text-[#7fd9cf]">
            <Sparkles className="size-6" aria-hidden />
          </span>
          <p className="text-[30px] font-bold leading-[1.2] tracking-[-0.02em]">{t('auth.brandTagline')}</p>
          <ul className="mt-9 flex flex-col gap-5">
            {points.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-start gap-3.5 text-[15px] leading-snug text-rail-text">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/10 text-[#7fd9cf]">
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                <span className="pt-1.5">{text}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-[12.5px] text-rail-text">{t('app.tagline')}</p>
      </aside>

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
        <main className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center py-8">
          <div className="rounded-[var(--radius)] border border-line bg-surface p-6 shadow-md sm:p-8">{children}</div>
        </main>
      </div>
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
