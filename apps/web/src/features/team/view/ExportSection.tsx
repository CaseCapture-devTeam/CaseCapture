import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileDown, LoaderCircle } from 'lucide-react';
import type { OutputFormat } from '@/domain/types';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { ExportChargeLine } from '@/features/cases/editor/ExportCharge';
import { ExportResults, type ResultFile } from '@/features/cases/editor/ExportResults';
import { allowedFormats } from '@/features/sync/quota';
import { Button, Card, Checkbox } from '@/ui/primitives';
import { ProblemBox } from '../dialog/bits';
import { useSharedExportPlan } from '../export/forecast';
import { exportSharedCase, type ExportRefusal } from '../export/memberExport';

/**
 * A colleague's export of a shared case, when the lead allows it: which files, what it costs (one of THEIR OWN cases: the same forecast line as any
 * export), a progress word, the same result rows the normal export shows, and every refusal in plain words. The lead exports from their own editor.
 */
export function ExportSection({ teamCaseId, allowExport }: { teamCaseId: string; allowExport: boolean }) {
  const { t, i18n } = useTranslation();
  const licence = useSession((s) => s.licence);
  const htmlOn = useGlobalFeatures().htmlExport;
  const allowed = allowedFormats(licence).filter((f) => f !== 'html' || htmlOn);
  const plan = useSharedExportPlan(teamCaseId);
  const [formats, setFormats] = useState<OutputFormat[]>(['pptx']);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<ResultFile[] | null>(null);
  const [refusal, setRefusal] = useState<ExportRefusal | null>(null);
  const [partial, setPartial] = useState<string | null>(null);
  const [needFormat, setNeedFormat] = useState(false);

  if (!allowExport)
    return (
      <p className="px-1 text-[13.5px] text-ink-3" data-testid="export-off">
        {t('team.export.off')}
      </p>
    );

  const chosen = formats.filter((f) => allowed.includes(f));
  const toggle = (f: OutputFormat) => setFormats((cur) => (cur.includes(f) ? cur.filter((x) => x !== f) : [...cur, f]));
  const run = async () => {
    if (!chosen.length) return setNeedFormat(true);
    setNeedFormat(false);
    setBusy(true);
    setRefusal(null);
    setPartial(null);
    setFiles(null);
    try {
      const res = await exportSharedCase(teamCaseId, chosen, { lang: i18n.language === 'ar' ? 'ar' : 'en' });
      if (res.ok) {
        setFiles(res.files);
        if (res.errors.length) setPartial(res.errors.map((e) => e.format).join(', '));
      } else setRefusal(res);
    } finally {
      setBusy(false);
    }
  };
  const why = refusal ? t(`team.export.why.${refusal.why}`) : '';

  return (
    <Card as="section" aria-labelledby="team-export-h" className="flex flex-col gap-3 p-4 sm:p-5" data-testid="export-section">
      <h2 id="team-export-h" className="text-[15px] font-bold text-ink">
        {t('team.export.title')}
      </h2>
      <p className="text-[13.5px] leading-snug text-ink-3">{t('team.export.body')}</p>
      <fieldset className="flex flex-wrap gap-x-5">
        <legend className="mb-1 text-[13px] font-semibold text-ink-2">{t('team.export.formats')}</legend>
        {allowed.map((f) => (
          <div key={f} className="flex min-h-11 items-center">
            <Checkbox checked={formats.includes(f)} onChange={() => toggle(f)}>
              {t(`team.export.${f}`)}
            </Checkbox>
          </div>
        ))}
      </fieldset>
      {needFormat && <p className="text-[13px] text-danger">{t('team.export.needFormat')}</p>}
      <ExportChargeLine plan={plan} />
      {refusal && refusal.why !== 'no_allowance' && (
        <ProblemBox onRetry={refusal.why === 'offline' || refusal.why === 'error' ? () => void run() : undefined} retryLabel={t('team.export.retry')} testId="export-problem">
          {why}
          {refusal.why === 'error' ? ` ${t(refusal.charged ? 'team.export.why.errorCharged' : 'team.export.why.errorFree')}` : ''}
        </ProblemBox>
      )}
      {refusal?.why === 'no_allowance' && (
        <p role="alert" className="text-[13.5px] text-ink-2" data-testid="export-problem">
          {why}
        </p>
      )}
      {busy && (
        <p role="status" aria-live="polite" className="flex items-center gap-2 text-[14px] font-medium text-ink-2" data-testid="export-progress">
          <LoaderCircle className="size-4 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
          {t('team.export.working')}
        </p>
      )}
      <div>
        <Button variant="primary" loading={busy} icon={<FileDown className="size-4" aria-hidden />} onClick={() => void run()} data-testid="export-go">
          {t('team.export.button')}
        </Button>
      </div>
      {partial && <p className="text-[13px] text-warn">{t('team.export.partial', { list: partial })}</p>}
      {files && files.length > 0 && <ExportResults files={files} title={t('team.export.done')} />}
    </Card>
  );
}
