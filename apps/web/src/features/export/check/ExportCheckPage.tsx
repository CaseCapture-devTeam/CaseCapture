import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, ChevronLeft, CircleDashed, ClipboardCopy, LoaderCircle, Play, TriangleAlert, X } from 'lucide-react';
import { detectPlatform, copyText, resolveStrategy } from '@/features/export/deliver';
import { generateFiles } from '@/features/export/generate';
import { ExportResults, type ResultFile } from '@/features/cases/editor/ExportResults';
import { Button, Card, PageHeader, Segmented, SectionTitle, cx } from '@/ui/primitives';
import { buildSample, sampleLookFromQuery } from './sample';
import { buildReport, formatBytes, formatSeconds, type Answer, type CheckRow } from './report';

const IDS: CheckRow['id'][] = ['pptx', 'pdf', 'html', 'story'];
const LABEL_KEY: Record<CheckRow['id'], string> = {
  pptx: 'exportPage.pptx',
  pdf: 'exportPage.pdf',
  html: 'exportPage.html',
  story: 'exportDelivery.check.story',
};
const freshRows = (t: (k: string) => string): CheckRow[] => IDS.map((id) => ({ id, label: t(LABEL_KEY[id]), status: 'waiting' }));
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * "Check exports on this device" (Settings > Data). Builds a made-up case in every format with the real export code, WITHOUT any charge
 * and without saving a case, then lets the owner press the real Save / Share / Open buttons and say whether the file arrived. The short
 * report it produces is what to send when a device misbehaves.
 */
