import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRight, Camera, FileDown, FolderOpen, Plus, ShieldCheck, Sparkles } from 'lucide-react';
import { db } from '@/storage/db';
import { Button, Card, EmptyState } from '@/ui/primitives';
import { BrandLogo } from '@/ui/BrandLogo';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { useNewCase, createCase } from '@/features/cases/newCase';
import { CaseCard } from '@/features/cases/CaseCard';
import { useCaseActions } from '@/features/cases/useCaseActions';
import { getSpecialty, useSettings } from '@/app/stores';
import { useRelativeTime } from '@/lib/hooks';
import { VerifyBanner } from '@/features/auth/VerifyBanner';
import { QuotaChip } from '@/features/sync/QuotaChip';
import { WalletChip } from '@/features/sync/WalletChip';

export function Dashboard() {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const showNew = useNewCase((s) => s.show);
  const actions = useCaseActions();
  const rel = useRelativeTime();
  const doctor = useSettings((s) => s.doctor);
  const recentSp = useSettings((s) => s.recentSpecialties);
  const ar = i18n.language === 'ar';

  const data = useLiveQuery(async () => {
    const cases = (await db.cases.orderBy('updatedAt').reverse().toArray()).filter((c) => !c.deletedAt);
    const photos = await db.photos.count();
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    return {
      cases,
      photos,
      exported: cases.filter((c) => c.exportedAt).length,
      month: cases.filter((c) => c.createdAt >= monthStart.getTime()).length,
    };
  }, []);

  const h = new Date().getHours();
  const greet = t(h < 12 ? 'dashboard.greeting_morning' : h < 18 ? 'dashboard.greeting_afternoon' : 'dashboard.greeting_evening');
  const cases = data?.cases ?? [];
  const last = cases[0];
  const quick = (recentSp.length ? recentSp : ['ortho', 'endo', 'prostho', 'implant']).slice(0, 4);

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <VerifyBanner />

      {/* Brand hero */}
      <div className="mb-6 flex flex-col gap-4 rounded-[var(--radius)] border border-line bg-surface p-5 sm:flex-row sm:items-center sm:justify-between sm:p-7 lg:p-8">
        <div className="flex flex-col items-start gap-2">
          <BrandLogo variant="full" className="h-12 w-auto md:h-16 lg:h-[72px]" />
          <p className="text-[13px] font-medium text-ink-3 md:text-[14px]">{t('app.tagline')}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <QuotaChip />
            <WalletChip />
          </div>
        </div>
        <Button
          variant="primary"
          size="lg"
          icon={<Plus className="size-5" />}
          onClick={showNew}
          className="w-full justify-center sm:w-auto sm:shrink-0"
        >
          {t('nav.newCase')}
        </Button>
      </div>

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[14px] font-medium text-ink-3">{greet}{doctor ? `, ${doctor.replace(/^dr\.?\s*/i, 'Dr. ')}` : ''}</p>
          <h1 className="mt-0.5 text-[28px] font-bold leading-tight tracking-[-0.025em] text-ink sm:text-[34px]">{t('dashboard.subtitle')}</h1>
        </div>
      </header>

      {data && cases.length === 0 ? (
        <Card className="mt-8 overflow-hidden">
          <div className="grid items-center gap-0 md:grid-cols-[1.1fr_1fr]">
            <div>
              <div className="flex justify-center pt-8 md:justify-start md:px-10 md:pt-10">
                <BrandLogo variant="full" className="h-8 w-auto" />
              </div>
              <EmptyState
                className="md:items-start md:px-10 md:pt-3 md:text-start"
                icon={<Sparkles className="size-6" />}
                title={t('dashboard.emptyTitle')}
                body={t('dashboard.emptyBody')}
                action={
                  <Button variant="primary" size="lg" icon={<Plus className="size-5" />} onClick={showNew}>
                    {t('dashboard.newCase')}
                  </Button>
                }
              />
            </div>
            <div className="hidden h-full border-s border-line bg-surface-2 p-8 md:block">
              <ol className="space-y-5">
                {[
                  [Camera, t('steps.photos'), t('photos.tips')],
                  [Sparkles, t('steps.problem'), t('chips.learnedHint')],
                  [FileDown, t('steps.export'), `${t('exportPage.pptx')} · ${t('exportPage.pdf')} · ${t('exportPage.html')}`],
                ].map(([Icon, title, body], i) => {
                  const I = Icon as typeof Camera;
                  return (
                    <li key={i} className="flex gap-3.5">
                      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface text-accent-text shadow-sm">
                        <I className="size-[18px]" />
                      </span>
                      <div>
                        <div className="text-[14.5px] font-semibold text-ink">{title as string}</div>
                        <div className="text-[13px] leading-snug text-ink-3">{body as string}</div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        </Card>
      ) : (
        <>
          {/* Hero row: continue + stats */}
          <div className="mt-7 grid gap-4 lg:grid-cols-[1.35fr_1fr]">
            {last ? (
              <Link
                to={`/cases/${last.id}`}
                className="group relative flex flex-col justify-between gap-6 overflow-hidden rounded-[var(--radius)] bg-grad-hero p-6 text-white transition-transform duration-150 hover:-translate-y-0.5"
              >
                <div className="flex items-start gap-3">
                  <SpecialtyIcon id={last.specialty} />
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-semibold uppercase tracking-[0.08em] text-white">{t('dashboard.continue')}</p>
                    <h2 data-patient-field className="mt-1 truncate text-[24px] font-bold tracking-[-0.02em]">{last.patient.name || t('editor.untitled')}</h2>
                    <p className="text-[13.5px] text-white">
                      {ar ? getSpecialty(last.specialty).nameAr : getSpecialty(last.specialty).name} · {last.casetype} · {rel(last.updatedAt)}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-2 self-start rounded-full bg-white/10 px-4 py-2 text-[14px] font-semibold transition-colors group-hover:bg-white/15">
                  {t('common.open')}
                  <ArrowRight className="size-4 rtl:rotate-180" />
                </span>
              </Link>
            ) : (
              <div />
            )}
            <div className="grid grid-cols-2 gap-3">
              <Stat label={t('dashboard.statCases')} value={cases.length} />
              <Stat label={t('dashboard.statThisMonth')} value={data?.month ?? 0} />
              <Stat label={t('dashboard.statExported')} value={data?.exported ?? 0} />
              <Stat label={t('dashboard.statPhotos')} value={data?.photos ?? 0} />
            </div>
          </div>

          {/* Quick start */}
          <section className="mt-9">
            <h2 className="mb-3 text-[15px] font-bold text-ink">{t('dashboard.quickStart')}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {quick.map((id) => {
                const sp = getSpecialty(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={async () => {
                      const caseId = await createCase(id);
                      if (caseId) nav(`/cases/${caseId}/photos`);
                    }}
                    className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3 text-start transition-[border-color,transform] duration-150 hover:-translate-y-0.5 hover:border-accent/50"
                  >
                    <SpecialtyIcon id={id} size="sm" />
                    <span className="line-clamp-2 min-w-0 flex-1 break-words text-[14px] font-semibold leading-snug text-ink">{ar ? sp.nameAr : sp.name}</span>
                    <Plus className="size-4 text-ink-3" />
                  </button>
                );
              })}
            </div>
          </section>

          {/* Recent */}
          <section className="mt-9">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[15px] font-bold text-ink">{t('dashboard.recent')}</h2>
              <Link to="/cases" className="inline-flex min-h-11 items-center gap-1 text-[13.5px] font-semibold text-accent-text hover:underline">
                <FolderOpen className="size-4" />
                {t('dashboard.viewAll')}
              </Link>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {cases.slice(0, 8).map((c) => (
                <CaseCard key={c.id} c={c} actions={actions} />
              ))}
            </div>
          </section>
        </>
      )}

      <p className="mt-10 flex items-center gap-2 text-[12.5px] text-ink-3">
        <ShieldCheck className="size-4 shrink-0 text-ok" />
        {t('dashboard.privacy')}
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-[var(--radius)] border border-line bg-surface p-4">
      <div className="text-[28px] font-bold leading-none tracking-[-0.02em] text-ink tnum">{value}</div>
      <div className="mt-1.5 text-[12.5px] font-medium text-ink-3">{label}</div>
    </div>
  );
}
