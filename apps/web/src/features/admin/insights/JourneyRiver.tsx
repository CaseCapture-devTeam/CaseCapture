import { useTranslation } from 'react-i18next';
import { formatNumber, formatPercent } from '../format';
import { biggestLeak, continueShare, lostAt, ratio, type JourneyStep } from '../insightsLogic';

const W = 800;
const H = 300;
const BAND_TOP = 104;
const MAX_BAND = 90;
const MIN_BAND = 6;
const EDGE = 80;

/** x of each step centre. Steps run left to right, or right to left in Arabic (the drawing is mirrored, the text never is). */
export function riverXs(count: number, rtl: boolean): number[] {
  return Array.from({ length: count }, (_, i) => {
    const x = count > 1 ? EDGE + (i * (W - 2 * EDGE)) / (count - 1) : W / 2;
    return rtl ? W - x : x;
  });
}

/**
 * A band that narrows from step to step (its thickness is the number of dentists); the dentists lost between two steps drain out below it.
 * Names and numbers sit above the band, numbered circles on it. It is wide on purpose: on a phone the page scrolls it sideways.
 */
export function JourneyRiver({ steps, lang, rtl }: { steps: JourneyStep[]; lang: string; rtl: boolean }) {
  const { t } = useTranslation();
  const top = steps[0]?.count ?? 0;
  const xs = riverXs(steps.length, rtl);
  const heights = steps.map((s) => (top > 0 ? Math.max(MIN_BAND, (s.count / top) * MAX_BAND) : MIN_BAND));
  const bottom = (i: number) => BAND_TOP + heights[i]!;
  const leak = biggestLeak(steps);
  const last = xs.length - 1;

  // top edge straight across, bottom edge walks back along smooth curves
  const bottomEdge = xs
    .map((_, j) => last - j)
    .map((i) => (i === last ? `L ${xs[i]} ${bottom(i)}` : `C ${(xs[i]! + xs[i + 1]!) / 2} ${bottom(i + 1)}, ${(xs[i]! + xs[i + 1]!) / 2} ${bottom(i)}, ${xs[i]} ${bottom(i)}`))
    .join(' ');
  const band = `M ${xs[0]} ${BAND_TOP} L ${xs[last]} ${BAND_TOP} ${bottomEdge} Z`;

  return (
    <div data-journey="river" aria-hidden="true" className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full min-w-[640px]" focusable="false">
        {steps.map((step, i) => {
          if (i === 0 || lostAt(steps, i) === 0) return null; // nobody lost: no drain under the band
          const xm = (xs[i - 1]! + xs[i]!) / 2;
          const lost = lostAt(steps, i);
          const w = top > 0 ? Math.max(10, (lost / top) * MAX_BAND) : 10;
          const y0 = BAND_TOP + (heights[i - 1]! + heights[i]!) / 2 - 2;
          const red = i === leak;
          return (
            <g key={`drop-${step.id}`} data-drop={red ? 'leak' : undefined}>
              <path d={`M ${xm - w / 2} ${y0} L ${xm + w / 2} ${y0} L ${xm + w / 2 + 6} ${H - 68} L ${xm - w / 2 - 6} ${H - 68} Z`} fill={red ? 'var(--danger-soft)' : 'var(--surface-3)'} />
              <text x={xm} y={H - 46} textAnchor="middle" fontSize="16" fontWeight="800" fill={red ? 'var(--danger)' : 'var(--text-2)'}>
                {t('console.insights.journey.lost', { n: formatNumber(lost, lang) })}
              </text>
              <text x={xm} y={H - 27} textAnchor="middle" fontSize="12.5" fontWeight={red ? 700 : 400} fill={red ? 'var(--danger)' : 'var(--text-3)'}>
                {red ? t('console.insights.journey.leak') : t('console.insights.journey.continue', { percent: pctText(continueShare(steps, i), lang) })}
              </text>
              {red && (
                <text x={xm} y={H - 9} textAnchor="middle" fontSize="12.5" fill="var(--danger)">
                  {t('console.insights.journey.continue', { percent: pctText(continueShare(steps, i), lang) })}
                </text>
              )}
            </g>
          );
        })}
        <path d={band} fill="var(--chart-1)" opacity="0.92" />
        {steps.map((step, i) => (
          <g key={step.id}>
            <text x={xs[i]} y={20} textAnchor="middle" fontSize="14" fontWeight="700" fill="var(--text-2)">
              {t(`console.insights.funnel.${step.id}`)}
            </text>
            <text x={xs[i]} y={54} textAnchor="middle" fontSize="28" fontWeight="800" fill="var(--text)">
              {formatNumber(step.count, lang)}
            </text>
            <text x={xs[i]} y={74} textAnchor="middle" fontSize="12" fill="var(--text-3)">
              {i === 0 ? t('console.insights.journey.firstSub') : t('console.insights.journey.ofAll', { percent: pctText(ratio(step.count, top), lang) })}
            </text>
            <circle cx={xs[i]} cy={BAND_TOP + heights[i]! / 2} r="15" fill="var(--surface)" stroke="var(--chart-1)" strokeWidth="3" />
            <text x={xs[i]} y={BAND_TOP + heights[i]! / 2 + 5} textAnchor="middle" fontSize="14" fontWeight="800" fill="var(--text)">
              {formatNumber(i + 1, lang)}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

const pctText = (share: number | null, lang: string) => (share === null ? '—' : formatPercent(share * 100, lang));
