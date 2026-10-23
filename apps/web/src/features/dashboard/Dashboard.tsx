import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { useDebouncedLiveQuery } from '@/lib/liveQuery';
import { ArrowRight, CalendarDays, Camera, CirclePlay, FileDown, FolderOpen, Plus, ShieldCheck, Sparkles } from 'lucide-react';
import { db, kvGet, kvSet } from '@/storage/db';
import { editedOf } from '@/domain/edited';
import { Button, Card, EmptyState, cx } from '@/ui/primitives';
import { FoldToggle } from '@/ui/fold';
import { BrandLogo } from '@/ui/BrandLogo';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { useNewCase, createCase } from '@/features/cases/newCase';
import { CaseCard, type CaseActions } from '@/features/cases/CaseCard';
import { useJourneyView } from '@/features/cases/useJourneyView';
import { CaseCardSkeleton } from '@/features/cases/CaseCardSkeleton';
import { CasesLoading, useGlance, useRememberGlance } from '@/features/cases/GlanceCards';
import { DeviceCheckBanner } from '@/features/deviceCheck/DeviceCheckBanner';
import { useCaseActions } from '@/features/cases/useCaseActions';
import { getSpecialty, useSettings } from '@/app/stores';
import { useRelativeTime } from '@/lib/hooks';
import { VerifyBanner } from '@/features/auth/VerifyBanner';
import { useAppConfig, useGlobalFeatures } from '@/features/appconfig/store';
import { toast } from '@/ui/overlays';
import { CasesHero } from '@/features/hero/CasesHero';
import { workFromCases } from '@/features/hero/heroWork';
import { ChecklistCard } from '@/features/engagement/ChecklistCard';
import { MonthSummaryCard } from '@/features/engagement/MonthSummaryCard';
import { checklistState, shouldShowChecklist, stepPath, type ChecklistStep } from '@/features/engagement/checklist';
import { monthBounds, monthKey, monthSummary, previousMonth, shouldAutoShowSummary } from '@/features/engagement/monthSummary';
import { celebrate } from '@/features/engagement/celebrate';
import { ProtectCard } from '@/features/drive/ProtectCard';
import { useDriveAvailable } from '@/features/drive/available';
import { recordDismissal, shouldShowHomeOffer, useOfferState } from '@/features/drive/offer';
import { useAccountUsesDrive } from '@/features/drive/account';
import { isConnectedStatus, useDrive } from '@/features/drive/store';
import { useFirstRunStory } from '@/features/howItWorks/autoShow';
import { WhatsNewChip } from '@/features/howItWorks/WhatsNewChip';
import { PushCard } from '@/features/push/PushCard';
import { PatientFeedbackRow } from './PatientFeedbackRow';
import { WelcomeBackCard, WelcomeBackSkeleton } from './WelcomeBackCard';
import { placeholderCount, welcomeBackCollapsed } from './welcomeBack';
import { useWelcomeBack } from './useWelcomeBack';
import { dotted } from '@/lib/text';
import { SharedCard } from '@/features/team/SharedWithMe';
import { useSharedList } from '@/features/team/useTeam';
import { useShareFromMenu } from '@/features/team/useShareFromMenu';
import { homeShared, mergeRecent, type RecentItem } from './recentMix';
import { SampleCard } from '@/features/sample/SampleCard';
import { isSample } from '@/features/sample/flag';
import { shouldRemember, showSampleCard } from '@/features/sample/homeRules';
import { useSession } from '@/features/auth/session';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';

const CHECKLIST_DISMISSED_KEY = 'engage.checklist.dismissed';
const SUMMARY_SEEN_KEY = 'engage.summary.seen';
/** The account's memory that the sample card was closed (or a case of their own was made): see features/sample. */
const SAMPLE_DISMISSED_KEY = 'sample.card.dismissed';
/** How many cards the "Recent" grid shows. */
const RECENT_LIMIT = 8;

