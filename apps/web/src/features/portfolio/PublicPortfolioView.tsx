import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Languages, MapPin, MessageCircle, Quote, ShieldCheck, Stethoscope, Images } from 'lucide-react';
import { formatPortfolioRating, type PortfolioLine, type PublicPortfolioCase, type PublicPortfolioResponse } from '@casecapture/shared';
import { BrandLogo } from '@/ui/BrandLogo';
import { Dialog } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import { CompareSlider } from './CompareSlider';
import { specialtyName } from './specialtyNames';

/**
 * The page a visitor sees: the dentist's name, a few lines about them, and the highlights of their finished cases (before / after with a slider, then a sheet with the plan
 * and what was done). Presentational on purpose: the real page, the owner's preview of it and the sample on Home all draw this. It reads nothing but the data it is given,
 * and imports nothing of the signed-in app (a test keeps it so).
 */

export type Lang = 'en' | 'ar';

export const lineText = (l: PortfolioLine, lang: Lang): string => (lang === 'ar' ? (l.ar ?? l.en ?? '') : (l.en ?? l.ar ?? ''));

/** "DR" for "Dr. Sara Hassan": the first letter of the first two words of the name, without the title. */
export function initialsOf(name: string): string {
  const words = name
    .replace(/^\s*(dr|doctor|prof)\.?\s+/i, '')
    .replace(/^\s*(د|دكتور|دكتورة|أ\.د)\.?\s+/, '')
    .split(/\s+/)
    .filter(Boolean);
  const letters = words.slice(0, 2).map((w) => [...w][0] ?? '');
  return (letters.join('') || '·').toUpperCase();
}

/** "Oct 2026" / "أكتوبر ٢٠٢٦" from `YYYY-MM`, in the page language. */
export function monthLabel(month: string, lang: Lang): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export const whatsappLink = (number: string): string => `https://wa.me/${number.replace(/\D/g, '')}`;

