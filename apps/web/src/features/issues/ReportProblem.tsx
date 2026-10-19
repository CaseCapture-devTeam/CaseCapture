import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MessageSquareWarning } from 'lucide-react';
import { ISSUE_NOTE_MAX, type IssueDevice } from '@casecapture/shared';
import { Button, Card, Field, Textarea } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { ownBuildId } from '@/app/buildId';
import { useDrive } from '@/features/drive/store';
import { SectionFold } from '@/ui/fold';
import { passFacts } from './collect';
import { readIssueDevice } from './device';
import { submitUserReport } from './reporting';

/**
 * Settings > "Report a problem": the dentist writes a few words, sees EXACTLY what would be sent (the note, the device words, the app version, the readings of the last sync), and
 * sends it. It works even when "Send problem reports" is off, because it is an explicit act. A report that cannot go yet (no internet) is kept on the device and sent later.
 */

/** "Chrome 141 on Android 12, tablet, installed app". */
export function deviceLine(d: IssueDevice, t: (key: string) => string): string {
  const parts = [`${d.browser} · ${d.os}`, t(`issues.formFactor.${d.formFactor}`)];
  if (d.installed !== null) parts.push(t(d.installed ? 'issues.installed.yes' : 'issues.installed.no'));
  return parts.join(', ');
}

export function ReportProblemDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation();
  const passes = useDrive((s) => s.passes);
  const lastPass = useMemo(() => passes.find((p) => p.outcome !== 'running') ?? null, [passes]);
  const [note, setNote] = useState('');
  const [device, setDevice] = useState<IssueDevice | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setNote('');
    setFailed(false);
    let live = true;
    void readIssueDevice().then((d) => live && setDevice(d)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open]);

  const readings = useMemo(() => (lastPass ? JSON.stringify(passFacts(lastPass), null, 2) : ''), [lastPass]);
  const build = ownBuildId() ?? t('issues.dialog.devBuild');
  const ready = note.trim().length >= 3 && !busy;

  const send = async () => {
    setBusy(true);
    setFailed(false);
    const queued = await submitUserReport(note, lastPass);
    setBusy(false);
    if (!queued) {
      setFailed(true);
      return;
    }
    toast(navigator.onLine === false ? t('issues.dialog.queued') : t('issues.dialog.sent'), { tone: 'ok' });
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('issues.dialog.title')}
      description={t('issues.dialog.intro')}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('issues.dialog.cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!ready} onClick={() => void send()} data-testid="report-problem-send">
            {busy ? t('issues.dialog.sending') : t('issues.dialog.send')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4" data-testid="report-problem-dialog">
        <Field label={t('issues.dialog.noteLabel')} htmlFor="report-problem-note" aside={<span className="text-[12px] tabular-nums text-ink-3">{t('issues.dialog.count', { n: note.length, max: ISSUE_NOTE_MAX })}</span>}>
          <Textarea id="report-problem-note" value={note} maxLength={ISSUE_NOTE_MAX} onChange={(e) => setNote(e.target.value)} placeholder={t('issues.dialog.notePlaceholder')} dir="auto" rows={4} autoFocus />
        </Field>

        <section aria-labelledby="report-problem-sends" className="rounded-xl border border-line bg-surface-2/50 p-3">
          <h3 id="report-problem-sends" className="text-[13.5px] font-bold text-ink">
            {t('issues.dialog.sendingTitle')}
          </h3>
          <ul className="mt-2 flex flex-col gap-1.5 text-[13px] leading-snug text-ink-2" data-testid="report-problem-sends">
            <li>{t('issues.dialog.sendNote')}</li>
            <li dir="auto">{t('issues.dialog.sendDevice', { device: device ? deviceLine(device, t) : t('issues.dialog.unknownDevice') })}</li>
            <li dir="auto">{t('issues.dialog.sendBuild', { build })}</li>
            <li>{lastPass ? t('issues.dialog.sendReadings') : t('issues.dialog.sendReadingsNone')}</li>
            <li>{t('issues.dialog.sendNetwork')}</li>
          </ul>
          <p className="mt-2 text-[12.5px] leading-snug text-ink-3">{t('issues.dialog.notSent')}</p>
          {readings && (
            <SectionFold variant="plain" level={3} keepMounted="always" title={t('issues.dialog.showReadings')} titleClassName="text-[13px] font-semibold text-accent-text" className="mt-2">
              <pre dir="ltr" className="mt-1 max-h-56 overflow-auto rounded-lg bg-surface p-3 text-start text-[11.5px] leading-snug text-ink-2" data-testid="report-problem-readings">
                {readings}
              </pre>
            </SectionFold>
          )}
        </section>

        {failed && (
          <p role="alert" className="text-[13px] text-danger">
            {t('issues.dialog.failed')}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** The card in Settings with the "Report a problem" button. */
export function ReportProblemCard() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Card as="section" className="mt-6 flex flex-wrap items-center gap-4 p-4 sm:p-5" aria-labelledby="report-problem-card-title" data-testid="settings-report-problem">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
          <MessageSquareWarning className="size-5" />
        </span>
        <div className="min-w-0 flex-1 basis-56">
          <h2 id="report-problem-card-title" className="text-[15px] font-bold text-ink">
            {t('issues.card.title')}
          </h2>
          <p className="mt-0.5 text-[13.5px] leading-snug text-ink-3">{t('issues.card.body')}</p>
        </div>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t('issues.card.cta')}
        </Button>
      </Card>
      <ReportProblemDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
