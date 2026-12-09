import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, KeyRound, RotateCw, TriangleAlert, Users } from 'lucide-react';
import type { CaseRecord } from '@/domain/types';
import { uid } from '@/lib/text';
import type { StageView, StepStatus } from '@/features/cases/journey';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { Button, EmptyState } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { SHARE_ID_RE } from '@casecapture/shared';
import { isApiError } from '@/features/auth/api';
import { activityFeed, countNew, type ActivityRow } from './activity';
import { CommentsSheet } from './CommentsSheet';
import { InviteDialog } from './InviteDialog';
import { SuggestSheet } from './SuggestSheet';
import { drName } from './names';
import { presetsFor } from './presets';
import { OpenWithPassword } from './OpenWithPassword';
import { ledCaseOf } from './keys';
import { teamApi } from './api';
import { nudgeTeam } from './cache';
import type { ProposalChange, ProposalView } from './journal';
import { useLastSeen } from './seen';
import type { SharedPhoto } from './store';
import { StopRemoteButton } from './StopRemoteButton';
import { useSharedCase, useSharedList, useTeamStore, type SharedCaseApi } from './useTeam';
import { ActivityPanel } from './page/ActivityTab';
import { useCaseWords } from '@/features/cases/useCaseWords';
import { tabFromParam, type ChapterTab, type PageData, type StageActions, type TabId } from './page/ctx';
import { CaseHeader } from './page/Header';
import { OverviewPanel } from './page/Overview';
import { DiagnosePanel } from './page/DiagnosePanel';
import { PhotoBar } from './page/PhotoBar';
import { PhotosDialog } from './page/Panels';
import { PlanPanel } from './page/PlanPanel';
import { TeamTabs, tabButtonId, tabPanelId } from './page/TeamTabs';
import { TrackPanel } from './page/TrackPanel';
import { useCommentsParam } from './page/useCommentsParam';
import { useTeamCycle } from './page/useTeamCycle';
import { tourBus } from './tour/hook';
import { TeamTour } from './tour/TeamTour';
import { useTeamTour } from './tour/useTeamTour';
import { AddPhotoSheet } from './view/AddPhotoSheet';
import { useSharedLightbox } from './view/photos';
import { scrollBehavior } from '@/features/motion/motion';

export { presetsFor };

/**
 * The page of a case this device has no key for. A colleague is told to open their invite link; the lead (who shared it from another device) has no link to
 * open, so they are told where the case is and can stop sharing it from here. The role comes from the list (a locked case has no body to read it from).
 */
