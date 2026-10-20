import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { AppWindow, Copy, ExternalLink, LoaderCircle, Lock, RefreshCw, ShieldAlert, Trash2, TriangleAlert } from 'lucide-react';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { OutOfCasesCard } from '@/features/cases/editor/ExportCharge';
import { copyText } from '@/features/export/deliver';
import { isSample } from '@/features/sample/flag';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { useQuota } from '@/features/sync/useQuota';
import { useRelativeTime } from '@/lib/hooks';
import { db } from '@/storage/db';
import { Button } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { OpenWithPassword } from '../OpenWithPassword';
import { planTeamCost } from '../lead/cost';
import { TeamShareError } from '../lead/share';
import { TeamCostLine } from '../TeamCostLine';
import { useTeamStore } from '../useTeam';
import { addressOf, createAppLink, resolveAppLink, stopAppLink, type LinkState } from './service';

/**
 * "Link for another app", at the bottom of the Share dialog: an editable link of this case that another company's system can show inside a frame (see packages/shared/src/teamLink.ts).
 * VERSION 2: the link opens ONLY on devices signed in to this dentist's own account (no PIN, nobody else can open it, even with the link). It shows the case page with the patient's name and
 * small buttons; every change goes straight into the case and is listed in the team page's Activity with an Undo. It is built on the team case of this case: made quietly on the first link
 * (the cost is the one of sharing with colleagues, once per case, shown above the button). Nothing readable reaches our server; the link's key is only in the address's #part and, locked for
 * the account, in the box the server holds.
 */
export function AppLinkSection({ c }: { c: CaseRecord }) {
  const on = useGlobalFeatures().teams;
  if (!on || isSample(c)) return null;
  return <Section c={c} />;
}

type Problem = 'offline' | 'limit' | 'elsewhere' | 'pictures' | 'notFound' | 'error' | { blocked: 'trial_exhausted' | 'limit_reached' };

const problemOf = (e: unknown): Problem => {
  if (e instanceof TeamShareError) {
    if (e.why === 'no_allowance') return { blocked: e.reason ?? 'limit_reached' };
    if (e.why === 'not_found') return 'notFound';
    if (e.why === 'offline' || e.why === 'limit' || e.why === 'elsewhere' || e.why === 'pictures') return e.why;
    return 'error';
  }
  if (isApiError(e) && (e.status === 0 || e.code === 'offline')) return 'offline';
  return 'error';
};

