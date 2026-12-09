import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import { FoldToggle } from '@/ui/fold';

export interface DiffLine {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  before?: unknown;
  after?: unknown;
}

const isObject = (v: unknown): v is Record<string, unknown> | unknown[] => typeof v === 'object' && v !== null;

/** Turn nested JSON into flat `path → value` pairs (objects and arrays are walked, everything else is a leaf). */
export function flatten(value: unknown, prefix = '', out: Map<string, unknown> = new Map()): Map<string, unknown> {
  if (isObject(value) && Object.keys(value).length > 0) {
    for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  } else if (prefix !== '' || (value !== undefined && value !== null)) {
    out.set(prefix || '(value)', value);
  }
  return out;
}

/** Which fields were added, removed or changed between two JSON documents (the audit log's before → after). */
export function diffJson(before: unknown, after: unknown): DiffLine[] {
  const a = flatten(before);
  const b = flatten(after);
  const lines: DiffLine[] = [];
  for (const [path, v] of a) {
    if (!b.has(path)) lines.push({ path, kind: 'removed', before: v });
    else if (JSON.stringify(v) !== JSON.stringify(b.get(path))) lines.push({ path, kind: 'changed', before: v, after: b.get(path) });
  }
  for (const [path, v] of b) if (!a.has(path)) lines.push({ path, kind: 'added', after: v });
  return lines.sort((x, y) => x.path.localeCompare(y.path));
}

const show = (v: unknown): string => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 240 ? `${s.slice(0, 240)}…` : s;
};

/** Before → after, field by field. A "Show raw JSON" switch prints both documents in full. */
export function JsonDiff({ before, after, data }: { before: unknown; after: unknown; data?: unknown }) {
  const { t } = useTranslation();
  const [raw, setRaw] = useState(false);
  const rawId = useId();
  const lines = diffJson(before, after);
  const hasData = data !== null && data !== undefined && !(isObject(data) && Object.keys(data).length === 0);
  const nothing = lines.length === 0 && !hasData;

  return (
    <div className="flex flex-col gap-3 text-[13px]">
      {lines.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[480px] border-collapse">
            <caption className="sr-only">{t('console.audit.changes')}</caption>
            <thead className="bg-surface-2/70 text-[11.5px] uppercase tracking-[0.05em] text-ink-3">
              <tr>
                <th scope="col" className="px-3 py-2 text-start font-bold">{t('console.audit.field')}</th>
                <th scope="col" className="px-3 py-2 text-start font-bold">{t('console.audit.before')}</th>
                <th scope="col" className="px-3 py-2 text-start font-bold">{t('console.audit.after')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {lines.map((l) => (
                <tr key={l.path} className="align-top">
                  <th scope="row" dir="ltr" className="px-3 py-2 text-start font-mono text-[12px] font-semibold text-ink-2 rtl:text-right">
                    {l.path}
                  </th>
                  <td dir="ltr" className={cx('break-all px-3 py-2 font-mono text-[12px] rtl:text-right', l.kind !== 'added' && 'bg-danger-soft/60 text-danger')}>
                    {l.kind === 'added' ? <span className="text-ink-3">—</span> : <><span aria-hidden>− </span>{show(l.before)}</>}
                  </td>
                  <td dir="ltr" className={cx('break-all px-3 py-2 font-mono text-[12px] rtl:text-right', l.kind !== 'removed' && 'bg-ok-soft/60 text-ok')}>
                    {l.kind === 'removed' ? <span className="text-ink-3">—</span> : <><span aria-hidden>+ </span>{show(l.after)}</>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hasData && (
        <div>
          <div className="mb-1 text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-3">{t('console.audit.details')}</div>
          <pre dir="ltr" className="scroll-thin max-h-56 overflow-auto rounded-xl bg-surface-2 p-3 font-mono text-[12px] leading-relaxed text-ink-2">
            {JSON.stringify(data, null, 2)}
          </pre>
        </div>
      )}
      {nothing && <p className="text-ink-3">{t('console.audit.noChanges')}</p>}
      {(before !== null && before !== undefined) || (after !== null && after !== undefined) ? (
        <div>
          <FoldToggle open={raw} controls={rawId} onClick={() => setRaw((r) => !r)} word={raw ? t('console.audit.hideRaw') : t('console.audit.showRaw')} className="border-transparent bg-transparent px-0 text-accent-text hover:bg-transparent hover:underline" />
          {raw && (
            <div id={rawId} className="mt-2 grid gap-3 md:grid-cols-2">
              {[
                { label: t('console.audit.before'), v: before },
                { label: t('console.audit.after'), v: after },
              ].map((x) => (
                <div key={x.label}>
                  <div className="mb-1 text-[12px] font-semibold text-ink-3">{x.label}</div>
                  <pre dir="ltr" className="scroll-thin max-h-72 overflow-auto rounded-xl bg-surface-2 p-3 font-mono text-[12px] leading-relaxed text-ink-2">
                    {x.v === null || x.v === undefined ? '—' : JSON.stringify(x.v, null, 2)}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
