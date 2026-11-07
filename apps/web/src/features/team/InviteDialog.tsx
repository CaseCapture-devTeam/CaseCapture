import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import type { TeamEmailInviteDto } from '@casecapture/shared';
import { CircleCheck, CloudOff, LoaderCircle, RotateCw, ShieldAlert, TriangleAlert, Users } from 'lucide-react';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { useSession } from '@/features/auth/session';
import { formatDate } from '@/features/billing/logic';
import { deriveJourney } from '@/features/cases/journey';
import { OutOfCasesCard } from '@/features/cases/editor/ExportCharge';
import { copyText } from '@/features/export/deliver';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { useQuota } from '@/features/sync/useQuota';
import { useRelativeTime } from '@/lib/hooks';
import { db } from '@/storage/db';
import { Button, Checkbox } from '@/ui/primitives';
import { Dialog, confirmDialog, toast } from '@/ui/overlays';
import { PushCard } from '@/features/push/PushCard';
import { InviteForm, InviteLinkCard } from './dialog/InviteForm';
import { MemberList, PendingLinks, type Loadable } from './dialog/People';
import { ProblemBox, SwitchRow, TruthList } from './dialog/bits';
import type { TeamMember } from './journal';
import { syncNow as engineSync, useCaseSync } from './lead/engine';
import { planTeamCost } from './lead/cost';
import { useUploadProgress } from './lead/progress';
import { TeamShareError } from './lead/share';
import { sharedCaseRoute } from './links';
import { useTeamChipData } from './teamChipData';
import { TeamCostLine, teamCostText } from './TeamCostLine';
import type { Invite, ShareOptions } from './store';
import { useViewer, useTeamStore } from './useTeam';
import { useTeamNudge } from './cache';
import { isSample } from '@/features/sample/flag';
import { SampleBlockedDialog } from '@/features/sample/SampleBlocked';

type Problem =
  | { kind: 'offline' | 'limit' | 'elsewhere' | 'error' | 'notFound' | 'publishLater' | 'pictures' }
  | { kind: 'blocked'; reason: 'trial_exhausted' | 'limit_reached' };

const problemOf = (e: unknown): Problem => {
  if (e instanceof TeamShareError) {
    if (e.why === 'no_allowance') return { kind: 'blocked', reason: e.reason ?? 'limit_reached' };
    if (e.why === 'not_found') return { kind: 'notFound' };
    return { kind: e.why };
  }
  return { kind: 'error' };
};

export interface InviteDialogProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  c: CaseRecord;
  /** Opened from the Specialist field: this colleague is picked at once for "Invite a dentist on CaseCapture", with `stageId` ticked. */
  forUser?: { userId: string; name: string };
  stageId?: string;
  /** Round 7, "Approve" on a colleague's suggestion: the dentist's name (`forUser`) or the typed address (`forEmail`) is filled in, and the invitation approves this suggestion. */
  forEmail?: string;
  suggestionId?: string;
  /** A suggestion's words for the top of the dialog ("Dr Nour suggested Dr Sara Adel. Choose what they may do, then invite them."). */
  note?: string;
  /** The colleague was added (by name) or the invitation by e-mail went: the caller closes the dialog and refreshes. */
  onInvited?: () => void;
}

/**
 * The lead's hub for a case. Not shared yet: what sharing means, what colleagues may see and do, the consent reminder, the cost, and the button. Shared: how
 * the shared copy is doing, the two switches, a new invite link, the links waiting, the colleagues, and "Stop sharing". Nothing readable about the case or
 * the patient reaches the server (the engine under it seals everything), and the invite link, which carries the key, is shown only here.
 */
/** A sample case is never shared: it shows one plain line instead (features/sample). */
export function InviteDialog(props: InviteDialogProps) {
  return isSample(props.c) ? <SampleBlockedDialog open={props.open} onOpenChange={props.onOpenChange} kind="invite" specialty={props.c.specialty} /> : <InviteDialogOf {...props} />;
}

