import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Send } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { Button, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { usePatientPageStale } from './hooks';
import { PatientPageDialog } from './PatientPageDialog';
import { updateFromSaved } from './service';
import { usePagePrompt, usePatientPageUi } from './store';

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

/**
 * "Update the patient's page?" after a step was marked done on a case with a live page whose content changed. A small bar at the bottom of the step,
 * not a dialog, and never silent: nothing is sent until the dentist taps Update. "Later" puts it away until the next step is done.
 */
export function PatientPageUpdateBar() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c);
  const on = useGlobalFeatures().patientPage;
  const armed = usePagePrompt((s) => !!c && s.caseId === c.id);
  const stale = usePatientPageStale();
  const online = useSession((s) => s.online);
  const [busy, setBusy] = useState(false);
  if (!on || !c?.patientPage || !armed || !stale) return null;

  const update = async () => {
    setBusy(true);
    try {
      await updateFromSaved(useEditor.getState().c ?? c);
      usePagePrompt.getState().disarm();
      toast(t('patientPage.updatedToast'), { tone: 'ok' });
    } catch {
      toast(t('patientPage.bar.failed'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      className={cx('sticky bottom-3 z-[var(--z-sticky)] flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3 shadow-lg sm:flex-row sm:items-center sm:justify-between')}
      data-testid="pp-bar"
    >
      <div className="min-w-0">
        <div className="text-[14.5px] font-bold text-ink">{t('patientPage.bar.title')}</div>
        <p className="text-[13px] leading-snug text-ink-3">{t('patientPage.bar.body')}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button variant="primary" loading={busy} disabled={!online} title={online ? undefined : t('patientPage.offline')} onClick={() => void update()} data-testid="pp-bar-update">
          {t('patientPage.bar.update')}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => usePagePrompt.getState().disarm()} data-testid="pp-bar-later">
          {t('patientPage.bar.later')}
        </Button>
      </div>
    </div>
  );
}