function Section({ c }: { c: CaseRecord }) {
  const { t } = useTranslation();
  const store = useTeamStore();
  const online = useSession((s) => s.online);
  const { claims, pending } = useQuota();
  const rel = useRelativeTime();
  const sp = getSpecialty(c.specialty);
  // The saved case is the truth about whether it is shared (the editor's copy follows it a moment later).
  const saved = useLiveQuery(() => db.cases.get(c.id), [c.id]);
  const cur = saved ?? c;
  const team = cur.team;
  const [state, setState] = useState<LinkState | 'loading'>('loading');
  const [busy, setBusy] = useState<'make' | 'stop' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [consent, setConsent] = useState(false);
  const [faces, setFaces] = useState(false);
  const [remaking, setRemaking] = useState(false);

  const refresh = useCallback(async () => {
    if (!team) return setState({ state: 'none' });
    setState(await resolveAppLink(team.id));
  }, [team]);
  useEffect(() => {
    let live = true;
    setState('loading');
    void (team ? resolveAppLink(team.id) : Promise.resolve<LinkState>({ state: 'none' })).then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, [team?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The face-photo reminder (the same one sharing with colleagues asks).
  useEffect(() => {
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
  }, [c.id]);

  const plan = useMemo(() => planTeamCost(claims, cur, Date.now(), pending), [claims, cur, pending]);
  const mustPay = plan.kind !== 'paid';
  const needConsent = faces && !team && !consent;
  const canMake = online && !busy && !needConsent && !(mustPay && plan.kind === 'blocked');

  const make = async () => {
    setProblem(null);
    setBusy('make');
    try {
      // 1. The case must be shared (quietly). The patient's name is part of what the link shows, so the shared copy carries it.
      let now = (await db.cases.get(c.id)) ?? cur;
      if (!now.team) {
        await store.share(c.id, { showPatient: true, allowExport: false });
        now = (await db.cases.get(c.id)) ?? now;
      } else if (!now.team.showPatient) {
        const ok = await confirmDialog({ title: t('team.link.lead.nameTitle'), body: t('team.link.lead.nameBody'), confirmLabel: t('team.link.lead.nameConfirm') });
        if (!ok) return;
        await store.setOptions(c.id, { showPatient: true });
        now = (await db.cases.get(c.id)) ?? now;
      }
      if (!now.team) throw new TeamShareError('error');
      // 2. The link.
      await createAppLink({ teamCaseId: now.team.id, caseKey: now.team.key });
      setState(await resolveAppLink(now.team.id));
      setRemaking(false);
      toast(t('team.link.lead.made'), { tone: 'ok' });
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(null);
    }
  };

  const stop = async () => {
    if (!team) return;
    const ok = await confirmDialog({ title: t('team.link.lead.stopTitle'), body: t('team.link.lead.stopBody'), confirmLabel: t('team.link.lead.stopConfirm'), danger: true });
    if (!ok) return;
    setProblem(null);
    setBusy('stop');
    try {
      await stopAppLink(team.id);
      setState({ state: 'none' });
      toast(t('team.link.lead.stopped'), { tone: 'ok' });
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(null);
    }
  };

  const problemBox =
    problem === null ? null : typeof problem === 'object' ? (
      <OutOfCasesCard message={t(problem.blocked === 'trial_exhausted' ? 'team.cost.blockedTrial' : 'team.cost.blockedLimit')} />
    ) : (
      <p role="alert" className="flex items-start gap-2 rounded-xl border border-warn/30 bg-warn-soft p-3 text-[13.5px] leading-snug text-ink" data-testid="applink-problem">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
        {t(`team.link.lead.problem.${problem}`)}
      </p>
    );

  /** The button, for a new link (also "Make a new link"). */
  const maker = (
    <div className="flex flex-col gap-3" data-testid="applink-maker">
      {remaking && <p className="text-[12.5px] leading-snug text-ink-3">{t('team.link.lead.renewNote')}</p>}
      {faces && !team && (
        <label className="flex min-h-11 cursor-pointer select-none items-start gap-2.5 rounded-xl border border-warn/30 bg-warn-soft p-3 text-[13.5px] leading-snug text-ink">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 size-[18px] shrink-0 rounded accent-[var(--accent)]" data-testid="applink-consent" />
          <span className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            {t('exportStyle.consentContinue')}
          </span>
        </label>
      )}
      {!(typeof problem === 'object' && problem !== null) && <TeamCostLine plan={plan} online={online} shared={!!team} />}
      {problemBox}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" icon={<AppWindow className="size-4" aria-hidden />} loading={busy === 'make'} disabled={!canMake} onClick={() => void make()} data-testid="applink-make">
          {remaking ? t('team.link.lead.makeNew') : t('team.link.lead.make')}
        </Button>
        {remaking && (
          <Button variant="ghost" onClick={() => setRemaking(false)}>
            {t('common.cancel')}
          </Button>
        )}
      </div>
      {!online && (
        <p className="text-[13px] leading-snug text-warn" role="status">
          {t('team.link.lead.offline')}
        </p>
      )}
    </div>
  );

  let content: React.ReactNode;
  if (state === 'loading') {
    content = (
      <p className="flex items-center gap-2 text-[13px] text-ink-3" role="status">
        <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
        {t('share.checking')}
      </p>
    );
  } else if (state.state === 'none' || remaking) {
    content = maker;
  } else if (state.state === 'elsewhere') {
    content = (
      <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3" data-testid="applink-elsewhere">
        <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink">
          <Lock className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
          <span>{state.canUnlock ? t('team.link.lead.lockedHere') : t('team.link.lead.otherDevice')}</span>
        </p>
        {state.canUnlock && <OpenWithPassword leadName="" acceptedText={t('team.link.lead.unlocked')} onOpened={() => void refresh()} />}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setRemaking(true)}>
            {t('team.link.lead.makeNew')}
          </Button>
          <Button variant="ghost" className="text-danger hover:text-danger" icon={<Trash2 className="size-4" aria-hidden />} loading={busy === 'stop'} onClick={() => void stop()}>
            {t('team.link.lead.stop')}
          </Button>
        </div>
        {problemBox}
      </div>
    );
  } else {
    const { secrets, dto } = state;
    const url = addressOf(secrets, team?.id);
    const copy = async () => {
      if (await copyText(url)) toast(t('share.link.copied'), { tone: 'ok' });
      else toast(t('share.link.copyFailed'), { tone: 'error' });
    };
    content = (
      <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3" data-testid="applink-card">
        <label className="sr-only" htmlFor="applink-url">
          {t('team.link.lead.urlLabel')}
        </label>
        <input
          id="applink-url"
          readOnly
          dir="ltr"
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          data-testid="applink-url"
          className="h-11 w-full rounded-[10px] border border-line bg-surface-2 px-3 text-start text-[13px] text-ink-2 outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/20"
        />
        <p className="text-[12.5px] leading-snug text-ink-3" data-testid="applink-status">
          {dto?.lastUsedAt ? t('team.link.lead.statusUsed', { when: rel(dto.lastUsedAt) }) : t('team.link.lead.statusNew')}
        </p>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <Button variant="primary" icon={<Copy className="size-4" aria-hidden />} onClick={() => void copy()}>
            {t('share.link.copy')}
          </Button>
          <Button icon={<ExternalLink className="size-4" aria-hidden />} onClick={() => window.open(url, '_blank', 'noopener')}>
            {t('share.link.open')}
          </Button>
          <Button icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => setRemaking(true)} data-testid="applink-renew">
            {t('team.link.lead.makeNew')}
          </Button>
          <Button variant="ghost" className="text-danger hover:text-danger" icon={<Trash2 className="size-4" aria-hidden />} loading={busy === 'stop'} onClick={() => void stop()} data-testid="applink-stop">
            {t('team.link.lead.stop')}
          </Button>
        </div>
        {problemBox}
      </div>
    );
  }

  return (
    <section className="mt-5 flex flex-col gap-3 border-t border-line pt-4" aria-labelledby="applink-title" data-testid="applink-section">
      <div>
        <h3 id="applink-title" className="flex items-center gap-2 text-[15px] font-bold text-ink">
          <AppWindow className="size-4 text-ink-3" aria-hidden />
          {t('team.link.lead.title')}
        </h3>
        <p className="mt-1 text-[13.5px] leading-snug text-ink-2">{t('team.link.lead.intro')}</p>
        <p className="mt-1 text-[12.5px] leading-snug text-ink-3">{t('team.link.lead.privacy')}</p>
      </div>
      {content}
    </section>
  );
}
