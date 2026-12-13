import { useEffect, useId, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MessageCircle, Send } from 'lucide-react';
import { create } from 'zustand';
import { publicOrigin } from '@/app/publicAddress';
import { getSpecialty, useEditor } from '@/app/stores';
import { Button, cx } from '@/ui/primitives';
import { readProtoCalm } from '@/app/diagnoseProto';
import { toast } from '@/ui/overlays';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { toothStory } from '@/features/specialties/widgets/teeth/story';
import { toothText } from '@/features/specialties/widgets/teeth/numbering';
import { deriveJourney } from '@/features/cases/journey';
import { whatsappChatUrl } from '@/features/referral/logic';
import { firstNameOf, hashOfContent } from './content';
import { useLivePageContent, usePatientPageStale } from './hooks';
import { isLive, patientPageUrl } from './model';
import { captionPageOf, patientCaption } from './tell';
import { PatientPageDialog } from './PatientPageDialog';
import { updateFromSaved } from './service';
import { usePagePrompt, usePatientPageUi } from './store';
import { useAutoTrouble } from '@/features/pages/trouble';
import { isSample } from '@/features/sample/flag';
import { usePatientBarShown } from '@/features/share/updatePrompt';
import { SampleBlockedDialog } from '@/features/sample/SampleBlocked';

/**
 * The small pieces that put the patient page into the editor: ONE dialog for the whole editor (opened by the journey step's button, the case menu, or
 * `?patientPage=1` from the library's menu), the button itself, and the bar that asks "Update the patient's page?" after a step is done.
 * Everything here is hidden when the owner has switched the feature off for everyone.
 */

