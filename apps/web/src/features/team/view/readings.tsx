import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Flag } from 'lucide-react';
import { STATUS_WORDS, pick, type CellTone } from '@/features/specialties/widgets/schema';
import type { WidgetCell, WidgetTable } from '@/features/specialties/widgets/tool';
import { cx } from '@/ui/primitives';
import { CountChip, JumpChip, MeasureRow, NormText, ReviewSwitch, RowList, SectionHead, StatusPill, jumpToNext } from '@/ui/formField';

type Lang = 'en' | 'ar';
type CellObject = Extract<WidgetCell, object>;

/** The words of a cell. */
export const cellText = (c: WidgetCell | undefined): string => (c === undefined ? '' : typeof c === 'string' ? c : c.text);
const asObject = (c: WidgetCell | undefined): CellObject | undefined => (c && typeof c !== 'string' ? c : undefined);

/** The numbers stay left-to-right inside Arabic text (Unicode isolate: LRI ... PDI). */
const isolate = (s: string) => String.fromCharCode(0x2066) + s + String.fromCharCode(0x2069);

/** A reading cell that is outside its norm: amber (`warn`) or red (`danger`). A cell that only says `flag` (any other table) counts as red. */
const toneOfCell = (c: CellObject | undefined): CellTone | undefined => c?.tone ?? (c?.flag ? 'danger' : undefined);
const outside = (tone: CellTone | undefined): boolean => tone === 'warn' || tone === 'danger';

/* ---------------------------------------------------------------- the rows of one table of readings */

type Item =
  | { kind: 'head'; key: string; text: string }
  | { kind: 'note'; key: string; label: string; text: string; flag: boolean }
  | { kind: 'row'; key: string; name: string; value: CellObject; valueText: string; norm: string; result: CellObject | undefined; tone: CellTone | undefined };

/** The rows of a table made by `readingTable` (name, value, norm when it has one, interpretation) as items; a group heading and a note keep their own kind. */
export function readingItems(table: WidgetTable): Item[] {
  const items: Item[] = [];
  table.rows.forEach((r, i) => {
    const key = String(i);
    if (r.some((c) => asObject(c)?.head)) {
      items.push({ kind: 'head', key, text: cellText(r[0]) });
      return;
    }
    const wide = r.length >= 4;
    const valueText = cellText(r[1]);
    const result = asObject(r[wide ? 3 : 2]) ?? (cellText(r[wide ? 3 : 2]) ? { text: cellText(r[wide ? 3 : 2]) } : undefined);
    if (!valueText.trim()) {
      // a prompt or an impression of the whole record: its words sit in the last cell
      if (result?.text) items.push({ kind: 'note', key, label: cellText(r[0]), text: result.text, flag: !!result.flag });
      return;
    }
    const value = asObject(r[1]) ?? { text: valueText };
    items.push({ kind: 'row', key, name: cellText(r[0]), value, valueText, norm: wide ? cellText(r[2]) : '', result, tone: toneOfCell(value) });
  });
  return items;
}

const rowsOf = (items: Item[]) => items.filter((it): it is Extract<Item, { kind: 'row' }> => it.kind === 'row');
/** How many readings of these tables are outside their norm (a table that is not a list of readings has none). */
export const countOutside = (tables: ReadonlyArray<{ table: WidgetTable }>): number => tables.reduce((n, tb) => n + (tb.table.readings ? outsideCount(readingItems(tb.table)) : 0), 0);
const outsideCount = (items: Item[]) => rowsOf(items).filter((it) => outside(it.tone)).length;

/** In the review only what is outside the norm stays: its rows, the flagged notes, and a group heading that still has a row under it. */
function reviewed(items: Item[]): Item[] {
  const keep = items.filter((it) => (it.kind === 'row' ? outside(it.tone) : it.kind === 'note' ? it.flag : true));
  return keep.filter((it, i) => it.kind !== 'head' || (keep[i + 1] !== undefined && keep[i + 1]!.kind !== 'head'));
}

function ReadingRow({ it, lang }: { it: Extract<Item, { kind: 'row' }>; lang: Lang }) {
  const { t } = useTranslation();
  const { value, tone } = it;
  const status = value.status;
  const shown = status === 'flag' && value.direction ? value.direction : status;
  // The sentence says what the reading means; when it is only the status word, the pill already says it.
  const word = shown ? pick(STATUS_WORDS[shown], lang) : '';
  const sentence = it.result?.text && it.result.text !== it.valueText && it.result.text !== word ? it.result.text : '';
  const abnormal = outside(tone);
  // a long reading (a growth stage, a sentence) is a statement, not a number: smaller and lighter, so it never prints as four bold lines
  const long = it.valueText.length > 14;
  return (
    <MeasureRow
      name={it.name}
      norm={it.norm ? <NormText>{t('widgets.norm', { value: isolate(it.norm) })}</NormText> : null}
      value={
        <span dir="auto" className={cx('block min-w-0 break-words leading-snug text-ink tabular-nums', long ? 'text-[14px] font-semibold' : 'text-[17px] font-bold')}>
          {it.valueText}
        </span>
      }
      // ONE signal for a reading outside its norm: the pill with its word. No tinted bar beside it, and a reading inside its norm says nothing (the tool's header counts what is outside).
      status={status && abnormal ? <StatusPill r={{ status, ...(value.direction ? { direction: value.direction } : {}), ...(tone === 'danger' ? { severity: 'marked' as const } : {}) }} lang={lang} /> : null}
      reading={sentence ? <span className="text-[13px] font-medium leading-snug text-ink-2">{sentence}</span> : null}
      data-readonly=""
      state={status ?? 'normal'}
      abnormal={abnormal}
      reserveStatus={false}
      reserveNorm={false}
      reserveReading={false}
    />
  );
}

