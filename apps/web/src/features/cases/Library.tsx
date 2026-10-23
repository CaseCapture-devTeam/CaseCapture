import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useDebouncedLiveQuery } from '@/lib/liveQuery';
import { FolderOpen, Share2, LayoutGrid, List, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { db } from '@/storage/db';
import type { CaseRecord, CaseStatus } from '@/domain/types';
import { editedOf } from '@/domain/edited';
import { Button, EmptyState, IconButton, PageHeader, Segmented, cx, inputCls } from '@/ui/primitives';
import { Dialog, confirmDialogWithOption, toast } from '@/ui/overlays';
import { driveDeleteOption } from '@/features/drive/deleteOption';
import { allSpecialties, useSpecialties } from '@/app/stores';
import { useNewCase } from './newCase';
import { CaseCard, CaseRow } from './CaseCard';
import { CasesTabs } from './CasesTabs';
import { useCaseActions } from './useCaseActions';
import { trackStatusChanged } from '@/features/sync/caseEvents';
import { deleteCasesForever, emptyTrash, restoreCases, trashCases } from './repo';
import { pruneSelection } from './selection';
import { useSafeRunner } from './useSafeRunner';
import { useShareFromMenu } from '@/features/team/useShareFromMenu';
import { FollowedCases } from '@/features/share/FollowedCases';
import { CasesLoading, useGlance, useRememberGlance } from './GlanceCards';
import { PatientAnswers } from '@/features/patientPage/retention/PatientAnswers';

type Sort = 'updated' | 'created' | 'name';
const STATUSES: CaseStatus[] = ['draft', 'active', 'completed', 'archived'];

function readPref<T extends string>(k: string, d: T): T {
  try {
    return (localStorage.getItem(k) as T) || d;
  } catch {
    return d;
  }
}

export default function Library() {
  const { t, i18n } = useTranslation();
  const showNew = useNewCase((s) => s.show);
  const baseActions = useCaseActions();
  const run = useSafeRunner();
  const customRows = useSpecialties((s) => s.custom);
  // "Share a case" from the Home rewards card leads here (`?hint=share`): one calm line says what to do, and goes away with a tap on its close button.
  const [params, setParams] = useSearchParams();
  const shareHint = params.get('hint') === 'share';
  const closeShareHint = () =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete('hint');
        return next;
      },
      { replace: true },
    );
  const [q, setQ] = useState('');
  const [sp, setSp] = useState('all');
  const [status, setStatus] = useState<'all' | CaseStatus>('all');
  const [sort, setSort] = useState<Sort>(() => readPref('cc.sort', 'updated'));
  const [view, setView] = useState<'grid' | 'list'>(() => readPref('cc.view', 'grid'));
  const [trash, setTrash] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  /** A bulk action is running: its buttons are disabled so a second tap cannot start it again. */
  const [busy, setBusy] = useState(false);
  /** In the trash, the case the dentist tapped (it cannot be opened, so it offers Restore / Delete forever). */
  const [trashTarget, setTrashTarget] = useState<CaseRecord | null>(null);
  // "Share with colleagues" from a card's menu: one dialog for the whole page.
  const teamShare = useShareFromMenu();
  const actions = useMemo(() => ({ ...baseActions, inspectTrashed: trash ? setTrashTarget : undefined, shareTeam: teamShare.share }), [baseActions, trash, teamShare.share]);
  const ar = i18n.language === 'ar';

  // (Read again a moment after a change, once, however many writes a backup pass makes: see lib/liveQuery.)
  const all = useDebouncedLiveQuery(['cases'], () => db.cases.toArray());
  // Until that first read has finished the page shows the last known list (never an empty page, never "No cases yet"); each real read refreshes it.
  const glance = useGlance();
  useRememberGlance(all);
  const list = useMemo(() => {
    if (!all) return [];
    const needle = q.trim().toLowerCase();
    let r = all.filter((c) => (trash ? !!c.deletedAt : !c.deletedAt));
    if (sp !== 'all') r = r.filter((c) => c.specialty === sp);
    if (status !== 'all') r = r.filter((c) => c.status === status);
    if (needle)
      r = r.filter((c) =>
        [c.patient.name, c.patient.cc, c.casetype, c.patient.fileNo, ...c.tags, ...c.findings.map((f) => f.text)].some((x) => (x || '').toLowerCase().includes(needle)),
      );
    const by: Record<Sort, (a: CaseRecord, b: CaseRecord) => number> = {
      // ("Last edited": the dentist's own last edit, not the app's own saves - see domain/edited.ts)
      updated: (a, b) => editedOf(b) - editedOf(a),
      created: (a, b) => b.createdAt - a.createdAt,
      name: (a, b) => (a.patient.name || '~').localeCompare(b.patient.name || '~'),
    };
    return r.sort(by[sort]);
  }, [all, q, sp, status, sort, trash]);

  // The selection only ever holds cases that are on screen: when one disappears (deleted, restored, filtered out) it leaves.
  useEffect(() => {
    if (all) setSel((s) => pruneSelection(s, list.map((c) => c.id)));
  }, [all, list]);
  const switchTrash = () => {
    setTrash((x) => !x);
    setSel(new Set());
    setTrashTarget(null);
  };

  const usedSpecialties = useMemo(() => new Set((all ?? []).map((c) => c.specialty)), [all]);
  // An own template that is hidden from the New case list (or was deleted on another device) is still a filter for the cases that use it.
  const listed = allSpecialties();
  const specialtyOptions = [...listed, ...customRows.filter((c) => (c.hidden || c.deletedAt) && !listed.some((s) => s.id === c.id))].filter((s) => usedSpecialties.has(s.id));
  const filtered = q || sp !== 'all' || status !== 'all';
  const setPref = (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* ignore */
    }
  };
  const toggleSel = (id: string, on: boolean) =>
    setSel((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const bulkStatus = async (st: CaseStatus) => {
    const before = await db.cases.bulkGet([...sel]);
    await db.cases.bulkUpdate([...sel].map((key) => ({ key, changes: { status: st, updatedAt: Date.now() } })));
    for (const row of before) if (row && row.status !== st) void trackStatusChanged(row, st);
    setSel(new Set());
  };
  /** Run one bulk action with a busy flag and an error toast; the selection is cleared when it worked. */
  const bulk = async (key: string, fn: (ids: string[]) => Promise<void>) => {
    if (busy) return;
    const ids = [...sel];
    setBusy(true);
    try {
      if (await run(key, () => fn(ids))) setSel(new Set());
    } finally {
      setBusy(false);
    }
  };
  // One transaction, one message, one Undo for the whole selection.
  const bulkTrash = () =>
    bulk('bulk-trash', async (ids) => {
      const n = await trashCases(ids);
      toast(t('library.trashedMany', { count: n }), { action: { label: t('common.undo'), run: () => void run('bulk-undo', () => restoreCases(ids)) } });
    });
  const bulkRestore = () =>
    bulk('bulk-restore', async (ids) => {
      const n = await restoreCases(ids);
      toast(t('library.restoredMany', { count: n }), { tone: 'ok' });
    });
  const bulkDestroy = () =>
    bulk('bulk-destroy', async (ids) => {
      const answer = await confirmDialogWithOption({ title: t('library.deleteForever'), body: t('library.confirmDeleteMany', { count: ids.length }), danger: true, confirmLabel: t('common.delete'), option: driveDeleteOption(ids.length) });
      if (!answer.ok) return;
      const n = await deleteCasesForever(ids, { trashDriveFolder: answer.checked });
      toast(t('library.deletedMany', { count: n }));
    });
  const doEmptyTrash = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await run('empty-trash', async () => {
        // The real number to be deleted: EVERYTHING in the trash, not what the search box or a filter currently shows.
        const total = await db.cases.filter((c) => !!c.deletedAt).count();
        if (total === 0) return;
        const answer = await confirmDialogWithOption({ title: t('library.emptyTrash'), body: t('library.confirmEmptyTrash', { count: total }), danger: true, confirmLabel: t('library.emptyTrash'), option: driveDeleteOption(total) });
        if (!answer.ok) return;
        // "Everything in the trash", not only what the search box currently shows.
        const n = await emptyTrash({ trashDriveFolder: answer.checked });
        setSel(new Set());
        toast(t('library.deletedMany', { count: n }));
      });
    } finally {
      setBusy(false);
    }
  };
  /** Close the dialog first, then act one tick later (a confirm must not open while this dialog is closing). */
  const fromDialog = (act: (c: CaseRecord) => void) => {
    const c = trashTarget;
    if (!c) return;
    setTrashTarget(null);
    setTimeout(() => act(c), 0);
  };

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <PageHeader
        title={trash ? t('library.trash') : t('library.title')}
        subtitle={trash ? t('library.trashHint') : all ? t('library.subtitle', { count: list.length }) : glance.length > 0 ? t('library.subtitle', { count: glance.length }) : t('library.loadingCases')}
        actions={
          <>
            {trash && list.length > 0 && (
              <Button variant="ghost" className="text-danger" icon={<Trash2 className="size-4" />} disabled={busy} onClick={() => void doEmptyTrash()}>
                {t('library.emptyTrash')}
              </Button>
            )}
            <Button variant={trash ? 'soft' : 'ghost'} icon={<Trash2 className="size-4" />} onClick={switchTrash}>
              {t('library.trash')}
            </Button>
            {!trash && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={showNew}>
                {t('nav.newCase')}
              </Button>
            )}
          </>
        }
      />

      {/* Cases · My templates. Not in the trash, which is a corner of the case list rather than a page of its own. */}
      {!trash && <CasesTabs className="mt-5" />}

      {!trash && shareHint && (
        <div role="status" data-testid="library-share-hint" className="mt-3 flex items-start gap-2.5 rounded-xl border border-accent/30 bg-accent-soft px-3 py-2">
          <Share2 className="mt-1 size-4 shrink-0 text-accent-text" aria-hidden />
          <p className="min-w-0 flex-1 py-1 text-[13.5px] font-medium leading-snug text-accent-text">{t('library.shareHint')}</p>
          <IconButton size="sm" label={t('library.shareHintClose')} onClick={closeShareHint}>
            <X className="size-4" />
          </IconButton>
        </div>
      )}

      {!trash && <PatientAnswers />}

      {/* Toolbar */}
      <div className={cx('sticky top-[env(safe-area-inset-top)] z-[var(--z-sticky)] md:top-0 -mx-4 flex flex-wrap items-center gap-2 bg-bg/90 px-4 py-2.5 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10', trash ? 'mt-6' : 'mt-3')}>
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('library.searchPh')} className={cx(inputCls, 'h-10 ps-9')} aria-label={t('common.search')} />
        </div>
        <select value={sp} onChange={(e) => setSp(e.target.value)} className={cx(inputCls, 'h-10 !w-auto pe-8')} aria-label={t('library.filterSpecialty')}>
          <option value="all">{t('library.filterSpecialty')}: {t('common.all')}</option>
          {specialtyOptions.map((s) => (
            <option key={s.id} value={s.id}>
              {ar ? s.nameAr : s.name}
            </option>
          ))}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={cx(inputCls, 'h-10 !w-auto pe-8')} aria-label={t('library.filterStatus')}>
          <option value="all">{t('library.filterStatus')}: {t('common.all')}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </select>
        <select
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as Sort);
            setPref('cc.sort', e.target.value);
          }}
          className={cx(inputCls, 'h-10 !w-auto pe-8')}
          aria-label={t('library.sort')}
        >
          <option value="updated">{t('library.sortUpdated')}</option>
          <option value="created">{t('library.sortCreated')}</option>
          <option value="name">{t('library.sortName')}</option>
        </select>
        <Segmented
          size="sm"
          value={view}
          onChange={(v) => {
            setView(v);
            setPref('cc.view', v);
          }}
          options={[
            { value: 'grid', ariaLabel: t('library.grid'), label: <LayoutGrid className="size-4" aria-hidden /> },
            { value: 'list', ariaLabel: t('library.list'), label: <List className="size-4" aria-hidden /> },
          ]}
        />
      </div>

      {sel.size > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-accent/30 bg-accent-soft px-3 py-2">
          <span className="text-[13.5px] font-semibold text-accent-text">{t('library.selected', { count: sel.size })}</span>
          {trash ? (
            <>
              <Button size="sm" variant="ghost" icon={<RotateCcw className="size-4" />} disabled={busy} onClick={() => void bulkRestore()}>
                {t('library.restoreSelected')}
              </Button>
              <Button size="sm" variant="ghost" className="text-danger" icon={<Trash2 className="size-4" />} disabled={busy} onClick={() => void bulkDestroy()}>
                {t('library.deleteForeverSelected')}
              </Button>
            </>
          ) : (
            <>
              <span className="text-[13px] text-ink-3">· {t('library.markStatus')}</span>
              {STATUSES.map((s) => (
                <Button key={s} size="sm" variant="ghost" disabled={busy} onClick={() => void run(`status:${s}`, () => bulkStatus(s))}>
                  {t(`status.${s}`)}
                </Button>
              ))}
              <Button size="sm" variant="ghost" className="text-danger" icon={<Trash2 className="size-4" />} disabled={busy} onClick={() => void bulkTrash()}>
                {t('library.moveToTrash')}
              </Button>
            </>
          )}
          <IconButton size="sm" label={t('common.close')} className="ms-auto" onClick={() => setSel(new Set())}>
            <X className="size-4" />
          </IconButton>
        </div>
      )}

      <div className="mt-4">
        {!all ? (
          <CasesLoading glance={!trash && !filtered ? glance : []} view={view} />
        ) : list.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={<Search className="size-6" />}
              title={t('library.noMatch')}
              action={
                <Button onClick={() => { setQ(''); setSp('all'); setStatus('all'); }}>
                  {t('library.clearFilters')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={trash ? <Trash2 className="size-6" /> : <FolderOpen className="size-6" />}
              title={trash ? t('library.trash') : t('library.emptyTitle')}
              body={trash ? t('library.trashHint') : t('library.emptyBody')}
              action={!trash && <Button variant="primary" icon={<Plus className="size-4" />} onClick={showNew}>{t('nav.newCase')}</Button>}
            />
          )
        ) : view === 'grid' ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {list.map((c) => (
              <CaseCard key={c.id} c={c} actions={actions} selected={sel.has(c.id)} onSelect={(on) => toggleSel(c.id, on)} />
            ))}
          </div>
        ) : (
          <div className="divide-y divide-line rounded-[var(--radius)] border border-line bg-surface p-1.5">
            {list.map((c) => (
              <CaseRow key={c.id} c={c} actions={actions} selected={sel.has(c.id)} onSelect={(on) => toggleSel(c.id, on)} />
            ))}
          </div>
        )}
      </div>

      {!trash && <FollowedCases />}

      {teamShare.dialog}

      <Dialog
        open={!!trashTarget}
        onOpenChange={(o) => !o && setTrashTarget(null)}
        size="sm"
        title={t('library.trashedCaseTitle')}
        description={trashTarget ? `${trashTarget.patient.name || t('editor.untitled')} — ${t('library.trashedCaseBody')}` : undefined}
        footer={
          <>
            <Button size="lg" className="text-danger" icon={<Trash2 className="size-4" />} onClick={() => fromDialog((c) => baseActions.destroy?.(c))}>
              {t('library.deleteForever')}
            </Button>
            <Button size="lg" variant="primary" icon={<RotateCcw className="size-4" />} onClick={() => fromDialog((c) => baseActions.restore?.(c))}>
              {t('common.restore')}
            </Button>
          </>
        }
      />
    </div>
  );
}
