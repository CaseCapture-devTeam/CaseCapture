import { Fragment, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, Circle, CircleCheck, ListChecks, Plus, Star, TriangleAlert, X } from 'lucide-react';
import { SectionFold } from '@/ui/fold';
import { Button, cx } from '@/ui/primitives';
import type { CoverageRow } from './coverage';
import { useOtherAsk } from './useOtherAsk';
import { sourceLine } from './sourceLine';
import { ProblemDot } from './ProblemDot';
import { NotTreated, UnplannedMenu } from './UnplannedMenu';
import { targetOf } from './otherPlanActions';
import { skipProblemNow } from './unplannedActions';
import type { ProblemOrder } from './stepLinks';

/**
 * "Other problems": every problem of the Diagnose tab that is not tied to a tooth, once, grouped under the problem-list column it sits in (key findings first, with their star), and
 * under them "From your records": the readings of the clinical tools outside their norm, grouped by tool, which the dentist may plan a treatment for. Each row says where it stands
 * ("Planned: RME · Initial" or "Not planned yet") and has "Choose a treatment" / "Change". With `interactive` the header has "Select": the rows become 44 px check boxes, and with two or more
 * ticked a bar at the foot of the screen opens the same pop-up for all of them at once. Without it (the team page) the list is for reading, in a CALM form: no amber alarm, a hollow circle for a problem with no treatment yet (the fold's summary counts them), one quiet row each with its source line, and one fold per group (the first open).
 * The words are printed in the language in use (`say`).
 */