function Lines({ title, lines, lang }: { title: string; lines: readonly PortfolioLine[]; lang: Lang }) {
  if (lines.length === 0) return null;
  return (
    <section className="mt-4">
      <h3 className="m-0 text-[13px] font-bold uppercase tracking-wide text-ink-3">{title}</h3>
      <ul className="m-0 mt-1.5 list-none space-y-1.5 p-0">
        {lines.map((l, i) => (
          <li key={i} dir="auto" className="flex gap-2 text-[14.5px] leading-snug text-ink">
            <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
            <span className="min-w-0">{lineText(l, lang)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CaseSheet({ c, open, onOpenChange, pic, lang }: { c: PublicPortfolioCase | null; open: boolean; onOpenChange: (o: boolean) => void; pic: (key: string) => string; lang: Lang }) {
  const { t } = useTranslation();
  if (!c) return null;
  const before = c.pictures.find((p) => p.role === 'before');
  const after = c.pictures.find((p) => p.role === 'after');
  const others = c.pictures.filter((p) => p.role === 'other');
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={c.title} description={dotted(specialtyName(c.specialty, lang), monthLabel(c.month, lang))} sheet size="sm">
      <div data-testid="portfolio-case-sheet">
        {before && after && <CompareSlider before={pic(before.key)} after={pic(after.key)} beforeLabel={t('portfolio.pubBefore')} afterLabel={t('portfolio.pubAfter')} label={t('portfolio.pubSlider')} className="rounded-xl" />}
        <Lines title={t('portfolio.pubPlan')} lines={c.plan} lang={lang} />
        <Lines title={t('portfolio.pubDone')} lines={c.done} lang={lang} />
        {others.length > 0 && (
          <section className="mt-4">
            <h3 className="m-0 text-[13px] font-bold uppercase tracking-wide text-ink-3">{t('portfolio.pubMore')}</h3>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {others.map((p) => (
                <img key={p.key} src={pic(p.key)} alt="" loading="lazy" className="aspect-[4/3] w-full rounded-lg bg-surface-3 object-cover" />
              ))}
            </div>
          </section>
        )}
      </div>
    </Dialog>
  );
}

const dotted = (...parts: (string | null | undefined)[]): string => parts.filter(Boolean).join(' · ');

function CaseCard({ c, pic, lang, onOpen }: { c: PublicPortfolioCase; pic: (key: string) => string; lang: Lang; onOpen: () => void }) {
  const { t } = useTranslation();
  const before = c.pictures.find((p) => p.role === 'before');
  const after = c.pictures.find((p) => p.role === 'after');
  const first = c.pictures[0];
  const sp = specialtyName(c.specialty, lang);
  return (
    <article className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm" data-testid="portfolio-case">
      {before && after ? (
        <CompareSlider before={pic(before.key)} after={pic(after.key)} beforeLabel={t('portfolio.pubBefore')} afterLabel={t('portfolio.pubAfter')} label={t('portfolio.pubSlider')} />
      ) : first ? (
        <img src={pic(first.key)} alt="" loading="lazy" className="aspect-[4/3] w-full bg-surface-3 object-cover" />
      ) : null}
      <button
        type="button"
        onClick={onOpen}
        aria-label={t('portfolio.pubOpenCase', { title: c.title })}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-start outline-none transition-colors hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-accent/60"
      >
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate text-[16px] font-bold text-ink">
            {c.title}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            {sp && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[12px] font-semibold text-accent-text">{sp}</span>}
            <span className="text-[12.5px] text-ink-3">{monthLabel(c.month, lang)}</span>
          </span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-ink-3 rtl:rotate-180" aria-hidden />
      </button>
    </article>
  );
}

export interface PublicPortfolioViewProps {
  data: PublicPortfolioResponse;
  pic: (key: string) => string;
  lang: Lang;
  /** Left out in the preview on Home: no sign-up bar, no report link, no language button. */
  chrome?: { onLang: () => void; onReport: () => void } | null;
  /** The sign-up address (with the source word). */
  signupHref?: string;
  loginHref?: string;
  className?: string;
  /** What goes between the page and its footer (the report form's host). */
  children?: ReactNode;
}

export function PublicPortfolioView({ data, pic, lang, chrome = null, signupHref = '/register?src=portfolio', loginHref = '/login', className, children }: PublicPortfolioViewProps) {
  const { t } = useTranslation();
  const [openId, setOpenId] = useState<string | null>(null);
  const open = data.cases.find((c) => c.id === openId) ?? null;
  const sp = specialtyName(data.specialty, lang);
  return (
    <div className={cx('min-h-full bg-bg text-ink', className)} data-testid="portfolio-public">
      <header className="sticky top-0 z-10 flex min-h-14 items-center gap-2 border-b border-line bg-surface px-4">
        <BrandLogo variant="full" className="h-6 w-auto min-w-0 shrink" />
        <span className="flex-1" />
        {chrome && (
          <>
            <button type="button" onClick={chrome.onLang} aria-label={t('portfolio.language')} title={t('portfolio.language')} className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-2 text-[13.5px] font-semibold text-ink-2 hover:bg-surface-2 sm:px-2.5" data-testid="portfolio-lang">
              <Languages className="size-5" aria-hidden />
              <span className="hidden sm:inline">{t('portfolio.language')}</span>
            </button>
            <a href={loginHref} className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-2 text-[13.5px] font-semibold text-ink-2 hover:bg-surface-2 sm:px-2.5">
              {t('portfolio.pubLogin')}
            </a>
            <a href={signupHref} className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg bg-accent px-3.5 text-[13.5px] font-semibold text-on-accent hover:bg-accent-hover">
              {t('portfolio.pubStart')}
            </a>
          </>
        )}
      </header>

      <main className="mx-auto w-full max-w-4xl px-4 pb-10 pt-6 sm:px-6">
        <div className="flex items-start gap-4">
          <span className="grid size-16 shrink-0 place-items-center rounded-full bg-accent text-[22px] font-bold text-on-accent" aria-hidden>
            {initialsOf(data.name)}
          </span>
          <div className="min-w-0 pt-0.5">
            <h1 dir="auto" className="m-0 text-[24px] font-bold leading-tight text-ink">
              {data.name}
            </h1>
            {data.clinic && (
              <p dir="auto" className="m-0 mt-1 text-[15px] text-ink-2">
                {data.clinic}
              </p>
            )}
            <p className="m-0 mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] text-ink-3">
              {data.city && (
                <span dir="auto" className="inline-flex items-center gap-1.5">
                  <MapPin className="size-4" aria-hidden />
                  {data.city}
                </span>
              )}
              {sp && (
                <span className="inline-flex items-center gap-1.5">
                  <Stethoscope className="size-4" aria-hidden />
                  {sp}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <Images className="size-4" aria-hidden />
                {t('portfolio.pubFinished', { count: data.cases.length })}
              </span>
            </p>
          </div>
        </div>

        {data.rating && (
          <p className="m-0 mt-4 inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-4 text-[16px] font-bold text-ink" data-testid="portfolio-rating" title={t('portfolio.pubRatingLabel')}>
            {t('portfolio.pubRating', { avg: formatPortfolioRating(data.rating.average), count: data.rating.count })}
          </p>
        )}

        <p className="m-0 mt-5 flex items-start gap-2 rounded-xl bg-accent-soft px-3.5 py-3 text-[13.5px] font-medium leading-snug text-accent-text">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t('portfolio.pubConsent')}
        </p>

        {data.whatsapp && (
          <a
            href={whatsappLink(data.whatsapp)}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="portfolio-whatsapp"
            className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl border border-line bg-surface px-4 text-[14.5px] font-semibold text-ink hover:bg-surface-2"
          >
            <MessageCircle className="size-5 text-ok" aria-hidden />
            {t('portfolio.pubWhatsapp')}
          </a>
        )}

        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
          {data.cases.length === 0 ? (
            <p className="m-0 rounded-xl bg-surface-2 px-4 py-8 text-center text-[14.5px] text-ink-3 md:col-span-2">{t('portfolio.pubNoCases')}</p>
          ) : (
            data.cases.map((c) => <CaseCard key={c.id} c={c} pic={pic} lang={lang} onOpen={() => setOpenId(c.id)} />)
          )}
        </div>

        {data.testimonials.length > 0 && (
          <section className="mt-8" aria-labelledby="pf-say" data-testid="portfolio-testimonials">
            <h2 id="pf-say" className="m-0 text-[18px] font-bold text-ink">
              {t('portfolio.pubSay')}
            </h2>
            <p className="m-0 mt-1 text-[13px] text-ink-3">{t('portfolio.pubSayHint')}</p>
            <ul className="m-0 mt-3 grid list-none grid-cols-1 gap-3 p-0 md:grid-cols-2">
              {data.testimonials.map((q) => (
                <li key={q.id} className="rounded-2xl border border-line bg-surface p-4" data-testid="portfolio-testimonial">
                  <Quote className="size-5 text-accent" aria-hidden />
                  <p dir="auto" className="m-0 mt-2 whitespace-pre-line break-words text-[15px] leading-relaxed text-ink">
                    {q.text}
                  </p>
                  <p className="m-0 mt-2 text-[12.5px] text-ink-3">{t('portfolio.pubPatient', { month: monthLabel(q.month, lang) })}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {chrome && (
          <footer className="mt-10 border-t border-line pt-5 text-center">
            <p className="m-0 text-[13.5px] text-ink-3">
              {t('portfolio.pubMade')} ·{' '}
              <a href={signupHref} className="font-semibold text-accent-text underline-offset-2 hover:underline">
                {t('portfolio.pubStart')}
              </a>
            </p>
            <button type="button" onClick={chrome.onReport} className="mt-1 inline-flex min-h-11 items-center px-3 text-[12.5px] text-ink-3 underline-offset-2 hover:text-ink hover:underline" data-testid="portfolio-report-link">
              {t('portfolio.pubReport')}
            </button>
          </footer>
        )}
        {children}
      </main>
      <CaseSheet c={open} open={open !== null} onOpenChange={(o) => !o && setOpenId(null)} pic={pic} lang={lang} />
    </div>
  );
}