function LockedCase({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const { state } = useSharedList();
  if (state.kind === 'loading') return <div role="status" aria-busy aria-label={t('common.loading')} className="mt-4 h-40 animate-pulse rounded-[var(--radius)] bg-surface-2 motion-reduce:animate-none" />;
  const row = state.kind === 'ready' ? state.data.find((x) => x.id === id) : undefined;
  const mine = row?.role === 'lead';
  if (mine)
    return (
      <EmptyState
        icon={<KeyRound className="size-7" aria-hidden />}
        title={t('team.list.leadLockedTitle')}
        body={t('team.list.leadLockedBody')}
        action={<StopRemoteButton teamCaseId={id} onStopped={() => nav('/cases/shared')} />}
      />
    );
  const lead = row ? drName(row.lead.name, i18n.language) || row.lead.name : t('team.view.theLead');
  return (
    <EmptyState
      icon={<KeyRound className="size-7" aria-hidden />}
      title={t('team.list.lockedTitle', { name: lead })}
      body={
        <>
          <span className="block">{t('team.list.almostBody', { name: lead })}</span>
          <span className="mx-auto mt-3 block w-full max-w-sm text-start">
            <OpenWithPassword leadName={lead} />
          </span>
          <span className="mt-2 block text-[13px] text-ink-3">{t('team.list.almostLink')}</span>
        </>
      }
    />
  );
}

type ReadyApi = Omit<SharedCaseApi, 'state' | 'view'> & { state: Extract<SharedCaseApi['state'], { kind: 'ready' }>; view: NonNullable<SharedCaseApi['view']> };

/** Something to bring into view once its tab is on screen (a scroll the viewer asked for: "Go to my stage", "Review", a tap on an activity row). */
interface Pending {
  tab: TabId;
  stageId?: string;
  waiting?: boolean;
}

/**
 * One shared case: a header card and the photo bar that stay above one row that is both the menu and the chain of the case (Overview, the three chapters Diagnose, Plan and Track with their numbers, Activity). What each person may do comes from `teamView`
 * (never from the screen): the lead decides on suggestions, a contributor ticks and adds pictures on the stages they own and suggests everywhere else, a viewer
 * only reads. Every action is shown at once and never blocks the screen. Only the open tab is drawn; the sheets and dialogs stay at page level.
 */
/**
 * `link`: the page inside another company's system (the link for another app, route `/e/:id`): the colleague is the link's pseudo colleague who owns every stage, plan edits go in by themselves
 * (no reason asked), and what belongs to a signed-in dentist (the tour, "How this page works", leaving, managing the sharing) is not there.
 */
function CasePage({ id, api, link = false }: { id: string; api: ReadyApi; link?: boolean }) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const store = useTeamStore();
  const { state, view, viewer, reload, write, decide, writeChart, decideChart } = api;
  const c = state.data;
  const lang: 'en' | 'ar' = i18n.language.startsWith('ar') ? 'ar' : 'en';
  // The names the app wrote in this case, printed in the language in use. Display only: ticks, comments and suggestions keep the stored text.
  const { say, sayDerived } = useCaseWords(c.body);
  const [commentsFor, setCommentsFor] = useState<string | null>(null);
  const [suggestFor, setSuggestFor] = useState<string | null>(null);
  const [photoFor, setPhotoFor] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  // the full grid of pictures ("All" on the photo bar); an old `?tab=photos` address opens it over the Overview
  const [photosOpen, setPhotosOpen] = useState(false);
  const [leadCase, setLeadCase] = useState<CaseRecord | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const waitingRef = useRef<HTMLElement>(null);
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  // an old name (`journey`, `records`) opens the chapter that took its place
  const tab: TabId = tabFromParam(asked) ?? 'overview';
  useEffect(() => {
    if (asked !== 'photos') return;
    setPhotosOpen(true);
    setParams(
      (cur) => {
        const p = new URLSearchParams(cur);
        p.delete('tab');
        return p;
      },
      { replace: true },
    );
  }, [asked, setParams]);

  const isLead = view.viewerRole === 'lead';
  // The lead's own case (for "Manage sharing"): looked up on this device by the team case id.
  useEffect(() => {
    if (!isLead) return setLeadCase(null);
    let live = true;
    void ledCaseOf(id).then(
      (x) => live && setLeadCase(x ?? null),
      () => live && setLeadCase(null),
    );
    return () => {
      live = false;
    };
  }, [isLead, id]);

  const catLabel = useMemo(() => {
    const cats = new Map(photoCategoriesFor(c.specialty).map((x) => [x.id, x.label]));
    return (p: SharedPhoto) => cats.get(p.category) ?? '';
  }, [c.specialty]);
  const openPhoto = useSharedLightbox(
    (p) => store.photo(id, p.id),
    (p) => catLabel(p),
  );

  // The open tab lives in the address (`?tab=track`), replacing the entry so Back still leaves the page.
  const setTab = useCallback(
    (next: TabId) =>
      setParams(
        (cur) => {
          const p = new URLSearchParams(cur);
          if (next === 'overview') p.delete('tab');
          else p.set('tab', next);
          return p;
        },
        { replace: true },
      ),
    [setParams],
  );

  const stages = view.journey.stages;
  const stagesById = useMemo(() => new Map(stages.map((s) => [s.id, s])), [stages]);
  const planLabel = (rowId: string) => c.body.plan.find((r) => r.id === rowId)?.label ?? '';
  const whereOf = (p: ProposalView): string =>
    p.target.kind === 'stage_steps' ? (stagesById.get(p.target.stageId)?.title ?? t('team.proposal.thisStage')) : p.target.kind === 'plan_row' ? planLabel(p.target.rowId) || t('team.proposal.thisRow') : p.target.title;
  const leadName = drName(c.lead.name, i18n.language) || c.lead.name;
  const myStages = useMemo<StageView[]>(() => (view.viewerRole === 'contributor' ? stages.filter((s) => view.stages[s.id]?.canEdit) : []), [view, stages]);

  // What happened on the case, and what is new since the viewer's last visit (fixed for the whole visit, so the marks do not jump while reading).
  const lastSeen = useLastSeen(id, true);
  const joinedAt = view.members.find((m) => m.userId === viewer.userId)?.joinedAt ?? null;
  const since = lastSeen.loaded ? (lastSeen.before ?? joinedAt) : null;
  const feed = useMemo(() => activityFeed(view, c, viewer.userId, t, { since, say }), [view, c, viewer.userId, t, since, say]);
  const newCount = lastSeen.seen ? 0 : countNew(feed);
  const { markSeen, loaded: seenLoaded, seen: seenNow } = lastSeen;
  useEffect(() => {
    if (tab === 'activity' && seenLoaded && !seenNow) markSeen();
  }, [tab, seenLoaded, seenNow, markSeen]);

  // Bring the thing the viewer asked for into view as soon as its tab is on screen.
  useEffect(() => {
    if (!pending || pending.tab !== tab) return;
    const el = pending.waiting ? waitingRef.current : pending.stageId ? document.querySelector<HTMLElement>(`[data-stage="${pending.stageId.replace(/["\\]/g, '')}"]`) : null;
    el?.scrollIntoView?.({ behavior: scrollBehavior(), block: 'start' });
    el?.focus?.({ preventScroll: true });
    setPending(null);
  }, [pending, tab]);

  const goStage = useCallback(
    (stageId: string) => {
      setTab('track');
      setPending({ tab: 'track', stageId });
    },
    [setTab],
  );
  const review = () => {
    setTab('overview');
    setPending({ tab: 'overview', waiting: true });
  };
  // The lead's editor sends him here (`?review=1`) to answer the tooth-chart additions waiting for him: the Overview, scrolled to the box.
  const reviewAsked = params.get('review') === '1';
  useEffect(() => {
    if (!reviewAsked) return;
    setPending({ tab: 'overview', waiting: true });
    setParams(
      (cur) => {
        const p = new URLSearchParams(cur);
        p.delete('review');
        p.delete('tab');
        return p;
      },
      { replace: true },
    );
  }, [reviewAsked, setParams]);

  const commentStage = commentsFor ? stagesById.get(commentsFor) : undefined;
  const suggestStage = suggestFor ? stagesById.get(suggestFor) : undefined;
  const photoStage = photoFor ? stagesById.get(photoFor) : undefined;

  const waitingNote = (p: SharedPhoto): string | undefined => (p.waiting ? (isLead ? t('team.view.waitingLead') : t('team.view.waitingColleague', { lead: leadName })) : undefined);
  const actions: StageActions = {
    tick: (stage, step, status: StepStatus) => write({ type: 'step_status', stageId: stage.id, stepKey: step.key, status, ...(status === 'done' ? { doneAt: Date.now() } : {}) }),
    comments: (st) => setCommentsFor(st.id),
    suggest: (st) => setSuggestFor(st.id),
    addPhoto: (st) => setPhotoFor(st.id),
    openPhoto,
    waitingNote,
  };
  // The numbers of the three chapters: one reading per change of the case, the approved chart edits or the team's journey (see `useTeamCycle`).
  const { chainBody, cycle } = useTeamCycle(c.body, c.specialty, view, lang, c.findingWords);
  // The lead's way into the same chapter of his own case, when that case is on this device.
  const editHref = useCallback((chapter: ChapterTab) => (isLead && leadCase ? `/cases/${leadCase.id}/${chapter}` : null), [isLead, leadCase]);
  const data: PageData = { link, teamCaseId: id, c, view, viewerId: viewer.userId, lang, say, sayDerived, isLead, leadName, myStages, actions, decide: (p, d, note) => decide(p, d, note), writeChart, decideChart, whereOf, feed, goTab: setTab, review, goStage, chainBody, cycle, editHref, leadCaseId: isLead && leadCase ? leadCase.id : null };

  const leave = async () => {
    const ok = await confirmDialog({ title: t('team.view.leaveTitle'), body: t('team.view.leaveBody'), confirmLabel: t('team.view.leaveConfirm'), danger: true });
    if (!ok) return;
    try {
      await store.leave(id);
      toast(t('team.view.left'), { tone: 'ok' });
      nav('/cases/shared', { replace: true });
    } catch {
      toast(t('team.error.write'), { tone: 'error' });
    }
  };

  // The lead takes back one change made through the link for another app (its Activity line has the Undo).
  const undoLink = async (row: ActivityRow): Promise<void> => {
    if (!row.link || !store.undoLinkChange) return;
    try {
      const done = await store.undoLinkChange(id, row.link.entryId);
      toast(t(done ? 'team.link.activity.undoneToast' : 'team.link.activity.undoFailed'), { tone: done ? 'ok' : 'error' });
      reload();
    } catch {
      toast(t('team.link.activity.undoFailed'), { tone: 'error' });
    }
  };

  // A bell notice about a mention opens that stage's comments (`?comments=<stageId>`).
  const mentioned = useCommentsParam();
  useEffect(() => {
    if (mentioned) setCommentsFor(mentioned);
  }, [mentioned]);

  // The quick tour: by itself the first time this dentist sees a real shared case in this kind of role, and again from "How this page works".
  const tour = useTeamTour({ role: view.viewerRole, sample: !!c.sample, ready: !link });
  useEffect(() => {
    tourBus.open = tour.start;
    return () => {
      tourBus.open = null;
    };
  }, [tour.start]);
  const tourStages = useMemo(() => myStages.map((s) => s.title), [myStages]);

  return (
    <div className="mt-2 flex flex-col gap-5">
      {view.viewerRole && !link && (
        <TeamTour
          role={view.viewerRole}
          open={tour.open}
          onClose={(reason) => {
            tour.close(reason);
            setTab('overview');
          }}
          viewerName={drName(viewer.name, i18n.language) || viewer.name}
          leadName={leadName}
          myStages={tourStages}
          goTab={setTab}
          charts={view.canEditCharts && !c.sample}
        />
      )}
      <CaseHeader data={data} manageReady={isLead && !!leadCase} onManage={() => setManageOpen(true)} onLeave={() => void leave()} />

      {/* the case's pictures in one row, under the details card, whatever tab is open */}
      <PhotoBar data={data} onAll={() => setPhotosOpen(true)} />

      <div>
        <TeamTabs value={tab} onChange={setTab} numbers={cycle.chain} badges={{ activity: newCount }} />
        <div role="tabpanel" id={tabPanelId(tab)} aria-labelledby={tabButtonId(tab)} data-testid={`team-panel-${tab}`} className="mt-5">
          {tab === 'overview' && <OverviewPanel ref={waitingRef} data={data} />}
          {tab === 'diagnose' && <DiagnosePanel data={data} />}
          {tab === 'plan' && <PlanPanel data={data} />}
          {tab === 'track' && <TrackPanel data={data} />}
          {tab === 'activity' && <ActivityPanel rows={feed} onOpenStage={goStage} onUndo={isLead && store.undoLinkChange ? undoLink : undefined} />}
        </div>
      </div>

      <PhotosDialog data={data} open={photosOpen} onOpenChange={setPhotosOpen} />
      <CommentsSheet
        open={!!commentStage}
        onOpenChange={(o) => !o && setCommentsFor(null)}
        stageTitle={commentStage?.title ?? ''}
        comments={commentStage ? (view.stages[commentStage.id]?.comments ?? []) : []}
        viewerId={viewer.userId}
        canWrite={view.viewerRole === 'lead' || view.viewerRole === 'contributor'}
        members={link ? [] : view.members}
        onSend={(text, mentions) => write({ type: 'comment', stageId: commentStage!.id, text, ...(mentions?.length ? { mentions } : {}) })}
      />
      <SuggestSheet
        open={!!suggestStage}
        onOpenChange={(o) => !o && setSuggestFor(null)}
        stageTitle={suggestStage?.title ?? ''}
        steps={suggestStage?.steps ?? []}
        say={say}
        // The lead's own columns (the snapshot that came with the case), not this device's template of the same specialty.
        presets={suggestStage ? presetsFor(suggestStage, c.specialty) : []}
        direct={link}
        onSend={async (change: ProposalChange, reason: string) => {
          const ok = await write({ type: 'proposal', proposalId: uid(12), target: { kind: 'stage_steps', stageId: suggestStage!.id }, change, reason });
          if (ok) toast(t(link ? 'team.link.sheet.sent' : 'team.suggest.sent'), { tone: 'ok' });
          return ok;
        }}
      />
      <AddPhotoSheet
        open={!!photoStage}
        onOpenChange={(o) => !o && setPhotoFor(null)}
        stage={photoStage}
        say={say}
        lead={leadName}
        send={async (input) => {
          await store.addPhoto(id, input);
          reload();
        }}
      />
      {isLead && leadCase && <InviteDialog open={manageOpen} onOpenChange={setManageOpen} c={leadCase} />}
    </div>
  );
}