export function OtherProblems({ rows, say, interactive, order }: { rows: readonly CoverageRow[]; say: (text: string) => string; interactive: boolean; order?: ProblemOrder }) {
  const { t } = useTranslation();
  const open = useOtherAsk((s) => s.open);
  const askIds = useOtherAsk((s) => s.ids);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<readonly string[]>([]);

  // the pop-up closed: select mode is over
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !askIds) {
      setSelecting(false);
      setPicked([]);
    }
    wasOpen.current = !!askIds;
  }, [askIds]);
  // Escape leaves select mode (while the pop-up is open it takes the key itself)
  useEffect(() => {
    if (!selecting || askIds) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelecting(false);
        setPicked([]);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selecting, askIds]);

  const points = rows.filter((r) => !r.reading);
  const readings = rows.filter((r) => r.reading);
  const done = rows.filter((r) => r.otherPlans).length;
  // a problem the dentist decided not to treat stops waiting: it is in no count
  const total = points.filter((r) => !r.skipped).length + readings.filter((r) => r.otherPlans).length;
  const offered = readings.filter((r) => !r.otherPlans && !r.reading?.gone && !r.skipped).length;
  const summary = [total > 0 ? t('cycle.other.summary', { done, total }) : '', offered > 0 ? t('cycle.other.readingsLine', { count: offered }) : ''].filter(Boolean).join(' · ');

  // A point with a column sits under it; one without is a key finding (its own group, first, so the star has a name) or a point he typed (last). Inside a group the key findings come first.
  const groupsOf = (list: readonly CoverageRow[], names: { key: string; other: string }) => {
    const out: Array<{ name: string; rows: CoverageRow[]; rank: number }> = [];
    for (const r of list) {
      const column = r.column?.trim();
      const [name, rank] = column ? [column, 1] : r.isKey ? [names.key, 0] : [names.other, 2];
      (out.find((g) => g.name === name) ?? out[out.push({ name, rows: [], rank }) - 1]!).rows.push(r);
    }
    return out
      .map((g, order) => ({ g, order }))
      .sort((a, b) => a.g.rank - b.g.rank || a.order - b.order)
      .map(({ g }) => ({ name: g.name, rows: [...g.rows.filter((r) => r.isKey), ...g.rows.filter((r) => !r.isKey)] }));
  };

  if (!interactive) {
    const without = rows.filter((r) => !r.otherPlans && !r.reading?.gone && !r.skipped).length;
    const names = { key: t('cycle.other.keyFindings'), other: t('cycle.other.noColumn') };
    const fromRecords = t('cycle.other.fromRecords');
    const groups = [...groupsOf(points, names).map((g) => ({ ...g, records: false })), ...groupsOf(readings, { key: fromRecords, other: fromRecords }).map((g) => ({ ...g, records: true }))];
    return (
      <SectionFold
        level={3}
        defaultOpen
        keepMounted="always"
        title={t('cycle.otherProblems')}
        count={rows.length}
        summary={without > 0 ? t('team.page.plan.otherWithout', { count: without }) : t('team.page.plan.otherAllPlanned')}
        data={{ root: { 'data-other-problems': '' }, button: { 'data-other-toggle': '' }, summary: { 'data-other-summary': '' } }}
      >
        <div className="flex flex-col gap-1">
          {groups.map((g, i) => (
            <Fragment key={`${g.records ? 'r' : 'p'}:${g.name}`}>
              {g.records && !groups[i - 1]?.records && (
                <h4 data-other-records className="px-1 pt-3 text-[13px] font-bold text-ink-2">
                  {fromRecords}
                </h4>
              )}
              <SectionFold
                variant="plain"
                level={4}
                keepMounted="always"
                defaultOpen={i === 0}
                title={g.name}
                titleClassName="text-[12px] font-bold uppercase tracking-wide text-ink-3 rtl:normal-case rtl:tracking-normal"
                count={g.rows.length}
                data={{ root: { 'data-other-group': g.name } }}
              >
                <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                  {g.rows.map((row) => (
                    <CalmRow key={row.id} row={row} say={say} {...(order ? { order } : {})} />
                  ))}
                </ul>
              </SectionFold>
            </Fragment>
          ))}
        </div>
      </SectionFold>
    );
  }

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const stop = () => {
    setSelecting(false);
    setPicked([]);
  };

  const list = (group: { name: string; rows: CoverageRow[] }) => (
    <div key={group.name} data-other-group={group.name} className="flex flex-col gap-1.5">
      <h5 className="text-[12.5px] font-semibold text-ink-3">{group.name}</h5>
      <ul className="flex flex-col gap-2">
        {group.rows.map((row) => (
          <OtherRow key={row.id} row={row} say={say} order={order} interactive={interactive} selecting={selecting} on={picked.includes(row.id)} onToggle={() => toggle(row.id)} onPlan={() => open([row.id])} />
        ))}
      </ul>
    </div>
  );

  return (
    <SectionFold variant="subtle" level={5} defaultOpen title={t('cycle.otherProblems')} count={rows.length} summary={summary || undefined} data={{ root: { 'data-other-problems': '' }, button: { 'data-other-toggle': '' }, summary: { 'data-other-summary': '' } }}>
      <div className="flex flex-col gap-4">
        {interactive && points.length + readings.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            {selecting ? (
              <>
                <Button variant="ghost" size="sm" icon={<X className="size-4" aria-hidden />} className="min-h-11" data-other-select-cancel onClick={stop}>
                  {t('cycle.other.selectCancel')}
                </Button>
                <p className="min-w-0 flex-1 text-[12.5px] text-ink-3">{t('cycle.other.selectHint')}</p>
              </>
            ) : (
              <Button variant="secondary" size="sm" icon={<ListChecks className="size-4" aria-hidden />} className="min-h-11" data-other-select onClick={() => setSelecting(true)}>
                {t('cycle.other.select')}
              </Button>
            )}
          </div>
        )}
        {groupsOf(points, { key: t('cycle.other.keyFindings'), other: t('cycle.other.noColumn') }).map(list)}
        {readings.length > 0 && (
          <div data-other-records className="flex flex-col gap-3">
            <h4 className="text-[13px] font-bold text-ink-2">{t('cycle.other.fromRecords')}</h4>
            {groupsOf(readings, { key: t('cycle.other.fromRecords'), other: t('cycle.other.fromRecords') }).map(list)}
          </div>
        )}
        {selecting && <div aria-hidden className="h-16" />}
      </div>
      {selecting && (
        <div data-other-bar className="safe-bottom fixed inset-x-0 bottom-0 z-[var(--z-popover)] flex flex-wrap items-center justify-center gap-3 border-t border-line bg-surface px-4 py-2 shadow-lg">
          <Button variant="primary" className="min-h-11 max-sm:flex-1" disabled={picked.length < 2} data-other-bar-go onClick={() => open(picked)}>
            {picked.length >= 2 ? t('cycle.other.barText', { count: picked.length }) : t('cycle.other.barNeedTwo')}
          </Button>
          <Button variant="ghost" className="min-h-11" onClick={stop}>
            {t('cycle.other.selectCancel')}
          </Button>
        </div>
      )}
    </SectionFold>
  );
}