/** The dialog for the case open in the editor. Mounted once, by the editor. */
export function PatientPageHost() {
  const c = useEditor((s) => s.c);
  const photos = useEditor((s) => s.photos);
  const on = useGlobalFeatures().patientPage;
  const open = usePatientPageUi((s) => s.open);
  const setOpen = usePatientPageUi((s) => s.setOpen);
  const loc = useLocation();
  const nav = useNavigate();

  // `?patientPage=1` (from the library's menu) opens the dialog once on arrival; the address is then cleaned so a refresh does not open it again.
  useEffect(() => {
    const params = new URLSearchParams(loc.search);
    if (params.get('patientPage') !== '1' || !c) return;
    if (on) setOpen(true);
    params.delete('patientPage');
    const search = params.toString();
    nav({ pathname: loc.pathname, search: search ? `?${search}` : '', hash: loc.hash }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.search, !!c, on]);

  // The dialog belongs to one case: leaving it (or the editor) closes it.
  useEffect(() => {
    return () => usePatientPageUi.getState().setOpen(false);
  }, [c?.id]);

  if (!on || !c) return null;
  // A sample case never gets a patient page: one plain line says why (features/sample).
  if (isSample(c)) return <SampleBlockedDialog open={open} onOpenChange={setOpen} kind="page" specialty={c.specialty} />;
  return <PatientPageDialog open={open} onOpenChange={setOpen} c={c} sp={getSpecialty(c.specialty)} photos={photos} />;
}

/** "Patient page" in the journey step: opens the dialog, with a small dot while the case holds changes the patient has not been sent. */
export function PatientPageButton({ className }: { className?: string }) {
  const { t } = useTranslation();
  const on = useGlobalFeatures().patientPage;
  const stale = usePatientPageStale();
  if (!on) return null;
  return (
    <Button
      variant="secondary"
      icon={<Send className="size-4 rtl:-scale-x-100" aria-hidden />}
      className={className}
      onClick={() => usePatientPageUi.getState().setOpen(true)}
      aria-label={stale ? `${t('patientPage.step.button')} (${t('patientPage.step.dot')})` : undefined}
      data-testid="pp-open"
      data-stale={stale ? '' : undefined}
    >
      {t('patientPage.step.button')}
      {stale && <span aria-hidden className="size-2 rounded-full bg-accent" data-testid="pp-dot" />}
    </Button>
  );
}

/** The bar can be mounted by two steps (the journey and the treatment plan); only the first one mounted shows, so the dentist never sees it twice on one screen. */
const mountedBars = create<{ ids: string[] }>(() => ({ ids: [] }));
function useIsFirstBar(): boolean {
  const id = useId();
  useEffect(() => {
    mountedBars.setState((s) => ({ ids: [...s.ids, id] }));
    return () => mountedBars.setState((s) => ({ ids: s.ids.filter((x) => x !== id) }));
  }, [id]);
  return mountedBars((s) => s.ids[0] === id);
}

/** Open WhatsApp (a new tab). `early` is a tab opened at the tap itself, kept for after an await: phones refuse a tab opened later. */
function openChat(url: string, early: Window | null): void {
  if (early && !early.closed) {
    early.opener = null;
    early.location.href = url;
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * The bar after something was finished: a step ticked on a case with a patient page, a tooth, or a whole stage. A small bar at the bottom of the step,
 * not a dialog, and never silent: nothing is sent until the dentist taps. "Tell the patient" updates the page (when its words changed) and opens WhatsApp on
 * the dentist's phone with a friendly message and the link; the dentist presses send. "Later" puts it away until the next one. With no page yet and a tooth
 * or stage finished, it offers to make the page.
 */
export function PatientPageUpdateBar() {
  const { t, i18n } = useTranslation();
  const c = useEditor((s) => s.c);
  const on = useGlobalFeatures().patientPage;
  const armed = usePagePrompt((s) => !!c && s.caseId === c.id);
  const reason = usePagePrompt((s) => s.reason);
  const content = useLivePageContent();
  const online = useSession((s) => s.online);
  const first = useIsFirstBar();
  const [busy, setBusy] = useState(false);
  const page = c?.patientPage;
  const live = !!page && isLive(page);
  // A page the dentist switched off stays off: the bar does not talk about it (the dialog has "Switch the page on").
  const off = page?.stoppedAt !== undefined;
  const stale = !!page && !!content && hashOfContent(content) !== page.hash;
  // A page that keeps itself up to date does not ask "Update the page?": the dentist's device sends it about 15 seconds after the change. Only when it could not (trouble) does the bar ask again.
  const troubled = useAutoTrouble((s) => !!c && s.patient.has(c.id));
  const byItself = !!page && page.auto !== false && !troubled;
  // A live page whose words are not loaded yet says nothing (as before); a case without a (live) page is only asked about a finished tooth or stage.
  const shown = off ? false : live ? !!content && ((stale && !byItself) || reason.kind !== 'step') : reason.kind !== 'step';
  const visible = !(!on || !c || isSample(c) || !armed || !shown || !first);
  // The "Update the shared case?" bar waits while this one is on screen (both sit at the bottom of the step).
  useEffect(() => {
    if (!visible) return;
    usePatientBarShown.setState({ shown: true });
    return () => usePatientBarShown.setState({ shown: false });
  }, [visible]);
  if (!visible || !c) return null;

  const system = toothStory(c).system;
  const title =
    reason.kind === 'tooth'
      ? (reason.count ?? 1) > 1
        ? t('patientPage.bar.teethTitle', { count: reason.count })
        : t('patientPage.bar.toothTitle', { tooth: toothText(reason.fdi, system) })
      : reason.kind === 'stage'
        ? t('patientPage.bar.stageTitle', { stage: deriveJourney(c, getSpecialty(c.specialty)).stages.find((x) => x.id === reason.stageId)?.title ?? '' })
        : t('patientPage.bar.title');

  const update = async (then?: 'tell') => {
    const current = useEditor.getState().c ?? c;
    const early = then === 'tell' && stale ? window.open('about:blank', '_blank') : null;
    setBusy(true);
    try {
      const latest = stale ? (await updateFromSaved(current)).page : current.patientPage!;
      if (then === 'tell') {
        // The message is in the dentist's own language, and so are the stage's title and the list of what the page holds inside it. The page was just updated (or was not stale), so it shows this content.
        const lang = i18n.language === 'ar' ? 'ar' : 'en';
        const words = content?.[lang];
        const stageTitle = reason.kind === 'stage' ? words?.stages.find((x) => x.id === reason.stageId)?.title.text : undefined;
        const text = patientCaption(
          {
            lang,
            url: patientPageUrl(publicOrigin(), latest.id, latest.key, lang),
            firstName: latest.showName ? firstNameOf(current.patient.name) : null,
            reason,
            stageTitle,
            doctor: words?.clinic.doctor,
            clinic: words?.clinic.name,
            page: words ? captionPageOf(words, { fresh: true }) : undefined,
          },
          (key, options) => i18n.t(key, options),
        );
        openChat(whatsappChatUrl(text, current.patient.phone), early);
      }
      usePagePrompt.getState().disarm();
      if (stale && then !== 'tell') toast(t('patientPage.updatedToast'), { tone: 'ok' });
    } catch {
      early?.close();
      toast(t('patientPage.bar.failed'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const makePage = () => {
    usePagePrompt.getState().disarm();
    usePatientPageUi.getState().setOpen(true);
  };
  const offlineBlocks = stale && !online;
  // PROTOTYPE (calm): a short bar with a quiet button, so it hides less of the step that was just ticked
  const calm = readProtoCalm();

  return (
    <div
      role="status"
      // wraps instead of squeezing the words: in the narrow column of the Track page the text and the three buttons side by side left the words one per line
      className={cx('sticky bottom-3 z-[var(--z-sticky)] flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-2xl border border-line bg-surface p-3 shadow-lg')}
      data-testid="pp-bar"
    >
      <div className="min-w-[min(100%,15rem)] flex-1 basis-60">
        <div className="text-[14.5px] font-bold text-ink">{title}</div>
        <p className={cx('text-[13px] leading-snug text-ink-3', calm && 'hidden')}>
          {!live ? t('patientPage.bar.noPageBody') : reason.kind === 'step' ? t('patientPage.bar.body') : stale ? t('patientPage.bar.tellBody') : t('patientPage.bar.tellBodyCurrent')}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {live ? (
          <>
            <Button variant={calm ? 'secondary' : 'primary'} icon={<MessageCircle className="size-4" aria-hidden />} loading={busy} disabled={offlineBlocks} title={offlineBlocks ? t('patientPage.offline') : undefined} onClick={() => void update('tell')} data-testid="pp-bar-tell">
              {t('patientPage.bar.tell')}
            </Button>
            {stale && !byItself && (
              <Button variant="secondary" disabled={busy || !online} title={online ? undefined : t('patientPage.offline')} onClick={() => void update()} data-testid="pp-bar-update">
                {t('patientPage.bar.updateOnly')}
              </Button>
            )}
          </>
        ) : (
          <Button variant="primary" onClick={makePage} data-testid="pp-bar-make">
            {t('patientPage.bar.makePage')}
          </Button>
        )}
        <Button variant="ghost" disabled={busy} onClick={() => usePagePrompt.getState().disarm()} data-testid="pp-bar-later">
          {t('patientPage.bar.later')}
        </Button>
      </div>
    </div>
  );
}