function ReadingList({ items, lang }: { items: Item[]; lang: Lang }) {
  return (
    <RowList>
      {items.map((it) =>
        it.kind === 'row' ? (
          <ReadingRow key={it.key} it={it} lang={lang} />
        ) : it.kind === 'head' ? (
          <p key={it.key} data-group-head className="pt-1 text-[13px] font-bold text-ink">
            {it.text}
          </p>
        ) : (
          <div key={it.key} data-note data-tone={it.flag ? 'danger' : undefined} className="flex flex-col gap-0.5">
            {it.label && <p className="text-[13px] font-semibold leading-snug text-ink-2">{it.label}</p>}
            <p className={cx('break-words text-[13.5px] leading-snug', it.flag ? 'font-semibold text-danger' : 'text-ink')}>{it.text}</p>
          </div>
        ),
      )}
    </RowList>
  );
}

/* ---------------------------------------------------------------- any other table */

/** A table that is not a list of readings (the periodontal chart, aligner steps, a canal record): the words in dark ink, a flagged cell on a soft red ground. */
export function PlainTable({ table, caption }: { table: WidgetTable; caption: string }) {
  const tint = (c: WidgetCell): string => {
    const tone = toneOfCell(asObject(c));
    return tone === 'danger' ? 'rounded-md bg-danger-soft font-semibold text-danger' : tone === 'warn' ? 'rounded-md bg-warn-soft font-semibold text-warn' : '';
  };
  return (
    <div className="scroll-thin overflow-x-auto rounded-xl border border-line">
      <table className="w-full min-w-[20rem] border-collapse text-start text-[13.5px]" dir="auto">
        <caption className="sr-only">{caption}</caption>
        {table.head.some(Boolean) && (
          <thead>
            <tr>
              {table.head.map((h, i) => (
                <th key={i} scope="col" className="border-b border-line bg-surface-2/60 px-2.5 py-2 text-start text-[12.5px] font-semibold text-ink-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {table.rows.map((r, i) => (
            <tr key={i} className="border-b border-line/60 last:border-0">
              {r.map((c, j) => {
                const o = asObject(c);
                const flag = toneOfCell(o) === 'danger';
                return j === 0 || o?.head ? (
                  <th key={j} scope="row" className="px-2.5 py-2 text-start font-semibold text-ink">
                    {cellText(c)}
                  </th>
                ) : (
                  <td key={j} className="px-1.5 py-1.5 align-top text-ink">
                    <span className={cx('inline-block px-1 py-0.5', tint(c))}>
                      {cellText(c)}
                      {flag && <Flag className="ms-1 inline size-3" aria-label="!" />}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------- one tool */

/** From this many readings a tool offers "All | Outside the norm" (the form's own number). */
export const REVIEW_FROM = 8;

/**
 * The tables of one clinical tool. A table of readings is drawn like the form's rows, read-only: the name, the value in dark ink, the norm quietly, the sentence,
 * the status pill at the end edge and a tinted start edge for a reading outside its norm. The header says how many are outside the norm (a chip that jumps to
 * the next one) and, for a long tool, offers the review that shows only those. Any other table keeps its table.
 */
export function ToolReadings({ id, name, tables, lang, children }: { id: string; name: string; tables: { suffix: string; table: WidgetTable }[]; lang: Lang; children?: ReactNode }) {
  const { t } = useTranslation();
  const [review, setReview] = useState(false);
  const jumps = useRef<Record<string, number>>({});
  const parsed = tables.map((tb) => ({ ...tb, items: tb.table.readings ? readingItems(tb.table) : undefined }));
  const all = parsed.flatMap((p) => p.items ?? []);
  const total = rowsOf(all).length;
  const out = outsideCount(all);
  const titleId = `team-tool-${id}`;
  return (
    <section data-tool={id} aria-labelledby={titleId} className="cc-form flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <h3 id={titleId} className="min-w-0 text-[14px] font-bold text-ink">
          {name}
        </h3>
        {out > 0 && (
          <p className="flex flex-wrap items-center gap-1.5">
            {review ? (
              <CountChip tone="warn" data-outside-count>
                {t('widgets.outsideNorm', { count: out })}
              </CountChip>
            ) : (
              <JumpChip label={t('widgets.review.jump', { count: out })} onJump={(el) => jumpToNext(el, jumps.current, id)}>
                {t('widgets.outsideNorm', { count: out })}
              </JumpChip>
            )}
          </p>
        )}
      </div>
      {total >= REVIEW_FROM && <ReviewSwitch review={review} onChange={setReview} allLabel={t('widgets.review.all')} outsideLabel={t('widgets.review.outside')} count={out} aria={t('widgets.review.aria')} />}
      {children}
      {parsed.map((p, i) => {
        if (!p.items) return <PlainTable key={i} table={p.table} caption={`${name}${p.suffix ? ` ${p.suffix}` : ''}`} />;
        const shown = review ? reviewed(p.items) : p.items;
        if (shown.length === 0) return null;
        return (
          <div key={i} className="flex flex-col gap-2" data-readings>
            {p.suffix && <SectionHead id={`${titleId}-${i}`} title={p.suffix} />}
            <ReadingList items={shown} lang={lang} />
          </div>
        );
      })}
      {review && out === 0 && (
        <p data-review-none className="rounded-xl bg-surface-2 px-3.5 py-3 text-[13px] text-ink-2">
          {t('widgets.review.none')}
        </p>
      )}
    </section>
  );
}
