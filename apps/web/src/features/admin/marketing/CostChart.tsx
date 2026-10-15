import { useId } from 'react';
import { niceMax } from '../ui/TrendChart';
import { formatNumber } from '../format';
import { costsAt, crossovers, monthlyCost, monthlyWays, waysOf, type PriceBook, type Way } from './pricingMath';

/** Colour and dash of each way's line: never colour alone (the legend names every line and a table gives the numbers). */
const PLAN_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--ok-fill)', 'var(--reward)'];
export function lineStyle(book: PriceBook, way: Way): { color: string; dash: string | undefined } {
  if (way.kind === 'wallet') return { color: 'var(--chart-3)', dash: undefined };
  const i = Math.max(0, book.plans.findIndex((p) => p.code === way.planCode));
  return { color: PLAN_COLORS[i % PLAN_COLORS.length]!, dash: way.kind === 'year' ? '7 4' : undefined };
}

const W = 640;
const H = 270;
const M = { top: 18, right: 14, bottom: 34, left: 52 };
const MAX_CASES = 40;

/**
 * "What a month costs, by cases made": one line for the wallet and each plan, the yearly ways as dashed lines (a month's share of the year), the chosen number of
 * cases as a vertical line with a ring on the cheapest way, and the crossover points marked on the axis. Plain SVG; the cases run left to right in Arabic too (numbers
 * are read that way), and a table of the same numbers is there for screen readers.
 */
export function CostChart({
  book,
  cases,
  lang,
  wayName,
  title,
  description,
  money,
  axisCases,
  axisMoney,
  yourNumber,
}: {
  book: PriceBook;
  cases: number;
  lang: string;
  wayName: (w: Way) => string;
  title: string;
  description: string;
  money: (piasters: number) => string;
  axisCases: string;
  axisMoney: string;
  yourNumber: string;
}) {
  const uid = useId();
  const ways = waysOf(book);
  const monthly = monthlyWays(book);
  const cross = crossovers(book, MAX_CASES, monthly);
  const peak = Math.max(...ways.map((w) => monthlyCost(book, w, MAX_CASES)));
  const top = niceMax(peak / 100) * 100;
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;
  const x = (n: number) => M.left + (n / MAX_CASES) * plotW;
  const y = (v: number) => M.top + plotH * (1 - Math.min(v, top) / top);
  const cheapest = costsAt(book, cases, monthly)[0]!;
  const path = (w: Way) => Array.from({ length: MAX_CASES + 1 }, (_, n) => `${n === 0 ? 'M' : 'L'}${x(n).toFixed(1)},${y(monthlyCost(book, w, n)).toFixed(1)}`).join(' ');
  const fmt = (v: number) => formatNumber(v, lang);
  const rows = [...new Set([5, 10, 15, 20, 25, 30, 35, 40, cases, ...cross.map((c) => c.at)])].sort((a, b) => a - b);

  return (
    <figure className="m-0" data-marketing="cost-chart">
      <figcaption className="sr-only">{`${title}. ${description}`}</figcaption>
      <div className="overflow-x-auto" data-marketing="cost-chart-scroll">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${uid}-t`} className="block h-auto w-full min-w-[480px]" preserveAspectRatio="xMidYMid meet">
          <title id={`${uid}-t`}>{`${title}. ${description}`}</title>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}>
              <line x1={M.left} x2={W - M.right} y1={y(top * f)} y2={y(top * f)} stroke="var(--border)" strokeWidth={1} />
              <text x={M.left - 7} y={y(top * f) + 4} textAnchor="end" fontSize={11} fill="var(--text-3)">
                {fmt(Math.round((top * f) / 100))}
              </text>
            </g>
          ))}
          {[0, 10, 20, 30, 40].map((n) => (
            <text key={n} x={x(n)} y={H - 12} textAnchor="middle" fontSize={11} fill="var(--text-3)">
              {fmt(n)}
            </text>
          ))}
          <text x={M.left + plotW / 2} y={H - 1} textAnchor="middle" fontSize={10.5} fill="var(--text-3)">
            {axisCases}
          </text>
          <text x={4} y={11} fontSize={10.5} fill="var(--text-3)">
            {axisMoney}
          </text>
          {cross.map((c) => (
            <g key={c.at} data-crossover={c.at}>
              <line x1={x(c.at)} x2={x(c.at)} y1={M.top} y2={M.top + plotH} stroke="var(--text-3)" strokeWidth={1} strokeDasharray="2 3" />
              <circle cx={x(c.at)} cy={y(c.cost)} r={5} fill="var(--surface)" stroke="var(--text)" strokeWidth={2} />
              <text x={x(c.at)} y={M.top + plotH + 12} textAnchor="middle" fontSize={10.5} fontWeight={700} fill="var(--text)">
                {fmt(c.at)}
              </text>
            </g>
          ))}
          {ways.map((w) => {
            const s = lineStyle(book, w);
            return <path key={w.id} d={path(w)} fill="none" stroke={s.color} strokeWidth={w.kind === 'year' ? 2 : 2.5} strokeDasharray={s.dash} strokeLinejoin="round" data-line={w.id} />;
          })}
          <line x1={x(cases)} x2={x(cases)} y1={M.top} y2={M.top + plotH} stroke="var(--text)" strokeWidth={1.5} />
          {ways.map((w) => (
            <circle key={w.id} cx={x(cases)} cy={y(monthlyCost(book, w, cases))} r={w.id === cheapest.way.id ? 7 : 3.5} fill={lineStyle(book, w).color} stroke={w.id === cheapest.way.id ? 'var(--text)' : 'var(--surface)'} strokeWidth={w.id === cheapest.way.id ? 2.5 : 1.5} />
          ))}
          <text x={Math.min(Math.max(x(cases), M.left + 30), W - M.right - 30)} y={M.top - 5} textAnchor="middle" fontSize={11} fontWeight={700} fill="var(--text)">
            {`${yourNumber}: ${fmt(cases)}`}
          </text>
        </svg>
      </div>
      <ul className="m-0 mt-2 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-[13px] text-ink-2" data-marketing="cost-legend">
        {ways.map((w) => {
          const s = lineStyle(book, w);
          return (
            <li key={w.id} className="inline-flex items-center gap-2">
              <svg width="26" height="8" aria-hidden="true">
                <line x1="0" x2="26" y1="4" y2="4" stroke={s.color} strokeWidth={3} strokeDasharray={s.dash} />
              </svg>
              {wayName(w)}
            </li>
          );
        })}
      </ul>
      <div className="sr-only">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">{axisCases}</th>
              {ways.map((w) => (
                <th key={w.id} scope="col">
                  {wayName(w)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((n) => (
              <tr key={n}>
                <th scope="row">{fmt(n)}</th>
                {ways.map((w) => (
                  <td key={w.id}>{money(monthlyCost(book, w, n))}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