function PendingInvite({ caseId, inviteId }: { caseId: string; inviteId: string }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<null | 'gone' | 'retry'>(null);
  const accept = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await teamApi.acceptInvite(inviteId);
      nudgeTeam();
      nav(`/cases/shared/${caseId}`, { replace: true });
    } catch (e) {
      setProblem(isApiError(e) && e.status === 404 ? 'gone' : 'retry');
      setBusy(false);
    }
  };
  return (
    <EmptyState
      icon={<Users className="size-7" aria-hidden />}
      title={t('team.inviteAccept.title')}
      body={
        <>
          <span className="block">{t('team.inviteAccept.body')}</span>
          {problem && <span role="alert" className="mt-2 block text-[13.5px] font-medium text-danger">{t(problem === 'gone' ? 'team.inviteAccept.failed' : 'team.inviteAccept.retry')}</span>}
        </>
      }
      action={<Button variant="primary" size="lg" loading={busy} onClick={() => void accept()}>{t('team.inviteAccept.button')}</Button>}
    />
  );
}

/** One shared case (see `CasePage`), or the calm page that says why it cannot be shown yet: loading, gone, locked on this device, or an error with a retry. */
export default function SharedCaseView() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const invite = params.get('invite');
  const api = useSharedCase(id);
  const { state, view, reload, locked } = api;

  const back = (
    <Link to="/cases/shared" className="-ms-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-[14px] font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink">
      <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
      {t('team.back')}
    </Link>
  );
  const frame = (children: ReactNode) => (
    <div className="mx-auto w-full max-w-[1000px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10 xl:max-w-[1240px]">
      {back}
      {children}
    </div>
  );

  if (state.kind === 'loading')
    return frame(<div role="status" aria-busy aria-label={t('common.loading')} className="mt-4 h-64 animate-pulse rounded-[var(--radius)] bg-surface-2 motion-reduce:animate-none" />);
  if (invite && SHARE_ID_RE.test(invite)) return frame(<PendingInvite caseId={id} inviteId={invite} />);
  if (state.kind === 'missing')
    return frame(
      <EmptyState
        icon={<Users className="size-7" aria-hidden />}
        title={t('team.missing.title')}
        body={t('team.missing.body')}
        action={
          <Link to="/cases/shared" className="inline-flex h-11 items-center rounded-xl bg-accent px-5 text-[14.5px] font-semibold text-on-accent hover:bg-accent-hover">
            {t('team.back')}
          </Link>
        }
      />,
    );
  if (locked) return frame(<LockedCase id={id} />);
  if (state.kind !== 'ready' || !view)
    return frame(
      <EmptyState
        icon={<TriangleAlert className="size-7" aria-hidden />}
        title={t('team.error.open')}
        action={
          <Button variant="primary" icon={<RotateCw className="size-4" />} onClick={reload}>
            {t('common.retry')}
          </Button>
        }
      />,
    );
  return frame(<CasePage id={id} api={{ ...api, state, view }} />);
}

