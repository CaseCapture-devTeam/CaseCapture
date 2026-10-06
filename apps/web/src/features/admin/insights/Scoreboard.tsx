import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CreditCard, FileCheck2, FileOutput, Info, Repeat, Share2, UserPlus, Users, Wallet } from 'lucide-react';
import { scoreTiles, type ScoreStatus, type ScoreTile as ScoreTileData, type ScoreTileId } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { ChangeBadge } from '../ui/ChangeBadge';
import type { RangeSec } from './common';

const PILL: Record<ScoreStatus, string> = { good: 'bg-ok-soft text-ok', watch: 'bg-warn-soft text-warn', act: 'bg-danger-soft text-danger' };

/** The word is the signal; the colour only backs it up. */
function StatusPill({ status }: { status: ScoreStatus }) {
  const { t } = useTranslation();
  return <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-[11.5px] font-bold', PILL[status])}>{t(`console.insights.score.status.${status}`)}</span>;
}

/** What the page adds to a shared score tile: its icon. */
interface Tile extends ScoreTileData {
  icon: ReactNode;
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

const ICONS: Record<ScoreTileId, ReactNode> = {
  newDentists: <UserPlus />,
  activeDentists: <Users />,
  firstCase: <FileCheck2 />,
  paid: <CreditCard />,
  exports: <FileOutput />,
  money: <Wallet />,
  week4: <Repeat />,
  sharing: <Share2 />,
};

/**
 * The eight numbers an owner looks at first. Each one says what it is, how it changed, and (where there is a rule of thumb) whether it is good.
 * The numbers, rules and words come from the shared package (scoreTiles): the weekly e-mail prints the same eight tiles.
 */
export function Scoreboard({ data, lang }: RangeSec) {
  const { t } = useTranslation();
  const tiles: Tile[] = scoreTiles(data, lang).map((tile) => ({ ...tile, icon: ICONS[tile.id] }));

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