export function Dashboard() {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const showNew = useNewCase((s) => s.show);
  const teamShare = useShareFromMenu();
  const baseActions = useCaseActions();
  const actions = { ...baseActions, shareTeam: teamShare.share };
  const rel = useRelativeTime();
  const recentSp = useSettings((s) => s.recentSpecialties);
  const ar = i18n.language === 'ar';
  const engagement = useAppConfig((s) => s.config?.engagement);
  const checklistOn = engagement?.checklist ?? true;
  const summaryOn = engagement?.monthlySummary ?? true;
  const lastMonth = useMemo(() => previousMonth(new Date()), []);
  const driveOn = useDriveAvailable();
  const driveStatus = useDrive((s) => s.status);
  const driveReady = useDrive((s) => s.ready);
  const driveConnected = isConnectedStatus(driveStatus);
  const offer = useOfferState();
  const accountUsesDrive = useAccountUsesDrive();

  const data = useDebouncedLiveQuery(['cases', 'photos'], async () => {
    // Newest first by the dentist's own last edit (an automatic save of the app does not move a case up the list).
    const everything = (await db.cases.orderBy('updatedAt').reverse().toArray()).filter((c) => !c.deletedAt).sort((a, b) => editedOf(b) - editedOf(a));
    // The made-up sample case is nobody's work: it is on Home as a card at most, and in none of the numbers, lists or lines below.
    const cases = everything.filter((c) => !isSample(c));
    const sampleIds = everything.filter(isSample).map((c) => c.id);
    const photos = (await db.photos.count()) - (sampleIds.length ? await db.photos.where('caseId').anyOf(sampleIds).count() : 0);
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    // Only the owning case and the date of each photo are read (index keys), never the pictures.
    const photoOwners = ((await db.photos.orderBy('caseId').uniqueKeys()) as string[]).filter((id) => !sampleIds.includes(id));
    const lm = monthBounds(lastMonth);
    let lastMonthPhotos = (await db.photos.where('createdAt').between(lm.start, lm.end, true, false).keys()) as number[];
    if (sampleIds.length) {
      const mine = await db.photos.where('caseId').anyOf(sampleIds).filter((p) => p.createdAt >= lm.start && p.createdAt < lm.end).count();
      if (mine) lastMonthPhotos = lastMonthPhotos.slice(0, Math.max(0, lastMonthPhotos.length - mine));
    }
    return {
      cases,
      photos,
      photoOwners,
      lastMonthPhotos,
      exported: cases.filter((c) => c.exportedAt).length,
      month: cases.filter((c) => c.createdAt >= monthStart.getTime()).length,
    };
  });

  // Small things remembered on this device for this dentist (their own database).
  const flags = useLiveQuery(
    async () => ({
      dismissed: await kvGet<boolean>(CHECKLIST_DISMISSED_KEY, false),
      seen: await kvGet<string[]>(SUMMARY_SEEN_KEY, []),
      sampleDismissed: await kvGet<boolean>(SAMPLE_DISMISSED_KEY, false),
    }),
    [],
  );

  const cases = useMemo(() => data?.cases ?? [], [data]);
  // Until the first read of the cases has finished, Home shows the last known list instead of an empty page; every real read refreshes it.
  const glance = useGlance();
  useRememberGlance(data?.cases);

  // Cases colleagues invited the dentist to (team switch on). While the list is loading, or when it could not be loaded, Home simply shows the dentist's own cases.
  const teamsOn = useGlobalFeatures().teams;
  const sharedList = useSharedList(teamsOn);
  const shared = useMemo(() => (teamsOn && sharedList.state.kind === 'ready' ? homeShared(sharedList.state.data) : []), [teamsOn, sharedList.state]);
  // PROTOTYPE (new design, owner 2026-11-28): the case in "Continue where you left off" is not shown again as the first Recent card
  const proto = !!readDiagnoseProto();
  const recent = useMemo(() => mergeRecent(proto ? cases.slice(1) : cases, shared, RECENT_LIMIT), [cases, shared, proto]);
  // A brand-new dentist (no cases, never seen it) is taken to the "How it works" story once.
  useFirstRunStory(data ? data.cases.length : null);
  // What to say on a device with no cases, or while cases are coming in from Google Drive. A dentist who has cases elsewhere never gets the first-case card.
  const welcome = useWelcomeBack(data ? data.cases.length : null);
  const restore = useDrive((s) => s.restore);
  // The made-up sample case: offered to a signed-in dentist with no case of their own and no welcome-back card; the memory is the account's, so it never returns once they have a case or close it.
  const signedIn = useSession((s) => !!s.user);
  const sampleDismissed = flags?.sampleDismissed;
  const sampleOffered = showSampleCard({ signedIn, realCases: data ? cases.length : null, welcome: welcome.state, waiting: welcome.waiting, connectCollapsed: welcomeBackCollapsed(offer), dismissed: sampleDismissed });
  const closeSample = () => void kvSet(SAMPLE_DISMISSED_KEY, true);
  useEffect(() => {
    if (shouldRemember({ realCases: data ? cases.length : null, dismissed: sampleDismissed })) closeSample();
  }, [data, cases.length, sampleDismissed]);
  const last = cases[0];
  // The case to continue says what its next step is (only when its journey is on and has a step left).
  const lastNext = useJourneyView(last)?.next ?? null;
  // What the Home box's smart line needs to know about the dentist's own work, from the list above (no second database query);
  // null while that list is still loading, so the line waits instead of flashing the wrong sentence.
  const work = useMemo(() => (data ? workFromCases(cases) : null), [data, cases]);
  const quick = (recentSp.length ? recentSp : ['ortho', 'endo', 'prostho', 'implant']).slice(0, 4);

  // Getting started: worked out from the cases and photos on this device.
  const checklist = useMemo(
    () => (data ? checklistState(cases, data.photoOwners.map((caseId) => ({ caseId })), driveOn ? { backup: { connected: driveConnected } } : {}) : null),
    [data, cases, driveOn, driveConnected],
  );
  const showChecklist = !!checklist && !!flags && cases.length > 0 && shouldShowChecklist(checklist, { enabled: checklistOn, dismissed: flags.dismissed });
  const wasAllDone = useRef<boolean | null>(null);
  useEffect(() => {
    if (!checklist) return;
    // A small celebration when the last step is ticked while the dentist is on this page (not for someone who was already done).
    if (wasAllDone.current === false && checklist.allDone && checklistOn) {
      toast(t('checklist.allDone'), { tone: 'ok' });
      void celebrate('milestone');
    }
    wasAllDone.current = checklist.allDone;
  }, [checklist, checklistOn, t]);
  const dismissChecklist = () => void kvSet(CHECKLIST_DISMISSED_KEY, true);
  // "Protect your cases": a gentle offer to connect Google Drive, after the third case or the first export. The shared rules in
  // drive/offer.ts keep it away for 14 days after "Not now" and stop it after the third one.
  const showProtect =
    !!offer && !!data && welcome.state === 'none' && shouldShowHomeOffer({ available: driveOn, ready: driveReady, status: driveStatus, state: offer, now: Date.now(), caseCount: cases.length, exportedCount: data.exported, accountUsesDrive });
  const dismissProtect = () => void recordDismissal();
  const openStep = (step: ChecklistStep) => {
    const path = stepPath(step);
    if (path) nav(path);
    else showNew();
  };

  // Last month's summary: pops up on the first visit of a new month; "Last month" brings it back later.
  const summary = useMemo(() => (data ? monthSummary(cases, data.lastMonthPhotos.map((createdAt) => ({ createdAt })), lastMonth) : null), [data, cases, lastMonth]);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const autoChecked = useRef(false);
  useEffect(() => {
    if (autoChecked.current || !summary || !flags) return;
    autoChecked.current = true;
    if (shouldAutoShowSummary(summary, { enabled: summaryOn, dismissed: flags.seen })) {
      setSummaryOpen(true);
      void kvSet(SUMMARY_SEEN_KEY, [...flags.seen, monthKey(summary.month)].slice(-24));
    }
  }, [summary, flags, summaryOn]);
  const canShowSummary = summaryOn && !!summary && !summary.empty;

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <VerifyBanner />
      <DeviceCheckBanner className="mb-4" />

      {/* One welcoming box: logo, the dentist's name (the page's h1), how many cases are ready and where they come from, one smart line, New case, invite */}
      <CasesHero variant="home" work={work} />

      {/* PROTOTYPE (new design): "Last month" moves into the Recent cases line, so this row is gone */}
      {!proto && (
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="text-[15px] font-medium text-ink-2">{t('dashboard.subtitle')}</p>
        {canShowSummary && (
          <FoldToggle icon={<CalendarDays className="size-4" aria-hidden />} open={summaryOpen} controls="month-summary" onClick={() => setSummaryOpen((v) => !v)} word={t('summary.lastMonth')} className="border-transparent bg-transparent" />
        )}
      </div>
      )}

      {/* One-time, after a story update: a quiet pill that opens the new scenes. */}
      <WhatsNewChip caseCount={data ? cases.length : null} />

      {/* Phone notifications are for everybody and on by default: a dentist with no case on this device yet (a new one, or one whose cases are not here) is asked near the top. The card hides itself when the
          phone is on, blocked or cannot do it, and for 30 days after "Not now". */}
      {data && cases.length === 0 && !welcome.waiting && welcome.state !== 'bringing' && <PushCard className="mt-6" />}

      {/* The other dentists meet the same card among the cards of this grid; the grid collapses when none of them has anything to show. */}
      {cases.length > 0 && welcome.state !== 'bringing' && (
        <div className="mt-6 grid gap-4 empty:hidden">
          {!proto && summaryOpen && canShowSummary && summary && (
            <div id="month-summary">
              <MonthSummaryCard summary={summary} onClose={() => setSummaryOpen(false)} />
            </div>
          )}
          {showProtect && <ProtectCard onDismiss={dismissProtect} />}
          {showChecklist && checklist && <ChecklistCard state={checklist} onStep={openStep} onDismiss={dismissChecklist} />}
          <PushCard />
          <PatientFeedbackRow />
        </div>
      )}

      {/* Until Home can tell (cases loading, or the server's count on its way), a quiet block of the card's height: no flash of "Your first case..." for an existing dentist. */}
      {welcome.waiting ? (
        !data && glance.length > 0 ? (
          <section className="mt-9" data-recent-last-known>
            <h2 className="mb-3 text-[15px] font-bold text-ink">{t('dashboard.recent')}</h2>
            <CasesLoading glance={glance} limit={RECENT_LIMIT} />
          </section>
        ) : (
          <WelcomeBackSkeleton />
        )
      ) : welcome.state === 'bringing' ? (
        <>
          <WelcomeBackCard state="bringing" casesElsewhere={welcome.input.casesElsewhere} onNewCase={showNew} />
          {/* The cases that have arrived, then a grey card for each one still to come (what is left, at most 8): the page fills in without moving. */}
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-bringing-grid>
            {cases.slice(0, RECENT_LIMIT).map((c) => (
              <CaseCard key={c.id} c={c} actions={actions} />
            ))}
            {Array.from({ length: placeholderCount(restore) }, (_, k) => (
              <CaseCardSkeleton key={`ph-${k}`} />
            ))}
          </div>
        </>
      ) : data && cases.length === 0 ? (
        <>
          {welcome.state !== 'none' && <WelcomeBackCard state={welcome.state} casesElsewhere={welcome.input.casesElsewhere} onNewCase={showNew} />}
          {/* A truly new dentist keeps the first-case card; so does one who chose "Not now" on the connect card (the quiet line sits above it). */}
          {(welcome.state === 'none' || (welcome.state === 'connect' && welcomeBackCollapsed(offer))) && (sampleOffered ? <SampleCard onOwn={showNew} onDismiss={closeSample} /> : <FirstCaseCard onNewCase={showNew} />)}
          {/* No case of their own yet, but colleagues shared some with them: those are what is recent. */}
          {recent.length > 0 && <RecentSection items={recent} actions={actions} />}
        </>
      ) : (
        <>
          {proto && last && (
            // PROTOTYPE (new design, owner 2026-11-28): "Continue where you left off" as one slim line
            <Link
              to={`/cases/${last.id}`}
              className="mt-5 flex min-h-14 items-center gap-3 rounded-[var(--radius)] bg-grad-hero px-4 py-2.5 text-white transition-transform duration-150 hover:-translate-y-0.5"
              data-continue-slim
            >
              <SpecialtyIcon id={last.specialty} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-white/85">{t('dashboard.continue')}</span>
                <span className="block truncate text-[15.5px] font-bold">
                  <span data-patient-field>{last.patient.name || t('editor.untitled')}</span>
                  <span className="font-medium text-white/85">{` · ${ar ? getSpecialty(last.specialty).nameAr : getSpecialty(last.specialty).name}`}</span>
                </span>
              </span>
              <ArrowRight className="size-5 shrink-0 rtl:rotate-180" aria-hidden />
            </Link>
          )}
          {/* Hero row: continue + stats */}
          {!proto && (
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
                      {dotted(ar ? getSpecialty(last.specialty).nameAr : getSpecialty(last.specialty).name, last.casetype, rel(editedOf(last)))}
                    </p>
                    {lastNext && <p data-journey-next className="mt-1 truncate text-[13.5px] font-semibold text-white">{t('journey.next', { step: lastNext.text })}</p>}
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
          )}

          {/* Quick start (not in the new design: New case already offers every specialty) */}
          {!proto && (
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
                    {/* PROTOTYPE (new design): a long specialty name breaks with a hyphen instead of overflowing; the decorative + leaves room for it on a phone */}
                    <span className={cx('line-clamp-2 min-w-0 flex-1 break-words text-[14px] font-semibold leading-snug text-ink', proto && 'hyphens-auto max-sm:text-[13px]')} lang={ar ? 'ar' : 'en'}>
                      {ar ? sp.nameAr : sp.name}
                    </span>
                    <Plus className={cx('size-4 text-ink-3', proto && 'max-sm:hidden')} />
                  </button>
                );
              })}
            </div>
          </section>
          )}

          <RecentSection
            items={recent}
            actions={actions}
            lastMonth={
              proto && canShowSummary ? (
                <button
                  type="button"
                  aria-expanded={summaryOpen}
                  aria-controls="month-summary"
                  onClick={() => setSummaryOpen((v) => !v)}
                  data-testid="recent-last-month"
                  className={cx('inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[13.5px] font-semibold transition-colors duration-150', summaryOpen ? 'text-accent-text' : 'text-ink-2 hover:text-ink')}
                >
                  <CalendarDays className="size-4 shrink-0" aria-hidden />
                  {t('summary.lastMonth')}
                </button>
              ) : null
            }
            summary={
              proto && summaryOpen && canShowSummary && summary ? (
                <div id="month-summary" className="mb-4">
                  <MonthSummaryCard summary={summary} onClose={() => setSummaryOpen(false)} />
                </div>
              ) : null
            }
          />
        </>
      )}

      <p className="mt-10 flex items-center gap-2 text-[12.5px] text-ink-3">
        <ShieldCheck className="size-4 shrink-0 text-ok" />
        {proto ? pt('Patient photos and notes stay on your device and in your own Google Drive.', 'صور المرضى وملاحظاتهم تبقى على جهازك وفي حساب جوجل درايف الخاص بك.') : t('dashboard.privacy')}
      </p>
      {teamShare.dialog}
    </div>
  );
}

