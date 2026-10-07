import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, ChevronLeft, CircleCheck, CircleMinus, Circle, Info, KeyRound, Lightbulb, LogOut, MessageCircle, Camera, RotateCw, Settings2, TriangleAlert, Users } from 'lucide-react';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { uid } from '@/lib/text';
import { Avatar } from '@/features/support/parts';
import { formatDate } from '@/features/billing/logic';
import { JourneyTimeline } from '@/features/cases/editor/JourneyTimeline';
import type { StageView, StepStatus } from '@/features/cases/journey';
import { slotKey } from '@/features/templates/identity';
import { photoCategoriesFor, type Specialty } from '@/features/specialties/catalog';
import { useRelativeTime } from '@/lib/hooks';
import { Button, Card, EmptyState, PageHeader, cx } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { CommentsSheet } from './CommentsSheet';
import { InviteDialog } from './InviteDialog';
import { ProposalCard } from './ProposalCard';
import { SuggestSheet } from './SuggestSheet';
import { MemberStack, RoleChip, SampleBadge } from './parts';
import { drName } from './names';
import { OpenWithPassword } from './OpenWithPassword';
import { ledCaseOf } from './keys';
import type { ProposalChange, StageTeamInfo, TeamMember, TeamView } from './journal';
import type { SharedPhoto } from './store';
import { StopRemoteButton } from './StopRemoteButton';
import { useSharedCase, useSharedList, useTeamStore } from './useTeam';
import { AddPhotoSheet } from './view/AddPhotoSheet';
import { ClinicalRead, PatientBlock } from './view/clinical';
import { ExportSection } from './view/ExportSection';
import { PhotoTile, layoutPhotos, useSharedLightbox } from './view/photos';

/** The steps a colleague may be offered for a stage: the stage's own presets (a phase's column, or all of an added stage's specialty). */
export function presetsFor(stage: StageView, sp: Pick<Specialty, 'steps'>, specialtyOf: (id: string) => Pick<Specialty, 'steps'> = getSpecialty): string[] {
  if (stage.kind === 'added') return stage.noSuggest ? [] : [...new Set(specialtyOf(stage.specialty).steps.flatMap((col) => col.presets))];
  const slot = stage.id.slice(2);
  return sp.steps.find((col, i) => slotKey(col, i) === slot)?.presets ?? [];
}

const NEXT: Record<StepStatus, StepStatus> = { planned: 'done', done: 'skipped', skipped: 'planned' };
const ROLE_ORDER = { before: 0, during: 1, after: 2 } as const;
const DAY = 86_400_000;

function StatusIcon({ status }: { status: StepStatus }) {
  if (status === 'done') return <CircleCheck className="size-[22px] text-ok" aria-hidden />;
  if (status === 'skipped') return <CircleMinus className="size-[22px] text-ink-3" aria-hidden />;
  return <Circle className="size-[22px] text-ink-3" aria-hidden />;
}

function Step({ stage, step, canEdit, onTap }: { stage: StageView; step: StageView['steps'][number]; canEdit: boolean; onTap: (status: StepStatus) => void }) {
  const { t, i18n } = useTranslation();
  const word = t(`team.step.${step.status}`);
  const date = step.doneAt ? new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' }).format(new Date(step.doneAt)) : null;
  const label = (
    <>
      <span className={cx('min-w-0 flex-1 break-words text-start text-[14.5px]', step.status === 'planned' ? 'text-ink' : 'text-ink-2', step.status === 'skipped' && 'line-through')}>{step.text}</span>
      {date && <span className="shrink-0 text-[12.5px] text-ink-3 tnum">{date}</span>}
    </>
  );
  return (
    <li data-step={step.key} data-status={step.status}>
      {canEdit ? (
        <button
          type="button"
          onClick={() => onTap(NEXT[step.status])}
          aria-label={t('team.step.change', { step: step.text, status: word })}
          className="flex min-h-11 w-full items-center gap-3 rounded-lg px-1 transition-[background-color] duration-150 hover:bg-surface-2"
        >
          <StatusIcon status={step.status} />
          {label}
        </button>
      ) : (
        <div className="flex min-h-11 items-center gap-3 px-1" title={stage.title}>
          <StatusIcon status={step.status} />
          {label}
          <span className="sr-only">{word}</span>
        </div>
      )}
    </li>
  );
}