/** One problem of the team page's read-only list: a hollow circle (a tick when it has a treatment), its name (with the star of a key point), where it comes from, and what is planned for it. */
function CalmRow({ row, say, order }: { row: CoverageRow; say: (text: string) => string; order?: ProblemOrder }) {
  const { t } = useTranslation();
  const plans = row.otherPlans;
  const said = say(row.text);
  const source = sourceLine(t, row);
  const list = plans?.map((p) => (p.stage ? `${p.value} · ${p.stage}` : p.value)).join('; ');
  return (
    <li data-problem-row={row.id} data-status="no-teeth" className="flex items-start gap-3 px-3 py-2.5">
      {plans ? <CircleCheck aria-hidden className="mt-0.5 size-[18px] shrink-0 text-ok" /> : row.skipped ? <Ban aria-hidden className="mt-0.5 size-[18px] shrink-0 text-ink-3" /> : <Circle aria-hidden className="mt-0.5 size-[18px] shrink-0 text-ink-3" />}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-start gap-1.5 text-[14px] font-semibold text-ink">
          {row.isKey && (
            <>
              <Star aria-hidden className="mt-0.5 size-4 shrink-0 fill-accent text-accent-text" />
              <span className="sr-only">{t('cycle.other.keyPoint')}</span>
            </>
          )}
          {order && <ProblemDot k={row.key} order={order} name={said} className="mt-1.5" />}
          <bdi className="min-w-0 break-words">{said}</bdi>
        </span>
        {source && (
          <span data-other-source className="min-w-0 break-words text-[12.5px] leading-snug text-ink-3">
            {source}
          </span>
        )}
        {plans ? (
          <span data-other-planned className="min-w-0 break-words text-[13px] font-medium text-ink-2">
            {t('cycle.other.planned', { list })}
            {row.reading?.gone && <span className="block text-ink-3">{t('cycle.other.goneNorm')}</span>}
          </span>
        ) : row.skipped ? (
          <NotTreated />
        ) : (
          <span data-other-open className="sr-only">
            {t('cycle.other.notPlanned')}
          </span>
        )}
      </span>
    </li>
  );
}

function OtherRow({ row, say, order, interactive, selecting, on, onToggle, onPlan }: { row: CoverageRow; say: (text: string) => string; order?: ProblemOrder; interactive: boolean; selecting: boolean; on: boolean; onToggle: () => void; onPlan: () => void }) {
  const { t } = useTranslation();
  const plans = row.otherPlans;
  const said = say(row.text);
  const source = sourceLine(t, row);
  const list = plans?.map((p) => (p.stage ? `${p.value} · ${p.stage}` : p.value)).join('; ');
  const offered = !!row.reading;
  const body = (
    <>
      <span className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
        <span className="flex min-w-0 items-start gap-1.5 text-[14px] font-semibold text-ink">
          {row.isKey && (
            <>
              <Star aria-hidden className="mt-0.5 size-4 shrink-0 fill-warn text-warn" />
              <span className="sr-only">{t('cycle.other.keyPoint')}</span>
            </>
          )}
          <ProblemDot k={row.key} order={order} name={said} className="mt-1.5" />
          <bdi className="min-w-0 break-words">{said}</bdi>
        </span>
        {source && (
          <span data-other-source className="min-w-0 break-words text-[12.5px] leading-snug text-ink-3">
            {source}
          </span>
        )}
        {plans ? (
          <span data-other-planned className="flex min-w-0 items-start gap-1.5 text-[13px] font-medium text-ink-2">
            <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
            <span className="min-w-0 break-words">
              {t('cycle.other.planned', { list })}
              {row.reading?.gone && <span className="block text-ink-3">{t('cycle.other.goneNorm')}</span>}
            </span>
          </span>
        ) : row.skipped ? (
          <NotTreated {...(interactive && !selecting ? { onUndo: () => void skipProblemNow(targetOf(row), false) } : {})} />
        ) : (
          <span data-other-open className={cx('flex items-center gap-1.5 text-[13px]', offered ? 'text-ink-3' : 'font-semibold text-warn')}>
            {!offered && <TriangleAlert aria-hidden className="size-4 shrink-0" />}
            {t('cycle.other.notPlanned')}
          </span>
        )}
      </span>
    </>
  );
  const shell = cx('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border p-3', plans || offered || row.skipped ? 'border-line bg-surface' : 'border-warn/40 bg-warn-soft');
  if (selecting) {
    return (
      <li data-problem-row={row.id} data-status="no-teeth" data-selected={on ? '' : undefined} className="list-none">
        <label className={cx(shell, 'min-h-11 cursor-pointer', on && 'ring-2 ring-accent/60')}>
          <input type="checkbox" checked={on} onChange={onToggle} aria-label={t('cycle.other.selectAria', { text: said })} data-other-pick className="size-[22px] shrink-0 accent-[var(--accent)]" />
          {body}
        </label>
      </li>
    );
  }
  return (
    <li data-problem-row={row.id} data-status="no-teeth" className={shell}>
      {body}
      {interactive && !row.skipped && (
        <div className="flex items-center gap-1 max-sm:w-full">
          <Button variant="secondary" size="sm" icon={plans ? undefined : <Plus className="size-4" aria-hidden />} className="min-h-11 max-sm:flex-1" data-plan-other={plans ? 'change' : 'choose'} onClick={onPlan}>
            {plans ? t('cycle.other.change') : t('cycle.other.choose')}
          </Button>
          {!plans && <UnplannedMenu row={row} said={said} />}
        </div>
      )}
    </li>
  );
}
