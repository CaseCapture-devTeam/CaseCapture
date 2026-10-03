import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Send } from 'lucide-react';
import { diffContent, recordsNewSeen, type ContentDoc } from '@casecapture/shared';
import { toast } from '@/ui/overlays';
import { contentAdminApi } from '@/features/content/adminApi';
import { useContent } from '@/features/content/store';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { ChangeSummary } from './ChangeSummary';
import { diffLines } from './docOps';
import { useEditor } from './editorStore';
import { NoteDialog } from './NoteDialog';

/** Shows what will change, asks for a short note, and publishes the saved draft as the next version. */
export function PublishDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation();
  const doc = useEditor((s) => s.doc);
  const version = useEditor((s) => s.meta?.publishedVersion ?? 0);
  const loadPublished = useEditor((s) => s.loadPublished);
  const [published, setPublished] = useState<ContentDoc | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setPublished(null);
    setError(null);
    loadPublished().then(
      (d) => live && setPublished(d),
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
  }, [open, loadPublished, tries]);

  const summary = useMemo(() => (published && doc ? diffContent(published, doc) : null), [published, doc]);
  const changed = !!summary && diffLines(summary).length > 0;
  // The very first publish may be the built-in content as it is (the server allows it).
  // Keeping or removing the newly offered tools is itself a change: publishing records them as seen, so they are not offered again.
  const recordsTools = !!published && !!doc && recordsNewSeen(doc, published);
  const canPublish = !!summary && (changed || recordsTools || version === 0);

  return (
    <NoteDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('console.content.publish.title')}
      description={t('console.content.publish.hint', { version: version + 1 })}
      confirmLabel={t('console.content.publish.confirm')}
      noteLabel={t('console.content.publish.note')}
      noteHint={t('console.content.publish.noteHint')}
      canConfirm={canPublish}
      size="md"
      onConfirm={async (note) => {
        const res = await contentAdminApi.publish(note);
        toast(t('console.content.publish.done', { version: res.version.version }), { tone: 'ok' });
        try {
          await useEditor.getState().syncAfterPublish();
        } catch {
          /* the header refreshes on the next load */
        }
        void useContent.getState().refresh();
      }}
    >
      <div className="flex flex-col gap-2">
        <h3 className="text-[13px] font-bold uppercase tracking-[0.05em] text-ink-3">{t('console.content.publish.changes')}</h3>
        {error ? (
          <ErrorState error={error} onRetry={() => setTries((n) => n + 1)} />
        ) : !summary ? (
          <LoadingBlock rows={1} />
        ) : (
          <>
            <ChangeSummary summary={summary} docs={[doc, published]} empty={version === 0 ? t('console.content.publish.firstBuiltIn') : recordsTools ? t('console.content.publish.toolsOnly') : t('console.content.publish.noChanges')} />
          </>
        )}
      </div>
      <Callout tone="info" className="flex items-start gap-2">
        <Send className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{t('console.content.publish.everyone')}</span>
      </Callout>
    </NoteDialog>
  );
}
