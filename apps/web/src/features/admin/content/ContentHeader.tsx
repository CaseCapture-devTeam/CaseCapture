import { timeText } from '@/lib/dates';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Check, CircleDashed, Download, FileDown, FileUp, Loader2, MoreHorizontal, Send, TriangleAlert, Undo2 } from 'lucide-react';
import type { ContentIssue } from '@casecapture/shared';
import { Badge, Button, Card, PageHeader, cx } from '@/ui/primitives';
import { Dialog, Menu, confirmDialog, toast } from '@/ui/overlays';
import { contentAdminApi } from '@/features/content/adminApi';
import { isApiError } from '@/features/auth/api';
import { errorText } from '../errors';
import { formatStamp } from '../format';
import { downloadBlob, contentFileName } from './download';
import { isUnsaved, selectSaveState, useEditor, type SaveState } from './editorStore';
import { PublishDialog } from './PublishDialog';
import { describeLocation } from './ProblemsPanel';
import { locateIssue } from './paths';
import { issueText } from './ui';

/** The save status in words ("Saving…", "Draft saved", "Couldn't save - retry", "Fix 2 problems to save"). */
function SaveStatus({ state, count, savedAt, onRetry, onShowProblems }: { state: SaveState; count: number; savedAt: number | null; onRetry: () => void; onShowProblems: () => void }) {
  const { t, i18n } = useTranslation();
  const base = 'inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold';
  if (state === 'error')
    return (
      <button type="button" onClick={onRetry} className={cx(base, 'bg-danger-soft text-danger hover:brightness-95')}>
        <AlertCircle className="size-4" aria-hidden />
        {t('console.content.save.failed')}
      </button>
    );
  if (state === 'invalid')
    return (
      <button type="button" onClick={onShowProblems} className={cx(base, 'bg-warn-soft text-warn hover:brightness-95')}>
        <TriangleAlert className="size-4" aria-hidden />
        {t('console.content.save.invalid', { count })}
      </button>
    );
  return (
    <span role="status" aria-live="polite" className={cx(base, state === 'saved' ? 'bg-ok-soft text-ok' : 'bg-surface-2 text-ink-2')}>
      {state === 'saving' ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : state === 'unsaved' ? <CircleDashed className="size-4" aria-hidden /> : <Check className="size-4" aria-hidden />}
      {state === 'saving'
        ? t('console.content.save.saving')
        : state === 'unsaved'
          ? t('console.content.save.unsaved')
          : timeText(savedAt, i18n.language === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' })
            ? t('console.content.save.savedAt', { time: timeText(savedAt, i18n.language === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) })
            : t('console.content.save.saved')}
    </span>
  );
}

/** Title, status of the published version and the draft, and the actions: Publish, Discard, Export, Import. */
export function ContentHeader({ onShowProblems }: { onShowProblems: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const meta = useEditor((s) => s.meta);
  const issues = useEditor((s) => s.issues);
  const unsaved = useEditor(isUnsaved);
  const saveState = useEditor(selectSaveState);
  const savedAt = useEditor((s) => s.lastSavedAt);
  const flush = useEditor((s) => s.flush);
  const fileRef = useRef<HTMLInputElement>(null);
  const [publishing, setPublishing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [importIssues, setImportIssues] = useState<ContentIssue[] | null>(null);
  const [busy, setBusy] = useState(false);

  const published = meta?.publishedVersion ?? 0;
  const hasChanges = !!meta?.dirty || unsaved;
  const canPublish = issues.length === 0 && (hasChanges || published === 0);

  const openPublish = async () => {
    setChecking(true);
    const ok = await flush(); // the draft on the server is what gets published
    setChecking(false);
    if (ok) setPublishing(true);
    else toast(t('console.content.save.publishBlocked'), { tone: 'error' });
  };

  const discard = async () => {
    const ok = await confirmDialog({ title: t('console.content.discard.title'), body: t('console.content.discard.body'), confirmLabel: t('console.content.discard.confirm'), danger: true });
    if (!ok) return;
    setBusy(true);
    try {
      await useEditor.getState().discardDraft();
      toast(t('console.content.discard.done'), { tone: 'ok' });
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const exportFile = async (source: 'draft' | 'published') => {
    setBusy(true);
    try {
      // What is on the server is exported, so save what is on screen first.
      if (source === 'draft' && !(await flush())) {
        toast(t('console.content.save.publishBlocked'), { tone: 'error' });
        return;
      }
      downloadBlob(await contentAdminApi.export(source), contentFileName(source));
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = ''; // the same file can be picked again
    if (!file) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      toast(t('console.content.import.notJson'), { tone: 'error' });
      return;
    }
    if (hasChanges) {
      const ok = await confirmDialog({ title: t('console.content.import.replaceTitle'), body: t('console.content.import.replaceBody'), confirmLabel: t('console.content.import.replaceConfirm'), danger: true });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await useEditor.getState().importDoc(parsed);
      toast(t('console.content.import.done'), { tone: 'ok' });
    } catch (e) {
      if (isApiError(e) && e.code === 'invalid_content') {
        const fields = Object.entries(e.fields).map(([path, code]) => ({ path, code: code as ContentIssue['code'], message: '' }));
        setImportIssues(fields);
      } else toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('console.content.title')} subtitle={t('console.content.subtitle')} />

      <Card className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {published === 0 ? <Badge tone="neutral">{t('console.content.status.builtIn')}</Badge> : <Badge tone="accent">{t('console.content.status.published', { version: published })}</Badge>}
            {hasChanges ? <Badge tone="warn">{t('console.content.status.unpublished')}</Badge> : <Badge tone="ok">{t('console.content.status.upToDate')}</Badge>}
            <SaveStatus state={saveState} count={issues.length} savedAt={savedAt} onRetry={() => void flush()} onShowProblems={onShowProblems} />
            {issues.length > 0 && saveState !== 'invalid' && (
              <button type="button" onClick={onShowProblems} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-danger-soft px-3 text-[13px] font-semibold text-danger hover:brightness-95">
                <TriangleAlert className="size-4" aria-hidden />
                {t('console.content.problemsCount', { count: issues.length })}
              </button>
            )}
          </div>
          <p className="text-[13px] text-ink-3">
            {meta?.source === 'draft' && meta.updatedAt
              ? t('console.content.status.lastEdit', { name: meta.updatedBy?.name || t('console.content.history.unknown'), when: formatStamp(meta.updatedAt, lang) })
              : published === 0
                ? t('console.content.status.builtInHint')
                : t('console.content.status.noDraft')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" icon={<Send className="size-4" aria-hidden />} loading={checking} disabled={!canPublish || busy} onClick={() => void openPublish()} title={issues.length > 0 ? t('console.content.publish.blockedByProblems', { count: issues.length }) : undefined}>
            {t('console.content.publish.button')}
          </Button>
          <Button variant="secondary" icon={<Undo2 className="size-4" aria-hidden />} disabled={!hasChanges || busy} onClick={() => void discard()}>
            {t('console.content.discard.button')}
          </Button>
          <Menu
            align="end"
            trigger={
              <Button variant="secondary" disabled={busy} icon={<MoreHorizontal className="size-4" aria-hidden />} aria-label={t('console.content.file.menu')}>
                {t('console.content.file.button')}
              </Button>
            }
            items={[
              { label: t('console.content.file.exportDraft'), icon: <FileDown />, onSelect: () => void exportFile('draft') },
              { label: t('console.content.file.exportPublished'), icon: <Download />, onSelect: () => void exportFile('published'), disabled: published === 0 },
              { label: t('console.content.file.import'), icon: <FileUp />, onSelect: () => fileRef.current?.click(), separatorBefore: true },
            ]}
          />
          <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-label={t('console.content.file.import')} onChange={(e) => void onFile(e.target.files?.[0])} />
        </div>
      </Card>

      <PublishDialog open={publishing} onOpenChange={setPublishing} />

      <Dialog
        open={!!importIssues}
        onOpenChange={(o) => !o && setImportIssues(null)}
        title={t('console.content.import.problemsTitle')}
        description={t('console.content.import.problemsBody')}
        size="md"
        footer={
          <Button variant="primary" onClick={() => setImportIssues(null)}>
            {t('common.close')}
          </Button>
        }
      >
        <ul className="flex flex-col gap-1.5 pt-2">
          {(importIssues ?? []).slice(0, 30).map((i) => (
            <li key={`${i.path}|${i.code}`} className="rounded-xl border border-line px-3 py-2 text-[13px]">
              <span className="block font-semibold text-ink">{describeLocation(t, locateIssue(i.path), [], lang)}</span>
              <span className="block text-danger">{issueText(t, i.code)}</span>
              <span dir="ltr" className="block truncate text-start font-mono text-[11.5px] text-ink-3">
                {i.path}
              </span>
            </li>
          ))}
          {(importIssues?.length ?? 0) > 30 && <li className="text-[13px] text-ink-3">{t('console.content.chips.moreProblems', { count: (importIssues?.length ?? 0) - 30 })}</li>}
        </ul>
      </Dialog>
    </div>
  );
}
