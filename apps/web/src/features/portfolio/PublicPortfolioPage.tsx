import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CloudOff, LoaderCircle, SearchX } from 'lucide-react';
import { PORTFOLIO_REPORT_REASONS, type PortfolioReportReason, type PublicPortfolioResponse } from '@casecapture/shared';
import { useParams } from 'react-router-dom';
import { setLang } from '@/i18n';
import { Dialog } from '@/ui/overlays';
import { BrandLogo } from '@/ui/BrandLogo';
import { cx } from '@/ui/primitives';
import { PublicPortfolioView, type Lang } from './PublicPortfolioView';
import { fetchPublicPortfolio, publicPicture, reportPortfolio } from './publicApi';

/**
 * `/dr/<handle>`: a dentist's public portfolio. Opens for anyone, with no sign-in and no app around it. One answer for every "no" (unknown, taken down, removed). Search
 * engines are told `noindex` unless the owner allowed them (the server says so in `indexable`; until it has answered the page says noindex).
 */

type View = { kind: 'loading' } | { kind: 'offline' } | { kind: 'gone' } | { kind: 'ready'; data: PublicPortfolioResponse };

/** Set (or remove) the page's robots tag. */
function useRobots(indexable: boolean): void {
  useEffect(() => {
    let tag = document.head.querySelector<HTMLMetaElement>('meta[name="robots"][data-portfolio]');
    if (indexable) {
      tag?.remove();
      return;
    }
    if (!tag) {
      tag = document.createElement('meta');
      tag.name = 'robots';
      tag.dataset.portfolio = '';
      document.head.append(tag);
    }
    tag.content = 'noindex';
    return () => tag?.remove();
  }, [indexable]);
}

function Notice({ icon, title, body, action }: { icon: React.ReactNode; title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-bg px-6">
      <div className="flex max-w-sm flex-col items-center text-center">
        <BrandLogo variant="full" className="mb-8 h-7 w-auto" />
        <span className="mb-4 grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent-text">{icon}</span>
        <h1 className="m-0 text-[19px] font-bold text-ink">{title}</h1>
        <p className="mt-2 text-[14.5px] leading-relaxed text-ink-3">{body}</p>
        {action && <div className="mt-5">{action}</div>}
      </div>
    </div>
  );
}

const REASON_KEY: Record<PortfolioReportReason, string> = {
  not_real: 'portfolio.pubReasonNotReal',
  shows_a_person: 'portfolio.pubReasonPerson',
  misleading: 'portfolio.pubReasonMisleading',
  other: 'portfolio.pubReasonOther',
};

function ReportDialog({ open, onOpenChange, handle }: { open: boolean; onOpenChange: (o: boolean) => void; handle: string }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<PortfolioReportReason | null>(null);
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const send = async () => {
    if (!reason) return;
    setState('sending');
    setState((await reportPortfolio(handle, reason)) ? 'sent' : 'failed');
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setReason(null);
          setState('idle');
        }
      }}
      title={t('portfolio.pubReportTitle')}
      description={state === 'sent' ? undefined : t('portfolio.pubReportBody')}
      size="sm"
    >
      {state === 'sent' ? (
        <p role="status" className="m-0 py-3 text-[15px] text-ink">
          {t('portfolio.pubReportThanks')}
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <fieldset className="m-0 border-0 p-0">
            <legend className="sr-only">{t('portfolio.pubReportTitle')}</legend>
            {PORTFOLIO_REPORT_REASONS.map((r) => (
              <label key={r} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 text-[14.5px] text-ink hover:bg-surface-2">
                <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="size-[18px] accent-[var(--accent)]" />
                {t(REASON_KEY[r])}
              </label>
            ))}
          </fieldset>
          {state === 'failed' && (
            <p role="alert" className="m-0 mt-2 text-[13.5px] text-danger">
              {t('portfolio.pubReportFail')}
            </p>
          )}
          <button
            type="submit"
            disabled={!reason || state === 'sending'}
            className={cx('mt-4 inline-flex h-11 w-full items-center justify-center rounded-xl bg-accent text-[15px] font-semibold text-on-accent', 'disabled:pointer-events-none disabled:opacity-45')}
          >
            {t('portfolio.pubReportSend')}
          </button>
        </form>
      )}
    </Dialog>
  );
}

export default function PublicPortfolioPage() {
  const { handle = '' } = useParams<{ handle: string }>();
  const { t, i18n } = useTranslation();
  const lang: Lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [reporting, setReporting] = useState(false);

  const load = useCallback(() => {
    setView({ kind: 'loading' });
    let live = true;
    fetchPublicPortfolio(handle).then(
      (r) => live && setView(r === 'gone' ? { kind: 'gone' } : { kind: 'ready', data: r }),
      () => live && setView({ kind: 'offline' }),
    );
    return () => {
      live = false;
    };
  }, [handle]);
  useEffect(() => load(), [load]);

  useRobots(view.kind === 'ready' ? view.data.indexable : false);
  useEffect(() => {
    if (view.kind === 'ready') document.title = `${view.data.name} · CaseCapture`;
  }, [view]);

  if (view.kind === 'loading')
    return (
      <div className="grid min-h-dvh place-items-center bg-bg" role="status" aria-label={t('portfolio.pubLoading')}>
        <LoaderCircle className="size-7 animate-spin text-ink-3" aria-hidden />
      </div>
    );
  if (view.kind === 'gone') return <Notice icon={<SearchX className="size-7" aria-hidden />} title={t('portfolio.pubGoneTitle')} body={t('portfolio.pubGoneBody')} />;
  if (view.kind === 'offline')
    return (
      <Notice
        icon={<CloudOff className="size-7" aria-hidden />}
        title={t('portfolio.pubOfflineTitle')}
        body={t('portfolio.pubOfflineBody')}
        action={
          <button type="button" onClick={() => load()} className="inline-flex h-11 items-center rounded-xl bg-accent px-5 text-[15px] font-semibold text-on-accent">
            {t('portfolio.retry')}
          </button>
        }
      />
    );
  return (
    <>
      <PublicPortfolioView data={view.data} lang={lang} pic={(key) => publicPicture(view.data.handle, key)} chrome={{ onLang: () => setLang(lang === 'ar' ? 'en' : 'ar'), onReport: () => setReporting(true) }} />
      <ReportDialog open={reporting} onOpenChange={setReporting} handle={view.data.handle} />
    </>
  );
}