function StageCard({
  stage,
  index,
  info,
  view,
  photos,
  canAddPhoto,
  waitingNote,
  onTick,
  onComments,
  onSuggest,
  onAddPhoto,
  onOpenPhoto,
}: {
  stage: StageView;
  index: number;
  info: StageTeamInfo;
  view: TeamView;
  photos: SharedPhoto[];
  canAddPhoto: boolean;
  waitingNote: (p: SharedPhoto) => string | undefined;
  onTick: (stage: StageView, step: StageView['steps'][number], status: StepStatus) => void;
  onComments: (stage: StageView) => void;
  onSuggest: (stage: StageView) => void;
  onAddPhoto: (stage: StageView) => void;
  onOpenPhoto: (list: SharedPhoto[], index: number) => void;
}) {
  const { t } = useTranslation();
  const owners = info.owners.map((m) => m.name).join(', ');
  const stepText = useMemo(() => new Map(stage.steps.map((s) => [s.key, s.text])), [stage.steps]);
  const sorted = useMemo(() => [...photos].sort((a, b) => ROLE_ORDER[a.role ?? 'during'] - ROLE_ORDER[b.role ?? 'during']), [photos]);
  const labelOf = (p: SharedPhoto, n: number) => t('team.view.photoLabel', { what: [p.stepKey ? stepText.get(p.stepKey) : '', p.role ? t(`team.view.${p.role}`) : ''].filter(Boolean).join(', ') || stage.title, n: n + 1, total: sorted.length });
  return (
    <Card as="section" aria-label={stage.title} data-stage={stage.id} data-state={stage.state} className="p-4 sm:p-5">
      <div className="mb-2 flex items-center gap-2.5">
        <span className={cx('grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-bold', stage.state === 'done' ? 'bg-ok-soft text-ok' : 'bg-accent-soft text-accent-text')}>
          {stage.state === 'done' ? <Check className="size-3.5" aria-hidden /> : index + 1}
        </span>
        <h3 className="min-w-0 flex-1 break-words text-[14.5px] font-bold text-ink">{stage.title}</h3>
        {stage.total > 0 && (
          <span className="shrink-0 text-[13px] font-semibold text-ink-2 tnum" aria-hidden>
            {t('team.stepsShort', { done: stage.done, total: stage.total })}
          </span>
        )}
      </div>
      {owners && <p className="mb-2 text-[12.5px] text-ink-3">{t('team.stage.owner', { names: owners })}</p>}
      {stage.steps.length === 0 ? (
        <p className="py-2 text-[13.5px] text-ink-3">{t('team.stage.noSteps')}</p>
      ) : (
        <ul className="flex flex-col">
          {stage.steps.map((s) => (
            <Step key={s.key} stage={stage} step={s} canEdit={info.canEdit} onTap={(status) => onTick(stage, s, status)} />
          ))}
        </ul>
      )}
      {!info.canEdit && view.viewerRole && stage.steps.length > 0 && <p className="mt-1 text-[12.5px] text-ink-3">{view.viewerRole === 'viewer' ? t('team.stage.viewOnly') : t('team.stage.notYours')}</p>}
      {sorted.length > 0 && (
        <div className="mt-3" data-testid="stage-photos">
          <h4 className="mb-1.5 text-[12.5px] font-semibold text-ink-3">{t('team.view.stagePhotos')}</h4>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {sorted.map((p, i) => (
              <PhotoTile key={p.id} photo={p} label={labelOf(p, i)} note={waitingNote(p)} onOpen={() => onOpenPhoto(sorted, i)} />
            ))}
          </ul>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
        <Button variant="secondary" icon={<MessageCircle className="size-4" />} onClick={() => onComments(stage)}>
          {t('team.comments.button', { count: info.commentCount })}
        </Button>
        {view.canPropose && (
          <Button variant="secondary" icon={<Lightbulb className="size-4" />} onClick={() => onSuggest(stage)}>
            {t('team.suggest.button')}
          </Button>
        )}
        {canAddPhoto && (
          <Button variant="secondary" icon={<Camera className="size-4" />} aria-label={t('team.view.addPhotoLabel', { stage: stage.title })} onClick={() => onAddPhoto(stage)}>
            {t('team.view.addPhoto')}
          </Button>
        )}
      </div>
    </Card>
  );
}

function Team({ members, viewerId }: { members: readonly TeamMember[]; viewerId: string }) {
  const { t, i18n } = useTranslation();
  return (
    <Card className="p-4 sm:p-5">
      <h2 className="mb-3 text-[15px] font-bold text-ink">{t('team.members.title')}</h2>
      <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {members.map((m) => {
          const sp = m.specialty ? getSpecialty(m.specialty) : null;
          return (
            <li key={m.userId} className="flex min-h-11 items-center gap-3">
              <Avatar kind="person" name={m.name} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold text-ink">
                  {m.name}
                  {m.userId === viewerId && <span className="ms-1.5 font-normal text-ink-3">{t('team.members.you')}</span>}
                </div>
                {sp && <div className="truncate text-[12.5px] text-ink-3">{i18n.language === 'ar' && sp.nameAr ? sp.nameAr : sp.name}</div>}
              </div>
              <RoleChip role={m.role} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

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

/**
 * One shared case: the pictures, the clinical content (read only), the journey with the team's ticks folded in, a card per stage, the team's suggestions,
 * and, when the lead allows it, a colleague's own export. What each person may do comes from `teamView` (never from the screen): the lead decides on
 * suggestions, a contributor ticks and adds pictures on the stages they own and suggests everywhere else, a viewer only reads. Every action is shown at once
 * and never blocks the screen.
 */
export default function SharedCaseView() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const store = useTeamStore();
  const rel = useRelativeTime();
  const { state, view, viewer, reload, write, decide, locked } = useSharedCase(id);
  const [commentsFor, setCommentsFor] = useState<string | null>(null);
  const [suggestFor, setSuggestFor] = useState<string | null>(null);
  const [photoFor, setPhotoFor] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [leadCase, setLeadCase] = useState<CaseRecord | null>(null);
  const ar = i18n.language === 'ar';
  const lang: 'en' | 'ar' = ar ? 'ar' : 'en';

  const isLead = view?.viewerRole === 'lead';
  // The lead's own case (for "Manage sharing"): looked up on this device by the team case id.
  useEffect(() => {
    if (!isLead) return setLeadCase(null);
    let live = true;
    void ledCaseOf(id).then((c) => live && setLeadCase(c ?? null), () => live && setLeadCase(null));
    return () => {
      live = false;
    };
  }, [isLead, id]);

  const catLabel = useMemo(() => {
    if (state.kind !== 'ready') return () => '';
    const cats = new Map(photoCategoriesFor(state.data.specialty).map((x) => [x.id, x.label]));
    return (p: SharedPhoto) => cats.get(p.category) ?? '';
  }, [state]);
  const openPhoto = useSharedLightbox(
    (p) => store.photo(id, p.id),
    (p) => catLabel(p),
  );

  const stagesById = useMemo(() => new Map((view?.journey.stages ?? []).map((s) => [s.id, s])), [view]);
  const planLabel = (rowId: string) => (state.kind === 'ready' ? (state.data.body.plan.find((r) => r.id === rowId)?.label ?? '') : '');

  const back = (
    <Link to="/cases/shared" className="-ms-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-[14px] font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink">
      <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
      {t('team.back')}
    </Link>
  );
  const frame = (children: ReactNode) => (
    <div className="mx-auto w-full max-w-[1000px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      {back}
      {children}
    </div>
  );

  if (state.kind === 'loading')
    return frame(<div role="status" aria-busy aria-label={t('common.loading')} className="mt-4 h-64 animate-pulse rounded-[var(--radius)] bg-surface-2 motion-reduce:animate-none" />);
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
  if (state.kind === 'error' || !view)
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

  const c = state.data;
  const title = ar && c.titleAr ? c.titleAr : c.title;
  const stages = view.journey.stages;
  const open = view.proposals.filter((p) => p.state === 'open');
  const decided = view.proposals.filter((p) => p.state !== 'open').slice(-5);
  const whereOf = (p: (typeof view.proposals)[number]): string =>
    p.target.kind === 'stage_steps' ? (stagesById.get(p.target.stageId)?.title ?? t('team.proposal.thisStage')) : p.target.kind === 'plan_row' ? planLabel(p.target.rowId) || t('team.proposal.thisRow') : p.target.title;
  const leadName = drName(c.lead.name, i18n.language) || c.lead.name;

  const commentStage = commentsFor ? stagesById.get(commentsFor) : undefined;
  const suggestStage = suggestFor ? stagesById.get(suggestFor) : undefined;
  const photoStage = photoFor ? stagesById.get(photoFor) : undefined;

  const tick = (stage: StageView, step: StageView['steps'][number], status: StepStatus) =>
    void write({ type: 'step_status', stageId: stage.id, stepKey: step.key, status, ...(status === 'done' ? { doneAt: Date.now() } : {}) });

  const layout = layoutPhotos(c.photos, c.body, c.specialty);
  const shown = [...(layout.pair ? [layout.pair.before, layout.pair.after].filter((x): x is SharedPhoto => !!x) : []), ...layout.groups.flatMap((g) => g.items)];
  const waitingNote = (p: SharedPhoto): string | undefined => (p.waiting ? (isLead ? t('team.view.waitingLead') : t('team.view.waitingColleague', { lead: leadName })) : undefined);
  const nearEnd = c.endsAt !== null && c.endsAt - Date.now() <= 30 * DAY;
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

  const photoSection = (
    <Card as="section" aria-labelledby="team-photos" className="flex flex-col gap-4 p-4 sm:p-5" data-testid="photos-section">
      <h2 id="team-photos" className="text-[15px] font-bold text-ink">
        {t('team.view.photosTitle')}
      </h2>
      {shown.length === 0 && <p className="text-[13.5px] text-ink-3">{t('team.view.photosNone')}</p>}
      {layout.pair && (
        <div>
          <h3 className="mb-1.5 text-[12.5px] font-semibold text-ink-3">{t('team.view.beforeAfter')}</h3>
          <ul className="grid grid-cols-2 gap-2 sm:max-w-md">
            {[layout.pair.before, layout.pair.after].map((p, k) =>
              p ? (
                <PhotoTile
                  key={p.id}
                  photo={p}
                  label={t('team.view.photoLabel', { what: t(k === 0 ? 'team.view.before' : 'team.view.after'), n: shown.indexOf(p) + 1, total: shown.length })}
                  note={waitingNote(p)}
                  onOpen={() => openPhoto(shown, shown.indexOf(p))}
                />
              ) : null,
            )}
          </ul>
        </div>
      )}
      {layout.groups.map((g) => (
        <div key={g.id} data-photo-group={g.id}>
          <h3 className="mb-1.5 text-[12.5px] font-semibold text-ink-3">{g.label || t('team.view.photosTitle')}</h3>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
            {g.items.map((p) => (
              <PhotoTile
                key={p.id}
                photo={p}
                label={t('team.view.photoLabel', { what: g.label || t('team.view.photosTitle'), n: shown.indexOf(p) + 1, total: shown.length })}
                note={waitingNote(p)}
                onOpen={() => openPhoto(shown, shown.indexOf(p))}
              />
            ))}
          </ul>
        </div>
      ))}
    </Card>
  );

  return frame(
    <div className="mt-2 flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        {/* The page header also carries the sync and bell icons on a phone (every page of the app shell has them). */}
        <PageHeader
          title={title}
          actions={
            isLead ? (
              leadCase && (
                <Button variant="secondary" icon={<Settings2 className="size-4" aria-hidden />} onClick={() => setManageOpen(true)} data-testid="manage-sharing">
                  {t('team.view.manage')}
                </Button>
              )
            ) : (
              <Button variant="secondary" icon={<LogOut className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => void leave()} data-testid="leave-case">
                {t('team.view.leave')}
              </Button>
            )
          }
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13.5px] text-ink-3">
          {c.sample && <SampleBadge />}
          <span>{view.viewerRole === 'lead' ? t('team.card.ledByYou') : t('team.card.ledBy', { name: c.lead.name })}</span>
          {view.viewerRole && <RoleChip role={view.viewerRole} you />}
          <MemberStack members={view.members} />
          {view.lastActivity !== null && <span data-testid="updated">{t('team.view.updated', { when: rel(view.lastActivity) })}</span>}
        </div>
        {nearEnd && c.endsAt !== null && (
          <p className="text-[13px] font-medium text-warn" data-testid="ends">
            {t('team.view.ends', { date: formatDate(c.endsAt, i18n.language, false) })}
          </p>
        )}
        {c.sample && (
          <p className="flex items-start gap-2 text-[13px] leading-snug text-ink-3">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('team.previewNote')}
          </p>
        )}
      </header>

      {(open.length > 0 || decided.length > 0) && (
        <section aria-labelledby="team-proposals" className="flex flex-col gap-3">
          <h2 id="team-proposals" className="text-[18px] font-bold leading-tight text-ink">
            {t('team.proposals.title')}
          </h2>
          {open.length === 0 && <p className="text-[13.5px] text-ink-3">{t('team.proposals.none')}</p>}
          <div className="flex flex-col gap-3">
            {open.map((p) => (
              <ProposalCard key={p.proposalId} p={p} where={whereOf(p)} canDecide={view.canDecide} onDecide={(pr, d, note) => decide(pr, d, note)} />
            ))}
            {decided.map((p) => (
              <ProposalCard key={p.proposalId} p={p} where={whereOf(p)} canDecide={false} onDecide={async () => false} />
            ))}
          </div>
        </section>
      )}

      {!c.sample && photoSection}
      <PatientBlock body={c.body} show={c.showPatient} />
      <ClinicalRead body={c.body} sp={c.specialty} lang={lang} />

      <Card className="p-4 sm:p-5">
        <JourneyTimeline stages={stages} />
        <p className="mt-3 text-[14px] font-semibold text-ink" aria-live="polite">
          {view.journey.next ? t('journey.next', { step: view.journey.next.text }) : view.journey.complete ? t('journey.allDone') : t('journey.firstStep')}
        </p>
      </Card>

      <div className="flex flex-col gap-4">
        {stages.map((s, i) => (
          <StageCard
            key={s.id}
            stage={s}
            index={i}
            info={view.stages[s.id]!}
            view={view}
            photos={c.photos.filter((p) => p.stageId === s.id)}
            canAddPhoto={view.viewerRole === 'contributor' && view.stages[s.id]!.canEdit}
            waitingNote={waitingNote}
            onTick={tick}
            onComments={(st) => setCommentsFor(st.id)}
            onSuggest={(st) => setSuggestFor(st.id)}
            onAddPhoto={(st) => setPhotoFor(st.id)}
            onOpenPhoto={(list, i2) => openPhoto(list, i2)}
          />
        ))}
      </div>

      <Team members={view.members} viewerId={viewer.userId} />

      {!isLead && !c.sample && <ExportSection teamCaseId={id} allowExport={c.allowExport} />}

      <CommentsSheet
        open={!!commentStage}
        onOpenChange={(o) => !o && setCommentsFor(null)}
        stageTitle={commentStage?.title ?? ''}
        comments={commentStage ? (view.stages[commentStage.id]?.comments ?? []) : []}
        viewerId={viewer.userId}
        canWrite={view.viewerRole === 'lead' || view.viewerRole === 'contributor'}
        onSend={(text) => write({ type: 'comment', stageId: commentStage!.id, text })}
      />
      <SuggestSheet
        open={!!suggestStage}
        onOpenChange={(o) => !o && setSuggestFor(null)}
        stageTitle={suggestStage?.title ?? ''}
        steps={suggestStage?.steps ?? []}
        // The lead's own columns (the snapshot that came with the case), not this device's template of the same specialty.
        presets={suggestStage ? presetsFor(suggestStage, c.specialty) : []}
        onSend={async (change: ProposalChange, reason: string) => {
          const ok = await write({ type: 'proposal', proposalId: uid(12), target: { kind: 'stage_steps', stageId: suggestStage!.id }, change, reason });
          if (ok) toast(t('team.suggest.sent'), { tone: 'ok' });
          return ok;
        }}
      />
      <AddPhotoSheet
        open={!!photoStage}
        onOpenChange={(o) => !o && setPhotoFor(null)}
        stage={photoStage}
        lead={leadName}
        send={async (input) => {
          await store.addPhoto(id, input);
          reload();
        }}
      />
      {isLead && leadCase && <InviteDialog open={manageOpen} onOpenChange={setManageOpen} c={leadCase} />}
    </div>,
  );
}
