import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Activity, Eye, Gift, Handshake, KeyRound, Receipt, ShieldCheck, Crown, type LucideIcon } from 'lucide-react';
import type { TimelineItemDto } from '@casecapture/shared';
import { Button, EmptyState, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi } from '../../api';
import { errorText } from '../../errors';
import { dayKey, formatDay, formatTime } from '../../format';
import { actionKey, auditActionLabel } from '../../labels';

const SOURCE_ICON: Record<string, LucideIcon> = { auth: KeyRound, usage: Activity, payment: Receipt, subscription: Crown, bonus: Gift, audit: ShieldCheck };

/** "Logged in", "Exported a case", "Approved a payment request", "Suspended the account (by Dr Ahmed)". */
export function timelineLabel(t: TFunction, item: TimelineItemDto): string {
  if (item.source === 'audit') {
    const action = item.kind.replace(/^audit:/, '');
    const who = typeof item.data.actorName === 'string' && item.data.actorName ? item.data.actorName : null;
    const label = auditActionLabel(t, action);
    return who ? t('console.timeline.byStaff', { label, name: who }) : label;
  }
  const base = t(`console.timeline.${actionKey(item.kind)}`, { defaultValue: item.kind });
  if (item.kind === 'bonus.granted' && typeof item.data.cases === 'number') return `${base} (+${item.data.cases})`;
  if (item.kind === 'feature_used' && typeof item.data.feature === 'string') return `${base}: ${item.data.feature}`;
  return base;
}

/** Group items by calendar day, keeping their order (newest first). */
export function groupByDay(items: readonly TimelineItemDto[]): { day: string; at: string; items: TimelineItemDto[] }[] {
  const groups: { day: string; at: string; items: TimelineItemDto[] }[] = [];
  for (const item of items) {
    const day = dayKey(item.at);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(item);
    else groups.push({ day, at: item.at, items: [item] });
  }
  return groups;
}

/** A dentist's history: sign-ins, usage per day, payments, plan changes, bonus cases and what staff did - newest first. */
export function Timeline({ userId, initial, initialCursor }: { userId: string; initial: TimelineItemDto[]; initialCursor: string | null }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [items, setItems] = useState(initial);
  const [cursor, setCursor] = useState(initialCursor);
  const [busy, setBusy] = useState(false);
  const groups = useMemo(() => groupByDay(items), [items]);

  const more = async () => {
    if (!cursor) return;
    setBusy(true);
    try {
      const page = await adminApi.users.timeline(userId, cursor);
      setItems((cur) => [...cur, ...page.items]);
      setCursor(page.nextCursor);
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  if (items.length === 0) return <EmptyState icon={<Handshake className="size-6" aria-hidden />} title={t('console.timeline.empty')} body={t('console.timeline.emptyBody')} />;

  return (
    <div className="flex flex-col gap-6">
      {groups.map((g) => (
        <section key={g.day} aria-label={formatDay(g.at, lang)}>
          <h3 className="sticky top-14 z-[1] -mx-1 mb-2 bg-surface px-1 py-1 text-[12px] font-bold uppercase tracking-[0.05em] text-ink-3">{formatDay(g.at, lang)}</h3>
          <ol className="relative flex flex-col gap-1 border-s border-line ps-5">
            {g.items.map((item, i) => {
              const Icon = SOURCE_ICON[item.source] ?? Eye;
              const negative = item.kind === 'login_failed' || item.kind === 'mfa_failed' || item.kind.endsWith('rejected') || item.kind.endsWith('cancelled');
              return (
                <li key={`${item.at}-${item.kind}-${i}`} className="relative flex items-start gap-3 py-1.5">
                  <span className={cx('absolute -start-[33px] top-2 grid size-6 place-items-center rounded-full ring-4 ring-surface', negative ? 'bg-danger-soft text-danger' : 'bg-accent-soft text-accent-text')}>
                    <Icon className="size-3.5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-medium text-ink">
                      {timelineLabel(t, item)}
                      {item.count > 1 && <span className="ms-1.5 rounded-full bg-surface-2 px-1.5 py-0.5 text-[12px] font-semibold text-ink-2 tnum">× {item.count}</span>}
                    </p>
                    {item.source === 'auth' && (typeof item.data.deviceLabel === 'string' || typeof item.data.ip === 'string') && (
                      <p dir="ltr" className="text-start text-[12.5px] text-ink-3 rtl:text-right">
                        {[item.data.deviceLabel, item.data.ip].filter((x) => typeof x === 'string' && x).join(' · ')}
                      </p>
                    )}
                  </div>
                  <time dateTime={item.at} className="shrink-0 pt-0.5 text-[12.5px] text-ink-3 tnum">
                    {item.source === 'usage' ? '' : formatTime(item.at, lang)}
                  </time>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      {cursor && (
        <div className="flex justify-center">
          <Button variant="secondary" loading={busy} onClick={() => void more()}>
            {t('console.table.loadMore')}
          </Button>
        </div>
      )}
    </div>
  );
}
