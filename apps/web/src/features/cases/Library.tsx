import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useDebouncedLiveQuery } from '@/lib/liveQuery';
import { ArrowLeft, CheckSquare, FolderOpen, Share2, LayoutGrid, List, Plus, RotateCcw, Search, SlidersHorizontal, Trash2, X } from 'lucide-react';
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
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { useMediaQuery } from '@/lib/hooks';
import { isSample } from '@/features/sample/flag';
import { pt } from '@/lib/protoText';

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
  // PROTOTYPE (new design, owner 2026-11-28): the search on its own line, then Specialty, Status, Order and the view on ONE row (it scrolls sideways on a narrow phone);
  // a phone opens in List view until the dentist picks a view; tick boxes only after "Select"; the trash is a quiet link at the end of the list
  const oneRow = !!readDiagnoseProto();
  const wideHead = useMediaQuery('(min-width: 768px)');
  const [view, setView] = useState<'grid' | 'list'>(() => readPref('cc.view', oneRow && typeof window !== 'undefined' && window.innerWidth < 640 ? 'list' : 'grid'));
  const [selecting, setSelecting] = useState(false);
  // Home's numbers open the cases they count: ?exported=1 (exported at least once), ?made=month (made this calendar month)
  const onlyExported = oneRow && params.get('exported') === '1';
  const onlyThisMonth = oneRow && params.get('made') === 'month';
  const dropCount = (key: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete(key);
        return next;
      },
      { replace: true },
    );
  const toggleCount = (key: 'made' | 'exported') =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (next.has(key)) next.delete(key);
        else next.set(key, key === 'made' ? 'month' : '1');
        return next;
      },
      { replace: true },
    );
  const [trash, setTrash] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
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
    let r = all.filter((c) => (trash ? !!c.deletedAt : !c.deletedAt) && !isSample(c));
    if (sp !== 'all') r = r.filter((c) => c.specialty === sp);
    if (status !== 'all') r = r.filter((c) => c.status === status);
    if (onlyExported) r = r.filter((c) => !!c.exportedAt);
    if (onlyThisMonth) {
      const start = new Date();
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
      r = r.filter((c) => c.createdAt >= start.getTime());
    }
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
  }, [all, q, sp, status, sort, trash, onlyExported, onlyThisMonth]);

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
  // the counts on the "This month" and "Exported" chips (live cases, no sample case)
  const counts = useMemo(() => {
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    // the cases on this page: the live ones, or the ones in the trash
    const live = (all ?? []).filter((c) => (trash ? !!c.deletedAt : !c.deletedAt) && !isSample(c));
    return { month: live.filter((c) => c.createdAt >= start.getTime()).length, exported: live.filter((c) => !!c.exportedAt).length };
  }, [all, trash]);
  const filtered = q || sp !== 'all' || status !== 'all' || onlyExported || onlyThisMonth;
  const trashCount = useMemo(() => (all ?? []).filter((c) => !!c.deletedAt).length, [all]);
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

  // PROTOTYPE (owner 2026-11-28): a phone gets ONE "Filters" button (a sheet) and keeps Select, Trash and the view in plain sight
  const phoneTools = oneRow && !wideHead;
  const filterCount = (sp !== 'all' ? 1 : 0) + (status !== 'all' ? 1 : 0) + (onlyThisMonth ? 1 : 0) + (onlyExported ? 1 : 0);
  const liveCount = (all ?? []).filter((c) => !c.deletedAt && !isSample(c)).length;
  const clearFilters = () => {
    setSp('all');
    setStatus('all');
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete('made');
        next.delete('exported');
        return next;
      },
      { replace: true },
    );
  };
  const inSheet = phoneTools;
  const emptyTrashBtn =
    list.length > 0 ? (
      <Button size="sm" variant="ghost" className="h-10 shrink-0 !text-danger pointer-coarse:h-11" icon={<Trash2 className="size-4" />} disabled={busy} onClick={() => void doEmptyTrash()} data-testid="empty-trash">
        {t('library.emptyTrash')}
      </Button>
    ) : null;
  const searchBox = (
    <div className={cx('relative flex-1', oneRow ? 'min-w-0' : 'min-w-[200px]')}>
      <Search className={cx('pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-3', oneRow ? 'size-[18px]' : 'size-4')} />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={oneRow ? pt('Search cases…', 'ابحث في الحالات…') : t('library.searchPh')} className={cx(inputCls, oneRow ? 'h-11 ps-10 text-[15px]' : 'h-10 ps-9')} aria-label={t('common.search')} />
    </div>
  );
  const selectBtn = (
    <Button
      size="sm"
      variant={selecting ? 'soft' : 'ghost'}
      icon={<CheckSquare className="size-4" />}
      className="h-10 shrink-0 pointer-coarse:h-11"
      aria-pressed={selecting}
      onClick={() => {
        setSelecting((x) => !x);
        setSel(new Set());
      }}
      data-cases-select
    >
      {selecting ? pt('Done', 'تم') : pt('Select', 'تحديد')}
    </Button>
  );
  const trashBtn = (
    <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} className="h-10 shrink-0 text-ink-2 pointer-coarse:h-11" onClick={switchTrash} data-cases-trash>
      {pt(`Trash (${trashCount})`, `المحذوفات (${trashCount})`)}
    </Button>
  );
  const chips = (
    <>
      <CountChip on={onlyThisMonth} count={counts.month} label={pt('This month', 'هذا الشهر')} onClick={() => toggleCount('made')} testId="chip-month" />
      <CountChip on={onlyExported} count={counts.exported} label={pt('Exported', 'مصدرة')} onClick={() => toggleCount('exported')} testId="chip-exported" />
    </>
  );
  const selCls = cx(inputCls, inSheet ? 'h-11 w-full pe-8' : 'h-10 !w-auto pe-8');
  const specialtySel = (
    <select value={sp} onChange={(e) => setSp(e.target.value)} className={selCls} aria-label={t('library.filterSpecialty')}>
      <option value="all">{inSheet ? t('common.all') : `${t('library.filterSpecialty')}: ${t('common.all')}`}</option>
      {specialtyOptions.map((s) => (
        <option key={s.id} value={s.id}>
          {ar ? s.nameAr : s.name}
        </option>
      ))}
    </select>
  );
  const statusSel = (
    <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={selCls} aria-label={t('library.filterStatus')}>
      <option value="all">{inSheet ? t('common.all') : `${t('library.filterStatus')}: ${t('common.all')}`}</option>
      {STATUSES.map((s) => (
        <option key={s} value={s}>
          {t(`status.${s}`)}
        </option>
      ))}
    </select>
  );
  const sortSel = (
    <select
      value={sort}
      onChange={(e) => {
        setSort(e.target.value as Sort);
        setPref('cc.sort', e.target.value);
      }}
      className={selCls}
      aria-label={t('library.sort')}
    >
      <option value="updated">{t('library.sortUpdated')}</option>
      <option value="created">{t('library.sortCreated')}</option>
      <option value="name">{t('library.sortName')}</option>
    </select>
  );
  const viewSeg = (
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
  );

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      {/* PROTOTYPE (owner 2026-11-28): the way back out of the trash is a back arrow at the start, above the title (not a bin button at the end) */}
      {oneRow && trash && (
        <button type="button" onClick={switchTrash} className="-ms-2 mb-1 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[14.5px] font-semibold text-accent-text transition-colors duration-150 hover:bg-accent-soft" data-testid="trash-back">
          <ArrowLeft className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
          {t('nav.cases')}
        </button>
      )}
      <PageHeader
        title={trash ? t('library.trash') : t('library.title')}
        subtitle={trash ? t('library.trashHint') : oneRow ? undefined : all ? t('library.subtitle', { count: list.length }) : glance.length > 0 ? t('library.subtitle', { count: glance.length }) : t('library.loadingCases')}
        actions={
          // PROTOTYPE (new design): on a phone the cases list has no head buttons (New case is in the bottom bar), so no empty row is left
          oneRow ? (
            wideHead && !trash ? (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={showNew}>
                {t('nav.newCase')}
              </Button>
            ) : undefined
          ) : (
          <>
            {trash && list.length > 0 && (
              <Button variant="ghost" className="text-danger" icon={<Trash2 className="size-4" />} disabled={busy} onClick={() => void doEmptyTrash()}>
                {t('library.emptyTrash')}
              </Button>
            )}
            {(!oneRow || trash) && (
              <Button variant={trash ? 'soft' : 'ghost'} icon={<Trash2 className="size-4" />} onClick={switchTrash}>
                {trash && oneRow ? pt('Back to cases', 'العودة إلى الحالات') : t('library.trash')}
              </Button>
            )}
            {!trash && (!oneRow || wideHead) && (
              // PROTOTYPE (new design): a phone has New case in its bottom bar, so the page head does not repeat it (and leaves no empty row)
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={showNew}>
                {t('nav.newCase')}
              </Button>
            )}
          </>
          )
        }
      />

      {/* Cases · My templates. Not in the trash, which is a corner of the case list rather than a page of its own. */}
      {!trash && <CasesTabs className={oneRow ? 'mt-3' : 'mt-5'} />}

      {!trash && shareHint && (
        <div role="status" data-testid="library-share-hint" className="mt-3 flex items-start gap-2.5 rounded-xl border border-accent/30 bg-accent-soft px-3 py-2">
          <Share2 className="mt-1 size-4 shrink-0 text-accent-text" aria-hidden />
          <p className="min-w-0 flex-1 py-1 text-[13.5px] font-medium leading-snug text-accent-text">{t('library.shareHint')}</p>
          <IconButton size="sm" label={t('library.shareHintClose')} onClick={closeShareHint}>
            <X className="size-4" />
          </IconButton>
        </div>
      )}

      {/* PROTOTYPE (new design, owner 2026-11-28): the answers live on the Patient feedback page; the menu counts them */}
      {!trash && !oneRow && <PatientAnswers />}

      {/* Toolbar */}
      {phoneTools ? (
        // PROTOTYPE (new design, owner 2026-11-28, phones): search + ONE "Filters" button (a count when some are on); then Select, Trash and the view, all in sight
        <div className={cx('sticky top-[env(safe-area-inset-top)] z-[var(--z-sticky)] -mx-4 flex flex-col gap-2 bg-bg/90 px-4 py-2.5 backdrop-blur sm:-mx-6 sm:px-6', trash ? 'mt-4' : 'mt-3')} data-phone-tools>
          <div className="flex items-center gap-2">
            {searchBox}
            <Button
              size="sm"
              variant={filterCount > 0 ? 'soft' : 'secondary'}
              icon={<SlidersHorizontal className="size-4" />}
              className="h-11 shrink-0"
              aria-haspopup="dialog"
              onClick={() => setFiltersOpen(true)}
              data-testid="filters-open"
            >
              {pt('Filters', 'الفلاتر')}
              {filterCount > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11.5px] font-bold leading-5 tabular-nums text-on-accent">{filterCount}</span>}
            </Button>
          </div>
          <div className="flex min-h-11 items-center gap-1">
            {trash ? emptyTrashBtn : selectBtn}
            {!trash && trashBtn}
            <span className="ms-auto">{viewSeg}</span>
          </div>
        </div>
      ) : (
        <div className={cx('sticky top-[env(safe-area-inset-top)] z-[var(--z-sticky)] md:top-0 -mx-4 flex flex-wrap items-center gap-2 bg-bg/90 px-4 py-2.5 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10', trash ? 'mt-6' : 'mt-3')}>
          {searchBox}
          {oneRow && (trash ? emptyTrashBtn : selectBtn)}
          {oneRow && !trash && trashBtn}
          <div className={oneRow ? '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden -mx-1 flex basis-full max-w-full flex-nowrap items-center gap-2 overflow-x-auto px-1 pb-0.5 [&>*]:shrink-0' : 'contents'} data-filter-row>
            {oneRow && chips}
            {specialtySel}
            {statusSel}
            {sortSel}
            {viewSeg}
          </div>
        </div>
      )}

      {/* PROTOTYPE: while filters are on, say so plainly, with one tap to clear them */}
      {oneRow && filterCount > 0 && (
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[13.5px] text-ink-2" role="status" data-testid="filtered-line">
          <span>{pt(`${list.length} of ${trash ? trashCount : liveCount} cases`, `${list.length} من ${trash ? trashCount : liveCount}`)}</span>
          <span aria-hidden className="text-ink-3">·</span>
          <button type="button" onClick={clearFilters} className="inline-flex min-h-11 items-center font-semibold text-accent-text underline-offset-2 hover:underline" data-testid="filters-clear">
            {pt('Clear filters', 'إلغاء الفلاتر')}
          </button>
        </p>
      )}

      <Dialog
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title={pt('Filters', 'الفلاتر')}
        size="sm"
        sheet
        footer={
          <div className="flex w-full items-center gap-2">
            <Button variant="ghost" disabled={filterCount === 0} onClick={clearFilters} data-testid="filters-clear-all">
              {pt('Clear all', 'إلغاء الكل')}
            </Button>
            <Button variant="primary" className="flex-1" onClick={() => setFiltersOpen(false)} data-testid="filters-done">
              {pt(`Show ${list.length} ${list.length === 1 ? 'case' : 'cases'}`, `عرض ${list.length}`)}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4" data-testid="filters-sheet">
          <div>
            <p className="m-0 mb-2 text-[13px] font-semibold text-ink-2">{pt('Show', 'عرض')}</p>
            <div className="flex flex-wrap gap-2">{chips}</div>
          </div>
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
            {t('library.filterSpecialty')}
            {specialtySel}
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
            {t('library.filterStatus')}
            {statusSel}
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
            {t('library.sort')}
            {sortSel}
          </label>
        </div>
      </Dialog>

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

      {/* PROTOTYPE: the list sits close under the phone's toolbar */}
      <div className={phoneTools ? 'mt-1' : 'mt-4'}>
        {!all ? (
          <CasesLoading glance={!trash && !filtered ? glance : []} view={view} />
        ) : list.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={<Search className="size-6" />}
              title={t('library.noMatch')}
              action={
                <Button onClick={() => { setQ(''); setSp('all'); setStatus('all'); if (onlyExported) dropCount('exported'); if (onlyThisMonth) dropCount('made'); }}>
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
              <CaseCard key={c.id} c={c} actions={actions} selected={sel.has(c.id)} onSelect={oneRow && !selecting && !trash ? undefined : (on) => toggleSel(c.id, on)} />
            ))}
          </div>
        ) : (
          <div className="divide-y divide-line rounded-[var(--radius)] border border-line bg-surface p-1.5">
            {list.map((c) => (
              <CaseRow key={c.id} c={c} actions={actions} selected={sel.has(c.id)} onSelect={oneRow && !selecting && !trash ? undefined : (on) => toggleSel(c.id, on)} />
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

/** PROTOTYPE (new design, owner 2026-11-28): a filter chip with its count ("This month 8"); pressed = only those cases are shown. */
function CountChip({ on, count, label, onClick, testId }: { on: boolean; count: number; label: string; onClick: () => void; testId: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      data-testid={testId}
      className={cx(
        'inline-flex h-10 items-center gap-1.5 rounded-full border px-3 text-[14px] font-semibold transition-colors duration-150 pointer-coarse:h-11',
        on ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
      )}
    >
      {label}
      <span className={cx('grid min-w-5 place-items-center rounded-full px-1.5 text-[12px] font-bold leading-5 tabular-nums', on ? 'bg-surface text-accent-text' : 'bg-surface-2 text-ink-2')}>{count}</span>
      {on && <X className="size-3.5 shrink-0" aria-hidden />}
    </button>
  );
}