/**
 * The same case page inside another company's system (the link for another app, route `/e/:id`): the case id is the link's, there is no way back to a list and no app around it, and the
 * padding is small (the frame may be a narrow box). The store and the viewer come from `TeamFrameContext` (see `link/AppLinkPage.tsx`).
 */
function SharedCaseFrame({ id, onShown }: { id: string; onShown?: () => void }) {
  const { t } = useTranslation();
  const api = useSharedCase(id);
  const { state, view, reload } = api;
  // The page has something to show (the case, or its calm message): the caller may take its loading screen away.
  const shown = state.kind !== 'loading';
  useEffect(() => {
    if (shown) onShown?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  const frame = (children: ReactNode) => <div className="mx-auto w-full max-w-[1000px] px-3 py-3 sm:px-4 sm:py-4" data-testid="link-frame">{children}</div>;
  if (state.kind === 'loading') return frame(<div role="status" aria-busy aria-label={t('common.loading')} className="h-64 animate-pulse rounded-[var(--radius)] bg-surface-2 motion-reduce:animate-none" />);
  if (state.kind === 'missing') return frame(<EmptyState icon={<Users className="size-7" aria-hidden />} title={t('team.link.gone.title')} body={t('team.link.gone.body')} />);
  if (state.kind !== 'ready' || !view)
    return frame(
      <EmptyState
        icon={<TriangleAlert className="size-7" aria-hidden />}
        title={t('team.error.open')}
        action={
          <Button variant="primary" icon={<RotateCw className="size-4" />} onClick={reload}>
            {t('common.retry')}
          </Button>
        }
      />,
    );
  return frame(<CasePage id={id} api={{ ...api, state, view }} link />);
}
