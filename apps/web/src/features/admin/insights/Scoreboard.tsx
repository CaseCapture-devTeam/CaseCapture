import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CreditCard, FileCheck2, FileOutput, Info, Repeat, Share2, UserPlus, Users, Wallet } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { formatEgp, formatNumber, formatPercent } from '../format';
import { journeySteps, moneyStatus, monthMoney, ratio, scoreStatus, week4, type ScoreStatus } from '../insightsLogic';
import { ChangeBadge } from '../ui/ChangeBadge';
import type { RangeSec } from './common';

const PILL: Record<ScoreStatus, string> = { good: 'bg-ok-soft text-ok', watch: 'bg-warn-soft text-warn', act: 'bg-danger-soft text-danger' };

/** The word is the signal; the colour only backs it up. */
function StatusPill({ status }: { status: ScoreStatus }) {
  const { t } = useTranslation();
  return <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-[11.5px] font-bold', PILL[status])}>{t(`console.insights.score.status.${status}`)}</span>;
}

interface Tile {
  id: string;
  icon: ReactNode;
  label: string;
  value: string;
  sub?: string;
  /** The change against the previous period; no badge when this is missing. */
  change?: { current: number; previous: number };
  status: ScoreStatus | null;
  meaning: string;
}

function ScoreTile({ tile, lang }: { tile: Tile; lang: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const meaningId = `${useId()}-meaning`;
  return (
    <li data-tile={tile.id} className="flex min-h-[150px] flex-col rounded-[var(--radius)] border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text [&>svg]:size-[18px]" aria-hidden>
          {tile.icon}
        </span>
        <div className="flex items-center gap-1">
          {tile.status && <StatusPill status={tile.status} />}
          {/* 44 px to tap, pulled into the corner so the tile stays compact */}
          <button
            type="button"
            aria-label={t('console.insights.score.info', { label: tile.label })}
            aria-expanded={open}
            aria-controls={meaningId}
            onClick={() => setOpen((v) => !v)}
            className="-me-2 -mt-2 grid size-11 place-items-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
          >
            <Info className="size-4" aria-hidden />
          </button>
        </div>
      </div>
      <div className="mt-1 text-[13px] font-semibold text-ink-3">{tile.label}</div>
      <div className="mt-1 text-[28px] font-bold leading-none tracking-[-0.02em] text-ink tnum">{tile.value}</div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-3">
        {tile.change && <ChangeBadge current={tile.change.current} previous={tile.change.previous} lang={lang} />}
        {tile.sub && <span>{tile.sub}</span>}
      </div>
      <p id={meaningId} hidden={!open} className="mt-2 rounded-lg bg-surface-2 px-2.5 py-2 text-[12.5px] leading-relaxed text-ink-2">
        {tile.meaning}
      </p>
    </li>
  );
}

/** The eight numbers an owner looks at first. Each one says what it is, how it changed, and (where there is a rule of thumb) whether it is good. */
export function Scoreboard({ data, lang, rangeText }: RangeSec) {
  const { t } = useTranslation();
  const n = (v: number) => formatNumber(v, lang);
  const pct = (share: number | null) => (share === null ? '—' : formatPercent(share * 100, lang));
  const range = rangeText(data.range);

  const [registered, madeCase, , paid] = journeySteps(data);
  const reg = registered!.count;
  const money = monthMoney(data.revenue);
  const w4 = week4(data.retention.cohorts);
  const viaShare = ratio(data.signupSources.share, reg);
  const ofNew = (part: number) => t('console.insights.score.ofNew', { count: reg, n: n(part), total: n(reg) });
  const m = (key: string, options?: Record<string, unknown>) => t(`console.insights.score.tile.${key}`, options);

  const tiles: Tile[] = [
    { id: 'newDentists', icon: <UserPlus />, label: m('newDentists.label'), value: n(reg), sub: m('newDentists.sub', { range }), change: { current: reg, previous: registered!.prevCount }, status: null, meaning: m('newDentists.meaning') },
    { id: 'activeDentists', icon: <Users />, label: m('activeDentists.label'), value: n(data.activity.activeDentists), sub: m('activeDentists.sub', { range }), change: { current: data.activity.activeDentists, previous: data.activity.prevActiveDentists }, status: null, meaning: m('activeDentists.meaning') },
    {
      id: 'firstCase',
      icon: <FileCheck2 />,
      label: m('firstCase.label'),
      value: pct(ratio(madeCase!.count, reg)),
      sub: ofNew(madeCase!.count),
      change: { current: madeCase!.count, previous: madeCase!.prevCount },
      status: scoreStatus('firstCase', ratio(madeCase!.count, reg), reg),
      meaning: m('firstCase.meaning'),
    },
    {
      id: 'paid',
      icon: <CreditCard />,
      label: m('paid.label'),
      value: pct(ratio(paid!.count, reg)),
      sub: ofNew(paid!.count),
      change: { current: paid!.count, previous: paid!.prevCount },
      status: scoreStatus('paid', ratio(paid!.count, reg), reg),
      meaning: m('paid.meaning'),
    },
    { id: 'exports', icon: <FileOutput />, label: m('exports.label'), value: n(data.exports.count), sub: m('exports.sub', { range }), change: { current: data.exports.count, previous: data.exports.prevCount }, status: null, meaning: m('exports.meaning') },
    {
      id: 'money',
      icon: <Wallet />,
      label: m('money.label'),
      value: formatEgp(money.thisMonth, lang),
      sub: m('money.sub'),
      change: { current: money.thisMonth, previous: money.lastMonth },
      status: moneyStatus(money.thisMonth, money.lastMonth),
      meaning: m('money.meaning'),
    },
    {
      id: 'week4',
      icon: <Repeat />,
      label: m('week4.label'),
      value: pct(w4.share),
      sub: w4.share === null ? m('week4.subNone') : m('week4.sub', { active: n(w4.active), size: n(w4.size) }),
      status: scoreStatus('week4', w4.share, w4.size),
      meaning: m('week4.meaning'),
    },
    {
      id: 'sharing',
      icon: <Share2 />,
      label: m('sharing.label'),
      value: n(data.shareFunnel.signedUp),
      sub: viaShare === null ? undefined : m('sharing.sub', { percent: pct(viaShare) }),
      change: { current: data.shareFunnel.signedUp, previous: data.shareFunnel.prev.signedUp },
      status: scoreStatus('sharing', viaShare, reg),
      meaning: m('sharing.meaning'),
    },
  ];

  return (
    <section aria-label={t('console.insights.score.title')}>
      <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 min-[520px]:grid-cols-2 lg:grid-cols-4">
        {tiles.map((tile) => (
          <ScoreTile key={tile.id} tile={tile} lang={lang} />
        ))}
      </ul>
    </section>
  );
}