export default function ExportCheckPage() {
  const { t, i18n } = useTranslation();
  const platform = useMemo(() => detectPlatform(), []);
  // Optional ?motion= / ?style= ... in the address: lets the automatic browser tests build every web-page mode (see sampleLookFromQuery).
  const look = useMemo(() => sampleLookFromQuery(window.location.search), []);
  const onlyIds = useMemo(() => {
    const raw = new URLSearchParams(window.location.search).get('only');
    if (!raw) return null;
    const set = new Set<CheckRow['id']>();
    for (const id of raw.split(',')) if (IDS.includes(id as CheckRow['id'])) set.add(id as CheckRow['id']);
    return set;
  }, []);
  const [lang, setLang] = useState<'en' | 'ar'>(i18n.language === 'ar' ? 'ar' : 'en');
  const [rows, setRows] = useState<CheckRow[]>(() => freshRows(t));
  const [files, setFiles] = useState<ResultFile[] | null>(null);
  const [answers, setAnswers] = useState<Partial<Record<CheckRow['id'], Answer>>>({});
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState(false);
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const [reportText, setReportText] = useState('');
  const started = useRef(false);

  const ran = rows.some((r) => r.status === 'pass' || r.status === 'fail');
  const setRow = (id: CheckRow['id'], patch: Partial<CheckRow>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const run = async () => {
    if (started.current) return;
    started.current = true;
    setRunning(true);
    setProblem(false);
    setFiles(null);
    setAnswers({});
    setCopied(null);
    setRows(freshRows(t));
    const made: ResultFile[] = [];
    try {
      const sample = await buildSample(lang, undefined, look);
      for (const id of IDS) {
        if (onlyIds && !onlyIds.has(id)) {
          setRow(id, { status: 'pass', ms: 0, size: 0 });
          continue;
        }
        setRow(id, { status: 'running' });
        const t0 = now();
        try {
          const story = id === 'story';
          const c = story ? { ...sample.c, output: { ...sample.c.output, style: 'social' } } : sample.c;
          const out = await generateFiles(c, sample.sp, sample.photos, story ? { formats: [], stories: true } : { formats: [id] });
          const file: ResultFile | undefined = story
            ? out.stories?.[0] && { format: 'image', name: out.stories[0].name, mime: out.stories[0].mime, data: out.stories[0].data }
            : out.files[0];
          const ms = Math.round(now() - t0);
          if (file && file.data.size > 0 && out.errors.length === 0) {
            made.push(file);
            setRow(id, { status: 'pass', ms, size: file.data.size });
          } else {
            setRow(id, { status: 'fail', ms, error: out.errors[0]?.message ?? 'No file came out' });
          }
        } catch (e) {
          console.error(e);
          setRow(id, { status: 'fail', ms: Math.round(now() - t0), error: String((e as Error)?.message ?? e) });
        }
      }
      setFiles(made);
    } catch (e) {
      console.error(e);
      setProblem(true);
    } finally {
      started.current = false;
      setRunning(false);
    }
  };

  const copyReport = async () => {
    const text = buildReport({
      platform,
      userAgent: navigator.userAgent,
      appVersion: (import.meta.env.VITE_APP_VERSION as string | undefined) ?? '0.0.0',
      now: new Date(),
      lang,
      rows,
      answers,
    });
    setReportText(text);
    setCopied((await copyText(text)) ? 'ok' : 'fail');
  };

  const answer = (id: CheckRow['id'], a: Answer) => {
    setAnswers((s) => ({ ...s, [id]: a }));
    setCopied(null);
  };

  const sampleFile = { mime: 'application/pdf', name: 'sample.pdf' };
  const device = [
    [t('exportDelivery.check.device'), t(`exportDelivery.check.os.${platform.os}`)],
    [t('exportDelivery.check.browser'), t(`exportDelivery.check.browserName.${platform.browser}`)],
    [t('exportDelivery.check.installed'), t(platform.standalone ? 'exportDelivery.check.yes' : 'exportDelivery.check.no')],
    [t('exportDelivery.check.inApp'), platform.inApp ? t(`exportDelivery.guard.app.${platform.inApp}`) : t('exportDelivery.check.no')],
    [t('exportDelivery.check.canShare'), t(platform.canShareFile(sampleFile.mime, sampleFile.name) ? 'exportDelivery.check.yes' : 'exportDelivery.check.no')],
    [t('exportDelivery.check.canSavePicker'), t(platform.canSavePicker ? 'exportDelivery.check.yes' : 'exportDelivery.check.no')],
    [t('exportDelivery.check.mainButton'), t(`exportDelivery.check.action.${resolveStrategy(platform, sampleFile).primary}`)],
  ];

  return (
    <div className="mx-auto w-full max-w-[760px] px-4 py-6 sm:px-6 lg:py-10" data-testid="export-check">
      <Link to="/settings/data" className="-ms-2 mb-2 inline-flex h-11 items-center gap-1 rounded-xl pe-3 ps-1.5 text-[14.5px] font-semibold text-accent-text hover:bg-surface-2">
        <ChevronLeft className="size-5 shrink-0 rtl:-scale-x-100" aria-hidden />
        {t('settings.back')}
      </Link>
      <PageHeader title={t('exportDelivery.check.title')} subtitle={t('exportDelivery.check.subtitle')} />

      <div className="mt-5 flex flex-col gap-5">
        {platform.inApp && (
          <p className="flex items-start gap-2 rounded-xl bg-warn-soft p-3 text-[13.5px] leading-snug text-warn" role="status">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('exportDelivery.guard.title', { app: t(`exportDelivery.guard.app.${platform.inApp}`) })}
          </p>
        )}

        <Card className="p-4 sm:p-5">
          <SectionTitle title={t('exportDelivery.check.deviceTitle')} />
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2" data-testid="check-device">
            {device.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3 border-b border-line pb-1.5 text-[14px]">
                <dt className="text-ink-3">{k}</dt>
                <dd className="font-semibold text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <Card className="p-4 sm:p-5">
          <SectionTitle title={t('exportDelivery.check.runTitle')} subtitle={t('exportDelivery.check.runHint')} />
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <span className="text-[13.5px] font-semibold text-ink-2">{t('exportDelivery.check.sampleLang')}</span>
            <Segmented
              value={lang}
              onChange={setLang}
              options={[
                { value: 'en', label: 'English' },
                { value: 'ar', label: 'العربية' },
              ]}
            />
          </div>
          <Button variant="primary" size="lg" className="w-full sm:w-auto" loading={running} icon={!running ? <Play className="size-4" aria-hidden /> : undefined} onClick={() => void run()}>
            {running ? t('exportDelivery.check.running') : ran ? t('exportDelivery.check.runAgain') : t('exportDelivery.check.run')}
          </Button>

          {problem && (
            <p className="mt-3 flex items-start gap-2 rounded-xl bg-warn-soft p-3 text-[13.5px] text-warn" role="alert">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t('exportDelivery.check.problem')}
            </p>
          )}

          {(running || ran) && (
            <ul className="mt-4 flex flex-col gap-2" data-testid="check-rows" aria-live="polite">
              {rows.map((r) => (
                <li key={r.id} data-row={r.id} data-status={r.status} className="flex items-start gap-3 rounded-xl border border-line p-3">
                  <span
                    className={cx(
                      'mt-0.5 grid size-6 shrink-0 place-items-center rounded-full',
                      r.status === 'pass' && 'bg-ok-soft text-ok',
                      r.status === 'fail' && 'bg-warn-soft text-warn',
                      (r.status === 'waiting' || r.status === 'running') && 'bg-surface-2 text-ink-3',
                    )}
                  >
                    {r.status === 'pass' ? (
                      <Check className="size-4" aria-hidden />
                    ) : r.status === 'fail' ? (
                      <X className="size-4" aria-hidden />
                    ) : r.status === 'running' ? (
                      <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                    ) : (
                      <CircleDashed className="size-4" aria-hidden />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-semibold text-ink">{r.label}</div>
                    <div className="text-[12.5px] text-ink-3 tnum">
                      {r.status === 'pass' && t('exportDelivery.check.passed', { time: formatSeconds(r.ms ?? 0), size: formatBytes(r.size ?? 0) })}
                      {r.status === 'fail' && t('exportDelivery.check.failed', { time: formatSeconds(r.ms ?? 0) })}
                      {r.status === 'running' && t('exportDelivery.check.working')}
                      {r.status === 'waiting' && t('exportDelivery.check.waiting')}
                    </div>
                    {r.status === 'fail' && r.error && <div className="mt-0.5 break-words text-[12.5px] text-warn">{r.error}</div>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {files && files.length > 0 && (
          <ExportResults
            files={files}
            title={t('exportDelivery.check.tryTitle')}
            rowExtra={(f) => {
              const id = (f.format === 'image' ? 'story' : f.format) as CheckRow['id'];
              const a = answers[id];
              return (
                <div role="group" aria-label={t('exportDelivery.check.arrived')} className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
                  <span className="me-1 text-[13px] font-semibold text-ink-2">{t('exportDelivery.check.arrived')}</span>
                  <Button size="sm" variant={a === 'yes' ? 'primary' : 'secondary'} aria-pressed={a === 'yes'} onClick={() => answer(id, 'yes')}>
                    {t('exportDelivery.check.yes')}
                  </Button>
                  <Button size="sm" variant={a === 'no' ? 'primary' : 'secondary'} aria-pressed={a === 'no'} onClick={() => answer(id, 'no')}>
                    {t('exportDelivery.check.no')}
                  </Button>
                </div>
              );
            }}
          />
        )}

        {ran && !running && (
          <Card className="p-4 sm:p-5">
            <SectionTitle title={t('exportDelivery.check.reportTitle')} subtitle={t('exportDelivery.check.reportHint')} />
            <Button variant="secondary" icon={<ClipboardCopy className="size-4" aria-hidden />} onClick={() => void copyReport()}>
              {t('exportDelivery.check.copyReport')}
            </Button>
            <p className="mt-2 min-h-5 text-[13px] text-ink-2" role="status">
              {copied === 'ok' ? t('exportDelivery.check.copied') : copied === 'fail' ? t('exportDelivery.check.copyFailed') : ''}
            </p>
            {copied === 'fail' && <textarea readOnly value={reportText} rows={8} dir="ltr" onFocus={(e) => e.currentTarget.select()} className="mt-1 w-full rounded-xl border border-line bg-surface-2 p-3 font-mono text-[12px] text-ink" aria-label={t('exportDelivery.check.reportTitle')} />}
          </Card>
        )}
      </div>
    </div>
  );
}
