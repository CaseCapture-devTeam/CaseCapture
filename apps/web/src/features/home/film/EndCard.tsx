import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CircleCheck, RotateCcw } from 'lucide-react';
import { cx } from '@/ui/primitives';

/** The last card of the film: the promise and the call to action, inside the film itself. The sign-up link carries the visitor's specialty. */
export function EndCard({ href, onAgain, className }: { href: string; onAgain: () => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <div className={cx('absolute inset-0 z-20 grid place-items-center bg-stage/55 p-4 backdrop-blur-[2px]', className)} data-testid="film-end">
      <div className="w-full max-w-[19rem] rounded-2xl bg-surface p-5 text-center shadow-xl ring-1 ring-black/5">
        <CircleCheck className="mx-auto size-9 text-ok-fill" aria-hidden />
        <h3 className="mt-2 text-[24px] font-bold leading-tight text-ink rtl:leading-snug">{t('home.film.end.title')}</h3>
        <p className="mt-1 text-[16px] font-medium text-ink-2">{t('home.film.end.body')}</p>
        <Link
          to={href}
          data-testid="film-cta"
          className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent px-6 text-[16px] font-semibold text-on-accent transition-colors duration-150 hover:bg-accent-hover"
        >
          {t('home.film.end.cta')}
          <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
        </Link>
        <button type="button" onClick={onAgain} className="mt-1 inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3 text-[14.5px] font-semibold text-accent-text hover:underline">
          <RotateCcw className="size-4" aria-hidden />
          {t('home.film.end.again')}
        </button>
      </div>
    </div>
  );
}
