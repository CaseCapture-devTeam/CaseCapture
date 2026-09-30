import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, History as HistoryIcon, RotateCcw, Undo2 } from 'lucide-react';
import { diffContent, type ContentDoc, type ContentVersionRow } from '@casecapture/shared';
import { Badge, Button, Card, EmptyState } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { contentAdminApi } from '@/features/content/adminApi';
import { useContent } from '@/features/content/store';
import { formatStamp } from '../format';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { JsonDiff } from '../ui/JsonDiff';
import { useLoader } from '../ui/hooks';
import { ChangeSummary } from './ChangeSummary';
import { useEditor } from './editorStore';
import { NoteDialog } from './NoteDialog';

/** Only the parts an editor changes (the version number and time always differ and would drown the real changes). */
const body = (d: ContentDoc) => ({ specialties: d.specialties, exportAccess: d.exportAccess, exportDefaults: d.exportDefaults });

/** `/admin/content/history`: every published version, with preview and one-click rollback. */
export default function History() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const load = useLoader(() => contentAdminApi.versions(), []);
  const current = useEditor((s) => s.meta?.publishedVersion ?? 0);
  const [preview, setPreview] = useState<ContentVersionRow | null>(null);
  const [rollback, setRollback] = useState<ContentVersionRow | null>(null);

  const rows = useMemo(() => [...(load.data?.versions ?? [])].sort((a, b) => b.version - a.version), [load.data]);

  if (load.error && !load.data) return <ErrorState error={load.error} onRetry={() => void load.reload()} />;
  if (!load.data) return <LoadingBlock rows={3} />;

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-[70ch] text-[13.5px] text-ink-3">{t('console.content.history.hint')}</p>

      {rows.length === 0 ? (
        <Card>
          <EmptyState icon={<HistoryIcon className="size-6" aria-hidden />} title={t('console.content.history.empty')} body={t('console.content.history.emptyBody')} />
        </Card>
      ) : (
        <ol className="flex flex-col gap-2.5">
          {rows.map((v) => {
            const isCurrent = v.version === current;
            return (
              <li key={v.version}>
                <Card className="flex flex-wrap items-center gap-x-4 gap-y-3 p-3.5 sm:p-4">
                  <div className="min-w-0 flex-1 basis-64">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[16px] font-bold text-ink tnum">{t('console.content.history.version', { version: v.version })}</span>
                      {isCurrent && <Badge tone="ok">{t('console.content.history.current')}</Badge>}
                      {v.isRollbackOf !== null && (
                        <Badge tone="warn">
                          <Undo2 className="size-3" aria-hidden />
                          {t('console.content.history.rollbackOf', { version: v.isRollbackOf })}
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 text-[14px] text-ink-2">{v.note || <span className="text-ink-3">{t('console.content.history.noNote')}</span>}</p>
                    <p className="mt-0.5 text-[12.5px] text-ink-3">
                      {t('console.content.history.by', { name: v.publishedBy?.name || t('console.content.history.unknown') })} · <span className="tnum">{formatStamp(v.publishedAt, lang)}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" icon={<Eye className="size-4" aria-hidden />} onClick={() => setPreview(v)}>
                      {t('console.content.history.preview')}
                    </Button>
                    <Button variant="secondary" icon={<RotateCcw className="size-4" aria-hidden />} disabled={isCurrent} onClick={() => setRollback(v)} title={isCurrent ? t('console.content.history.alreadyCurrent') : undefined}>
                      {t('console.content.history.rollback')}
                    </Button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ol>
      )}

      <PreviewDialog row={preview} onClose={() => setPreview(null)} current={current} onRollback={(v) => { setPreview(null); setRollback(v); }} />

      <NoteDialog
        open={!!rollback}
        onOpenChange={(o) => !o && setRollback(null)}
        title={t('console.content.history.rollbackTitle', { version: rollback?.version ?? 0 })}
        description={t('console.content.history.rollbackBody', { version: rollback?.version ?? 0, next: (rows[0]?.version ?? current) + 1 })}
        confirmLabel={t('console.content.history.rollbackConfirm')}
        noteLabel={t('console.content.history.rollbackNote')}
        noteHint={t('console.content.history.rollbackNoteHint')}
        onConfirm={async (note) => {
          if (!rollback) return;
          const res = await contentAdminApi.rollback(rollback.version, note || undefined);
          toast(t('console.content.history.rolledBack', { from: rollback.version, version: res.version.version }), { tone: 'ok' });
          try {
            await useEditor.getState().syncAfterPublish();
          } catch {
            /* refreshed on the next load */
          }
          void useContent.getState().refresh();
          void load.reload();
        }}
      >
        <Callout tone="info">{t('console.content.history.draftKept')}</Callout>
      </NoteDialog>
    </div>
  );
}

function PreviewDialog({ row, onClose, current, onRollback }: { row: ContentVersionRow | null; onClose: () => void; current: number; onRollback: (v: ContentVersionRow) => void }) {
  const { t } = useTranslation();
  const loadPublished = useEditor((s) => s.loadPublished);
  const [docs, setDocs] = useState<{ version: ContentDoc; published: ContentDoc } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!row) return;
    let live = true;
    setDocs(null);
    setError(null);
    Promise.all([contentAdminApi.version(row.version), loadPublished()]).then(
      ([v, published]) => live && setDocs({ version: v.doc, published }),
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
  }, [row, loadPublished, tries]);

  const summary = useMemo(() => (docs ? diffContent(docs.published, docs.version) : null), [docs]);
  const enabled = docs ? Object.values(docs.version.specialties.items).filter((s) => s.enabled).length : 0;
  const total = docs ? Object.keys(docs.version.specialties.items).length : 0;

  return (
    <Dialog
      open={!!row}
      onOpenChange={(o) => !o && onClose()}
      title={t('console.content.history.previewTitle', { version: row?.version ?? 0 })}
      description={t('console.content.history.previewHint', { current })}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.close')}
          </Button>
          {row && row.version !== current && (
            <Button variant="primary" icon={<RotateCcw className="size-4" aria-hidden />} onClick={() => onRollback(row)}>
              {t('console.content.history.rollbackTo', { version: row.version })}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-2">
        {error ? (
          <ErrorState error={error} onRetry={() => setTries((n) => n + 1)} />
        ) : !docs || !summary ? (
          <LoadingBlock rows={2} />
        ) : (
          <>
            <p className="text-[13.5px] text-ink-3">{t('console.content.history.previewCounts', { total, enabled })}</p>
            <ChangeSummary summary={summary} docs={[docs.version, docs.published]} empty={t('console.content.history.sameAsCurrent')} />
            <Details title={t('console.content.history.technical')}>
              <JsonDiff before={body(docs.published)} after={body(docs.version)} />
            </Details>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** A collapsed section: its content is only drawn once opened (the technical view can be long). */
function Details({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="min-h-11 text-[13.5px] font-semibold text-accent-text hover:underline">
        {title}
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  );
}
