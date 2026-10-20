import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Undo2 } from 'lucide-react';
import { Avatar } from '@/features/support/parts';
import { dayLabelOf } from '@/features/support/logic';
import { useRelativeTime } from '@/lib/hooks';
import { Badge, Button, Card, cx } from '@/ui/primitives';
import { groupByDay, type ActivityRow } from '../activity';
import { Rich, plain } from './rich';

/** One thing that happened: who (initials), what (a sentence with the stage or step in bold), when, and "New" when it came after the viewer's last visit. A row about a stage is a button that goes there. */
export function ActivityItem({ row, onOpenStage, onUndo, inDay = false }: { row: ActivityRow; onOpenStage: (stageId: string) => void; onUndo?: (row: ActivityRow) => Promise<void> | void; inDay?: boolean }) {
  const { t, i18n } = useTranslation();
  const rel = useRelativeTime();
  // under a day heading (the whole feed) a date older than a week is not said again: the heading has it, the row only gives the time of day
  const when = inDay && Date.now() - row.at >= 7 * 86_400_000 ? new Date(row.at).toLocaleTimeString(i18n.language, { hour: 'numeric', minute: '2-digit' }) : rel(row.at);
  const [undoing, setUndoing] = useState(false);
  // A change made through the link for another app: the lead can take it back (one tap, no question: it is easy to see and the line stays, marked as undone).
  const undo =
    onUndo && row.link?.canUndo ? (
      <Button
        variant="ghost"
        className="shrink-0 self-center"
        icon={<Undo2 className="size-4" aria-hidden />}
        loading={undoing}
        onClick={() => {
          setUndoing(true);
          void Promise.resolve(onUndo(row)).finally(() => setUndoing(false));
        }}
        data-testid="activity-undo"
      >
        {t('team.link.activity.undo')}
      </Button>
    ) : null;
  const inner = (
    <>
      <span className="shrink-0">
        <Avatar kind="person" name={row.name} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[14px] leading-snug text-ink-2">
          <Rich text={row.text} />
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-3">
          <span>{when}</span>
          {row.isNew && <Badge tone="accent">{t('team.page.activity.isNew')}</Badge>}
        </span>
      </span>
    </>
  );
  const base = 'flex min-h-11 w-full items-start gap-3 rounded-lg px-2 py-2 text-start';
  return (
    <li data-activity={row.kind} data-new={row.isNew ? '' : undefined} data-link={row.link ? '' : undefined} data-undone={row.link?.undone ? '' : undefined} className={undo ? 'flex items-start gap-1' : undefined}>
      {row.stageId ? (
        <button
          type="button"
          onClick={() => onOpenStage(row.stageId!)}
          aria-label={`${plain(row.text)}. ${t('team.page.activity.open')}`}
          className={cx(base, 'transition-colors duration-150 hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none')}
        >
          {inner}
        </button>
      ) : (
        <div className={base}>{inner}</div>
      )}
      {undo}
    </li>
  );
}

function DayTitle({ dayKey }: { dayKey: string }) {
  const { t, i18n } = useTranslation();
  const label = dayLabelOf(dayKey);
  const text = label.kind === 'today' ? t('team.page.activity.today') : label.kind === 'yesterday' ? t('team.page.activity.yesterday') : label.date.toLocaleDateString(i18n.language, { day: 'numeric', month: 'long', year: 'numeric' });
  return <h3 className="mb-1 px-2 text-[12.5px] font-semibold text-ink-3">{text}</h3>;
}

/** The whole feed, newest first, grouped by day. */
export function ActivityPanel({ rows, onOpenStage, onUndo }: { rows: readonly ActivityRow[]; onOpenStage: (stageId: string) => void; onUndo?: (row: ActivityRow) => Promise<void> | void }) {
  const { t } = useTranslation();
  const days = groupByDay(rows);
  return (
    <Card as="section" aria-label={t('team.page.activity.title')} className="p-3 sm:p-4" data-testid="activity-panel">
      <h2 className="mb-3 px-2 text-[15px] font-bold text-ink">{t('team.page.activity.title')}</h2>
      {rows.length === 0 ? (
        <p className="px-2 pb-1 text-[13.5px] text-ink-3" data-testid="activity-empty">
          {t('team.page.activity.empty')}
        </p>
      ) : (
        <div className="flex flex-col gap-4" aria-label={t('team.page.activity.list')} role="group">
          {days.map((d) => (
            <section key={d.key} data-day={d.key}>
              <DayTitle dayKey={d.key} />
              <ul className="flex flex-col">
                {d.rows.map((r) => (
                  <ActivityItem key={`${r.id}`} row={r} onOpenStage={onOpenStage} onUndo={onUndo} inDay />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}
