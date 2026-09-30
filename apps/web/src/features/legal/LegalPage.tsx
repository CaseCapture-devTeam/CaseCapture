import { useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Languages, RefreshCw } from 'lucide-react';
import type { LegalDocResponse } from '@casecapture/shared';
import { BrandLogo } from '@/ui/BrandLogo';
import { Button, Card, IconButton } from '@/ui/primitives';
import { setLang } from '@/i18n';
import { api } from '@/features/auth/api';
import { MaintenanceBanner } from '@/features/appconfig/MaintenanceBanner';
import { Markdown } from './markdown';

const cacheKey = (doc: string) => `cc.legal.${doc}`;

function readCache(doc: string): LegalDocResponse | null {
  try {
    const raw = localStorage.getItem(cacheKey(doc));
    return raw ? (JSON.parse(raw) as LegalDocResponse) : null;
  } catch {
    return null;
  }
}

/** Public page for the Terms of use and the Privacy policy (text written by the owner in Markdown, in both languages). */
export default function LegalPage() {
  const { doc } = useParams();
  const { t, i18n } = useTranslation();
  const valid = doc === 'terms' || doc === 'privacy';
  const [data, setData] = useState<LegalDocResponse | null>(() => (valid ? readCache(doc) : null));
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!valid) return;
    let alive = true;
    setFailed(false);
    api
      .legal(doc)
      .then((d) => {
        if (!alive) return;
        setData(d);
        try {
          localStorage.setItem(cacheKey(doc), JSON.stringify(d));
        } catch {
          /* storage blocked */
        }
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [doc, valid, tick]);

  if (!valid) return <Navigate to="/" replace />;
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  // If one language has no text yet, show the other rather than a blank page.
  const text = data ? (data[lang].trim() ? data[lang] : data[lang === 'ar' ? 'en' : 'ar']) : '';
  const textDir = data && !data[lang].trim() ? (lang === 'ar' ? 'ltr' : 'rtl') : lang === 'ar' ? 'rtl' : 'ltr';

  return (
    <div className="min-h-dvh bg-bg">
      <MaintenanceBanner />
      <header className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <Link to="/" aria-label={t('auth.backHome')}>
          <BrandLogo variant="full" className="h-9 w-auto" />
        </Link>
        <IconButton label={lang === 'ar' ? 'English' : 'العربية'} className="!size-11" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>
          <Languages className="size-5" />
        </IconButton>
      </header>
      <main className="mx-auto max-w-3xl px-4 pb-16 sm:px-6">
        <Link to="/" className="mb-4 inline-flex min-h-11 items-center gap-1.5 text-[14px] font-semibold text-ink-3 hover:text-ink">
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
          {t('legal.back')}
        </Link>
        <Card className="p-6 sm:p-9">
          <h1 className="text-[28px] font-bold tracking-[-0.02em] text-ink">{t(doc === 'terms' ? 'legal.terms' : 'legal.privacy')}</h1>
          {data && <p className="mt-1 text-[13px] text-ink-3">{t('legal.version', { version: data.version })}</p>}
          {!data && !failed && (
            <div className="mt-6 flex flex-col gap-3" aria-busy role="status" aria-label={t('common.loading')}>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-4 animate-pulse rounded bg-surface-2 motion-reduce:animate-none" style={{ width: `${90 - i * 12}%` }} />
              ))}
            </div>
          )}
          {!data && failed && (
            <div className="mt-6 flex flex-col items-start gap-3" role="alert">
              <p className="text-[14.5px] text-ink-2">{t('legal.loadFailed')}</p>
              <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => setTick((n) => n + 1)}>
                {t('common.retry')}
              </Button>
            </div>
          )}
          {data && (text.trim() ? <Markdown source={text} dir={textDir} className="mt-4" /> : <p className="mt-6 text-[14.5px] text-ink-3">{t('legal.empty')}</p>)}
        </Card>
      </main>
    </div>
  );
}