/** "Recent": the dentist's own cases and the ones shared with them, newest activity first. A shared case is the same card as in "Shared with me", with a "Shared with you" chip; it is one link to the shared case. */
function RecentSection({ items, actions, lastMonth = null, summary = null }: { items: RecentItem[]; actions: CaseActions; lastMonth?: ReactNode; summary?: ReactNode }) {
  const { t } = useTranslation();
  // PROTOTYPE (new design, owner 2026-11-28): two cards per row on a phone, so Home is about half as long
  const two = !!readDiagnoseProto();
  return (
    <section className={two ? 'mt-6' : 'mt-9'} data-recent>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[15px] font-bold text-ink">{t('dashboard.recent')}</h2>
        <span className="flex items-center gap-1">
          {lastMonth}
          <Link to="/cases" className="inline-flex min-h-11 items-center gap-1 text-[13.5px] font-semibold text-accent-text hover:underline">
            <FolderOpen className="size-4" />
            {t('dashboard.viewAll')}
          </Link>
        </span>
      </div>
      {summary}
      {items.length > 0 && (
        <div className={cx('grid sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4', two ? 'grid-cols-2 gap-3' : 'grid-cols-1 gap-4')}>
          {items.map((it) =>
            it.kind === 'own' ? <CaseCard key={it.c.id} c={it.c} actions={actions} compact={two} /> : <SharedCard key={`shared-${it.s.id}`} s={it.s} onStopped={noop} onHome />,
          )}
        </div>
      )}
    </section>
  );
}

const noop = () => undefined;

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-[var(--radius)] border border-line bg-surface p-4">
      <div className="text-[28px] font-bold leading-none tracking-[-0.02em] text-ink tnum">{value}</div>
      <div className="mt-1.5 text-[12.5px] font-medium text-ink-3">{label}</div>
    </div>
  );
}

/** "Your first case is two minutes away": for a dentist who really is new (no cases here, none anywhere else). */
function FirstCaseCard({ onNewCase }: { onNewCase: () => void }) {
  const { t } = useTranslation();
  return (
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
              <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 md:justify-start">
                <Button variant="primary" size="lg" icon={<Plus className="size-5" />} onClick={onNewCase}>
                  {t('dashboard.newCase')}
                </Button>
                <Link
                  to="/how-it-works"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-[14.5px] font-semibold text-accent-text transition-colors duration-150 hover:bg-accent-soft"
                >
                  <CirclePlay className="size-[18px]" aria-hidden />
                  {t('dashboard.seeHow')}
                </Link>
              </div>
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
  );
}
