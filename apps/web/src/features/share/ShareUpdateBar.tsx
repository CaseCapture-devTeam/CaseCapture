import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { create } from 'zustand';
import { getSpecialty, useEditor } from '@/app/stores';
import { Button } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { useSession } from '@/features/auth/session';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { fullPhotosMessage } from '@/features/drive/photosMessage';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { isSample } from '@/features/sample/flag';
import { syncCaseLinks, type CaseLink } from './known';
import { loadShares } from './store';
import { shareIsStale, updateSharedCopy, type UpdateOutcome } from './update';
import { usePatientBarShown, useShareUpdatePrompt } from './updatePrompt';
import { useAutoTrouble } from '@/features/pages/trouble';

/** The bar can be mounted by several steps (the journey, the treatment plan, the export); only the first one mounted shows, so the dentist never sees it twice on one screen. */
const mountedBars = create<{ ids: string[] }>(() => ({ ids: [] }));
function useIsFirstBar(): boolean {
  const id = useId();
  useEffect(() => {
    mountedBars.setState((s) => ({ ids: [...s.ids, id] }));
    return () => mountedBars.setState((s) => ({ ids: s.ids.filter((x) => x !== id) }));
  }, [id]);
  return mountedBars((s) => s.ids[0] === id);
}

/** Say what an update that did not finish means, in a toast (the dialog says the same through `outcomeMessage`). */
export function useUpdateMessage() {
  const { t } = useTranslation();
  return (o: Exclude<UpdateOutcome, { kind: 'done' } | { kind: 'consent' }>): string => {
    if (o.kind === 'gone') return t('share.update.gone');
    if (o.kind === 'too_large') return t('share.update.tooLarge');
    return o.error instanceof PicturesUnreadableError ? t('photoHealth.shareBlocked') : fullPhotosMessage(o.error, t);
  };
}

/**
 * The bar after something was finished on a case that has a LIVE shared link which is behind: "Update the shared case?" (Update / Later). A small bar at the bottom of the step,
 * not a dialog, and never silent: nothing is replaced until the dentist taps. The link stays the same; everyone who opens it afterwards sees the latest. It waits while the patient page's
 * own bar is on screen, and it is armed by the same moments (a step ticked, a tooth finished) and by an export.
 */
export function ShareUpdateBar() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c);
  const armed = useShareUpdatePrompt((s) => !!c && s.caseId === c.id);
  const online = useSession((s) => s.online);
  const patientBar = usePatientBarShown((s) => s.shown);
  const journey = useGlobalFeatures().journey;
  const first = useIsFirstBar();
  // A shared case that keeps itself up to date does not ask: the dentist's device sends it about 15 seconds after the change. Only when it could not (trouble) does the bar ask.
  const troubled = useAutoTrouble((s) => !!c && s.share.has(c.id));
  const byItself = c?.shareAuto !== false && !troubled;
  const [link, setLink] = useState<CaseLink | null>(null);
  const [busy, setBusy] = useState(false);
  const message = useUpdateMessage();

  // When armed: which live link does this case have on this device? (One cheap look at the server; offline, the links this device holds are used.)
  const caseId = c?.id;
  useEffect(() => {
    setLink(null);
    if (!armed || !c || !first) return;
    let live = true;
    // A case this device never made a link for costs nothing (no look at the server, no case id made): only a link whose key this device holds can be updated from here.
    void loadShares(c.id)
      .then((mine) => (mine.length === 0 ? [] : syncCaseLinks(c, { online })))
      .then((links) => {
        if (!live) return;
        setLink(links.find((l) => l.local && (!l.dto || l.dto.diesAt > Date.now())) ?? null);
      });
    return () => {
      live = false;
    };
    // The case itself changes with every tick; the link is looked up once per arming.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [armed, caseId, online, first]);

  const local = link?.local ?? null;
  if (!c || !armed || !first || patientBar || byItself || isSample(c) || !local || !shareIsStale(c, local)) return null;

  const update = async (faceOk = false) => {
    setBusy(true);
    try {
      const out = await updateSharedCopy({ c: useEditor.getState().c ?? c, sp: getSpecialty(c.specialty), local, journey, faceOk });
      if (out.kind === 'consent') {
        const ok = await confirmDialog({ title: t('share.update.consentTitle'), body: t('exportStyle.consentBody'), confirmLabel: t('exportStyle.consentContinue') });
        if (ok) await update(true);
        return;
      }
      if (out.kind === 'done') {
        toast(t('share.update.done'), { tone: 'ok' });
        useShareUpdatePrompt.getState().disarm();
        return;
      }
      toast(message(out), { tone: 'error' });
      if (out.kind === 'gone') useShareUpdatePrompt.getState().disarm();
    } catch {
      toast(t('share.update.failed'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      className="sticky bottom-3 z-[var(--z-sticky)] flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-2xl border border-line bg-surface p-3 shadow-lg"
      data-testid="share-update-bar"
    >
      <div className="min-w-[min(100%,15rem)] flex-1 basis-60">
        <div className="text-[14.5px] font-bold text-ink">{t('share.update.barTitle')}</div>
        <p className="text-[13px] leading-snug text-ink-3">{t('share.update.barBody')}</p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button variant="primary" icon={<RefreshCw className="size-4" aria-hidden />} loading={busy} disabled={!online} title={!online ? t('share.offline') : undefined} onClick={() => void update()} data-testid="share-update-bar-update">
          {t('share.update.barDone')}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => useShareUpdatePrompt.getState().disarm()} data-testid="share-update-bar-later">
          {t('share.update.later')}
        </Button>
      </div>
    </div>
  );
}