function InviteDialogOf({ open, onOpenChange, c, forUser, stageId, forEmail, suggestionId, note, onInvited }: InviteDialogProps) {
  const { t, i18n } = useTranslation();
  const store = useTeamStore();
  const viewer = useViewer();
  const online = useSession((s) => s.online);
  const { claims, pending } = useQuota();
  const sp = getSpecialty(c.specialty);
  // The saved case is the truth about whether it is shared (the editor's copy follows it a moment later).
  const saved = useLiveQuery(() => db.cases.get(c.id), [c.id]);
  const cur = saved ?? c;
  const team = cur.team;
  const [sharing, setSharing] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const mode: 'share' | 'hub' = team && !sharing ? 'hub' : 'share';

  /* ---- the share step ---- */
  const [showPatient, setShowPatient] = useState(false);
  const [allowExport, setAllowExport] = useState(true);
  const [consent, setConsent] = useState(false);
  const [faces, setFaces] = useState(false);
  useEffect(() => {
    if (!open || mode !== 'share') return;
    let live = true;
    void db.photos
      .where('caseId')
      .equals(c.id)
      .toArray()
      .then((rows) => {
        const face = new Set(photoCategoriesFor(sp).filter((x) => x.kind === 'face' || x.kind === 'profile').map((x) => x.id));
        if (live) setFaces(rows.some((p) => p.category !== 'unused' && face.has(p.category)));
      })
      .catch(() => live && setFaces(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, c.id]);
  const plan = useMemo(() => planTeamCost(claims, cur, Date.now(), pending), [claims, cur, pending]);
  const mustPay = plan.kind !== 'paid';
  const upload = useUploadProgress((s) => s.cases[c.id]);
  const needConsent = faces && !consent;
  const canShare = online && !sharing && !(mustPay && plan.kind === 'blocked') && !needConsent;

  const run = async (opts: ShareOptions, after?: () => void) => {
    setProblem(null);
    setSharing(true);
    try {
      await store.share(c.id, opts);
      after?.();
    } catch (e) {
      const p = problemOf(e);
      // The share can stop AFTER the case was made (the first upload could not finish): it is then shared and the engine finishes it.
      const now = await db.cases.get(c.id).catch(() => undefined);
      setProblem(now?.team && (p.kind === 'offline' || p.kind === 'error') ? { kind: 'publishLater' } : p);
    } finally {
      setSharing(false);
    }
  };
  const share = () => void run({ showPatient, allowExport }, () => toast(t('team.dialog.shared'), { tone: 'ok' }));

  // The sharing dialog opens fresh every time.
  useEffect(() => {
    if (!open) return;
    setProblem(null);
    setConsent(false);
    setShowPatient(false);
    setAllowExport(true);
  }, [open]);

  /* ---- the hub ---- */
  const sync = useCaseSync(c.id);
  const syncNow = useCallback((id: string) => (store.syncNow ? store.syncNow(id) : engineSync(id).then(() => undefined)), [store]);
  const nudge = useTeamNudge((s) => s.n);
  const chip = useTeamChipData(team?.id);
  const rel = useRelativeTime();
  const stages = useMemo(() => (open && team ? deriveJourney(cur, sp, { untitled: (n) => t('journey.untitled', { n }) }).stages : []), [open, team, cur, sp, t]);
  const stageList = useMemo(() => stages.map((s) => ({ id: s.id, title: s.title })), [stages]);
  const [members, setMembers] = useState<Loadable<TeamMember[]>>('loading');
  const [invites, setInvites] = useState<Loadable<Invite[]>>('loading');
  const [emailInvites, setEmailInvites] = useState<Loadable<TeamEmailInviteDto[]>>('loading');
  const [busyMember, setBusyMember] = useState<string | null>(null);
  const [fresh, setFresh] = useState<Invite | null>(null);
  const [freshFailed, setFreshFailed] = useState(false);
  const freshRef = useRef<HTMLDivElement>(null);
  const [optionBusy, setOptionBusy] = useState(false);

  const loadPeople = useCallback(() => {
    store.listMembers(c.id).then(setMembers, () => setMembers('error'));
    store.listInvites(c.id).then(setInvites, () => setInvites('error'));
    store.listEmailInvites(c.id).then(setEmailInvites, () => setEmailInvites('error'));
  }, [store, c.id]);
  const hubOn = open && mode === 'hub';
  useEffect(() => {
    if (hubOn) loadPeople();
  }, [hubOn, loadPeople, nudge]);
  // Opening the dialog is one of the moments the engine looks for news.
  const opened = useRef(false);
  useEffect(() => {
    if (!hubOn) {
      opened.current = false;
      return;
    }
    if (opened.current) return;
    opened.current = true;
    void syncNow(c.id).catch(() => undefined);
  }, [hubOn, c.id, syncNow]);
  /** "Update now": look for news, then read who is on the case again (a colleague who has only joined writes nothing the engine would report). */
  const updateNow = useCallback(async () => {
    await syncNow(c.id).catch(() => undefined);
    loadPeople();
  }, [syncNow, c.id, loadPeople]);

  /** "Deliver now": one pass of the engine (it locks the key for every device the colleague has registered), then read who has a key again. */
  const deliverNow = useCallback(
    async (m: TeamMember): Promise<'delivered' | 'waiting' | 'failed'> => {
      try {
        await syncNow(c.id);
        const fresh = await store.listMembers(c.id);
        setMembers(fresh);
        return fresh.find((x) => x.userId === m.userId)?.keyReady === false ? 'waiting' : 'delivered';
      } catch {
        return 'failed';
      }
    },
    [syncNow, c.id, store],
  );

  const changeOption = async (opts: Partial<ShareOptions>) => {
    setOptionBusy(true);
    try {
      await store.setOptions(c.id, opts);
    } catch {
      toast(t('team.dialog.optionError'), { tone: 'error' });
    } finally {
      setOptionBusy(false);
    }
  };
  const onShowPatient = async (on: boolean) => {
    if (on) {
      const ok = await confirmDialog({ title: t('team.dialog.showPatientOnTitle'), body: t('team.dialog.showPatientOnBody'), confirmLabel: t('team.dialog.showPatientOnConfirm') });
      if (!ok) return;
    }
    await changeOption({ showPatient: on });
  };

  const changeRole = async (m: TeamMember, role: 'viewer' | 'contributor') => {
    if ((m.role === 'viewer' ? 'viewer' : 'contributor') === role) return;
    setBusyMember(m.userId);
    try {
      await store.updateMember(c.id, m.userId, { role });
      toast(t('team.dialog.roleSaved'), { tone: 'ok' });
    } catch {
      toast(t('team.dialog.optionError'), { tone: 'error' });
    } finally {
      setBusyMember(null);
      loadPeople();
    }
  };
  /** The stages a colleague owns, saved at once (the list calls this after a short pause): true when it worked. */
  const changeStages = async (m: TeamMember, stageIds: string[]): Promise<boolean> => {
    try {
      await store.updateMember(c.id, m.userId, { stageIds });
      toast(t('team.dialog.roleSaved'), { tone: 'ok' });
      return true;
    } catch {
      toast(t('team.dialog.optionError'), { tone: 'error' });
      return false;
    } finally {
      loadPeople();
    }
  };
  /** "May edit the tooth charts", saved at once: true when it worked. */
  const changeCharts = async (m: TeamMember, on: boolean): Promise<boolean> => {
    try {
      await store.updateMember(c.id, m.userId, { charts: on });
      toast(t('team.dialog.roleSaved'), { tone: 'ok' });
      return true;
    } catch {
      toast(t('team.dialog.optionError'), { tone: 'error' });
      return false;
    } finally {
      loadPeople();
    }
  };
  const removeMember = async (m: TeamMember) => {
    const ok = await confirmDialog({ title: t('team.dialog.removeTitle', { name: m.name }), body: t('team.dialog.removeBody'), confirmLabel: t('team.dialog.removeConfirm'), danger: true });
    if (!ok) return;
    setBusyMember(m.userId);
    try {
      await store.revoke(c.id, m.userId);
      setMembers((cur2) => (Array.isArray(cur2) ? cur2.filter((x) => x.userId !== m.userId) : cur2));
      toast(t('team.dialog.removed', { name: m.name }), { tone: 'ok' });
    } catch {
      toast(t('team.error.write'), { tone: 'error' });
    } finally {
      setBusyMember(null);
    }
  };
  const copyInvite = async (i: Invite) => {
    if (await copyText(i.url)) toast(t('team.dialog.copied'), { tone: 'ok' });
    else toast(t('team.dialog.copyFailed'), { tone: 'error' });
  };
  /** "Make a new link" on a link that was used: a fresh one-use link with the same terms, made here, shown at once. */
  const makeAgain = async (i: Invite) => {
    setFreshFailed(false);
    try {
      const next = await store.invite(c.id, i.terms ?? { role: i.role ?? 'contributor', stageIds: [] });
      setFresh(next);
      loadPeople();
      requestAnimationFrame(() => freshRef.current?.querySelector<HTMLInputElement>('input')?.focus());
    } catch {
      setFreshFailed(true);
    }
  };
  const revokeInvite = async (i: Invite) => {
    try {
      await store.revokeInvite(c.id, i.inviteId);
      setInvites((cur2) => (Array.isArray(cur2) ? cur2.filter((x) => x.inviteId !== i.inviteId) : cur2));
      toast(t('team.dialog.revoked'), { tone: 'ok' });
    } catch {
      toast(t('team.error.write'), { tone: 'error' });
    }
  };
  const cancelEmailInvite = async (i: TeamEmailInviteDto) => {
    try {
      await store.revokeEmailInvite(c.id, i.id);
      setEmailInvites((cur2) => (Array.isArray(cur2) ? cur2.filter((x) => x.id !== i.id) : cur2));
      toast(t('team.net.email.cancelled'), { tone: 'ok' });
    } catch {
      toast(t('team.net.email.cancelError'), { tone: 'error' });
    }
  };
  const stop = async () => {
    const ok = await confirmDialog({ title: t('team.dialog.stopTitle'), body: t('team.dialog.stopBody'), confirmLabel: t('team.dialog.stopConfirm'), danger: true });
    if (!ok) return;
    try {
      await store.stop(c.id);
      toast(t('team.dialog.stopped'), { tone: 'ok' });
    } catch {
      toast(t('team.error.write'), { tone: 'error' });
    }
  };
  const relock = async () => {
    const ok = await confirmDialog({ title: t('team.dialog.relockTitle'), body: t('team.dialog.relockBody'), confirmLabel: t('team.dialog.relockConfirm'), danger: true });
    if (!ok || !team) return;
    const opts = { showPatient: team.showPatient, allowExport: team.allowExport };
    setSharing(true);
    try {
      await store.stop(c.id);
    } catch {
      setSharing(false);
      toast(t('team.error.write'), { tone: 'error' });
      return;
    }
    setConsent(true);
    await run(opts, () => toast(t('team.dialog.relocked'), { tone: 'ok' }));
  };

  /* ---- what the dialog says ---- */
  const lead = viewer.name;
  const progressText = upload ? t('team.dialog.progress.uploading', { done: upload.done, total: upload.total }) : team ? t('team.dialog.progress.publishing') : t('team.dialog.progress.preparing');
  const problemText = (p: Problem): string => (p.kind === 'blocked' ? '' : t(`team.dialog.problem.${p.kind}`));
  const problemBox = problem &&
    (problem.kind === 'blocked' ? (
      <OutOfCasesCard message={t(problem.reason === 'trial_exhausted' ? 'team.cost.blockedTrial' : 'team.cost.blockedLimit')} />
    ) : (
      <ProblemBox onRetry={problem.kind === 'elsewhere' || problem.kind === 'limit' || problem.kind === 'publishLater' ? undefined : mode === 'share' ? share : () => void syncNow(c.id)} retryLabel={t('team.dialog.retry')}>
        {problemText(problem)}
      </ProblemBox>
    ));

  const footCost = mode === 'share' ? teamCostText(plan, t, i18n.language) : '';
  const syncLine = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="team-sync" data-state={sync.state}>
      <p role="status" aria-live="polite" className="flex min-w-0 flex-1 basis-48 items-center gap-2 text-[13.5px] font-medium text-ink-2">
        {sync.state === 'syncing' ? (
          <LoaderCircle className="size-4 shrink-0 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
        ) : sync.state === 'waiting' ? (
          <CloudOff className="size-4 shrink-0 text-ink-3" aria-hidden />
        ) : sync.state === 'error' ? (
          <TriangleAlert className="size-4 shrink-0 text-danger" aria-hidden />
        ) : (
          <CircleCheck className="size-4 shrink-0 text-ok" aria-hidden />
        )}
        <span>
          {sync.state === 'syncing'
            ? t('team.dialog.sync.syncing')
            : sync.state === 'waiting'
              ? t(sync.why === 'pictures' ? 'team.dialog.sync.pictures' : 'team.dialog.sync.waiting')
              : sync.state === 'error'
                ? t('team.dialog.sync.error')
                : sync.state === 'ahead-elsewhere'
                  ? t('team.dialog.sync.ahead')
                  : team?.publishedAt
                    ? t('team.dialog.sync.idleAt', { when: rel(team.publishedAt) })
                    : t('team.dialog.sync.idle')}
        </span>
      </p>
      <Button size="sm" variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} disabled={sync.state === 'syncing'} onClick={() => void updateNow()}>
        {sync.state === 'error' ? t('team.dialog.sync.retry') : t('team.dialog.sync.now')}
      </Button>
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={mode === 'hub' ? t('team.dialog.titleShared') : t('team.dialog.title')}
      description={mode === 'hub' ? t('team.dialog.introShared') : t('team.dialog.introShare')}
      size="md"
      footer={
        mode === 'hub' ? (
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {t('common.close')}
          </Button>
        ) : (
          <>
            {footCost && (
              <p className="me-auto min-w-0 flex-1 basis-56 self-center text-[13px] font-medium leading-snug text-ink-2" data-testid="team-cost-foot">
                {footCost}
              </p>
            )}
            <Button variant="primary" loading={sharing} disabled={!canShare && !sharing} onClick={share} icon={<Users className="size-4" aria-hidden />} data-testid="team-share">
              {t('team.dialog.shareButton')}
            </Button>
          </>
        )
      }
    >
      {mode === 'share' ? (
        <div className="flex flex-col gap-4 pt-1" data-testid="team-share-step">
          {forUser && (
            <p className="rounded-xl bg-accent-soft px-3.5 py-2.5 text-[13.5px] leading-snug text-ink" data-testid="team-share-for">
              {t('team.dialog.introForUser', { name: forUser.name })}
            </p>
          )}
          <SwitchRow
            id="team-show-patient"
            checked={showPatient}
            onChange={setShowPatient}
            label={t('team.dialog.showPatient')}
            hint={t('team.dialog.showPatientHint')}
            disabled={sharing}
          />
          <SwitchRow id="team-allow-export" checked={allowExport} onChange={setAllowExport} label={t('team.dialog.allowExport')} hint={t('team.dialog.allowExportHint')} disabled={sharing} />
          {faces && (
            <div className="rounded-xl border border-warn/30 bg-warn-soft p-3" data-testid="team-consent">
              <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink">
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
                {t('team.dialog.consentBody')}
              </p>
              <div className="mt-1">
                <Checkbox checked={consent} onChange={setConsent}>
                  {t('team.dialog.consentCheck')}
                </Checkbox>
              </div>
              {needConsent && <p className="mt-1 text-[12.5px] text-ink-2">{t('team.dialog.needConsent')}</p>}
            </div>
          )}
          <TruthList items={[t('team.dialog.lock'), t('team.dialog.typed'), t('team.dialog.removalTruth'), t('team.dialog.expiry')]} />
          {problemBox}
          {sharing && (
            <p role="status" aria-live="polite" className="flex items-center gap-2 text-[14px] font-medium text-ink-2" data-testid="team-progress">
              <LoaderCircle className="size-4 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
              {progressText}
            </p>
          )}
          {!(problem?.kind === 'blocked') && <TeamCostLine plan={plan} online={online} />}
          {!online && !(mustPay && plan.kind !== 'open') && (
            <p className="text-[13px] leading-snug text-warn" role="status" data-testid="team-offline">
              {t('team.dialog.needsConnection')}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-5 pt-1" data-testid="team-hub">
          {syncLine}
          {problemBox}
          <PushCard />
          <Link
            to={sharedCaseRoute(team!.id)}
            onClick={() => onOpenChange(false)}
            className="inline-flex min-h-11 items-center gap-2 self-start rounded-lg px-1 text-[14px] font-semibold text-accent-text underline-offset-2 hover:underline"
          >
            <Users className="size-4" aria-hidden />
            {chip && chip.unread > 0 ? t('team.dialog.openTeamNews', { count: chip.unread }) : t('team.dialog.openTeam')}
          </Link>
          {note && (
            <p className="rounded-xl bg-accent-soft px-3.5 py-2.5 text-[13.5px] leading-snug text-ink" data-testid="team-approve-note">
              {note}
            </p>
          )}
          <InviteForm
            store={store}
            caseId={c.id}
            lead={lead}
            stages={stageList}
            stageId={stageId}
            forUser={forUser}
            {...(forEmail ? { forEmail } : {})}
            {...(suggestionId ? { suggestionId } : {})}
            onCreated={loadPeople}
            {...(onInvited ? { onInvited } : {})}
          />
          {fresh && (
            <div ref={freshRef} className="flex flex-col gap-2">
              <InviteLinkCard invite={fresh} lead={lead} title={t('team.dialog.newLinkTitle')} />
            </div>
          )}
          {freshFailed && (
            <ProblemBox testId="team-newlink-problem" onRetry={undefined} retryLabel={t('team.dialog.retry')}>
              {t('team.dialog.inviteError')}
            </ProblemBox>
          )}
          <PendingLinks invites={invites} reload={loadPeople} onCopy={(i) => void copyInvite(i)} onRevoke={(i) => void revokeInvite(i)} onAgain={(i) => void makeAgain(i)} />
          <MemberList
            members={members}
            reload={loadPeople}
            stages={stageList}
            busyId={busyMember}
            onRole={(m, r) => void changeRole(m, r)}
            onStages={changeStages}
            onCharts={changeCharts}
            onRemove={(m) => void removeMember(m)}
            emailInvites={emailInvites}
            onCancelEmail={(i) => void cancelEmailInvite(i)}
            onDeliver={deliverNow}
          />
          <section aria-labelledby="team-options-h" className="flex flex-col gap-3">
            <h3 id="team-options-h" className="text-[15px] font-bold text-ink">
              {t('team.dialog.optionsTitle')}
            </h3>
            <SwitchRow id="team-show-patient" checked={team!.showPatient} onChange={(v) => void onShowPatient(v)} label={t('team.dialog.showPatient')} hint={t('team.dialog.showPatientHint')} disabled={optionBusy} />
            <SwitchRow
              id="team-allow-export"
              checked={team!.allowExport}
              onChange={(v) => void changeOption({ allowExport: v })}
              label={t('team.dialog.allowExport')}
              hint={t('team.dialog.allowExportHint')}
              disabled={optionBusy}
            />
          </section>
          <TeamCostLine plan={plan} online={online} shared />
          <TruthList items={[t('team.dialog.lock'), t('team.dialog.typed'), t('team.dialog.removalTruth'), t('team.dialog.expiry')]} />
          <section aria-labelledby="team-end-h" className="flex flex-col gap-2 border-t border-line pt-4">
            <h3 id="team-end-h" className="text-[15px] font-bold text-ink">
              {t('team.dialog.endTitle')}
            </h3>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" className="text-danger hover:text-danger" onClick={() => void stop()} data-testid="team-stop">
                {t('team.dialog.stopButton')}
              </Button>
              <Button variant="secondary" onClick={() => void relock()} data-testid="team-relock">
                {t('team.dialog.relockButton')}
              </Button>
            </div>
            {team?.sharedAt ? <p className="text-[12.5px] text-ink-3">{t('team.dialog.since', { date: formatDate(team.sharedAt, i18n.language) })}</p> : null}
          </section>
        </div>
      )}
    </Dialog>
  );
}
