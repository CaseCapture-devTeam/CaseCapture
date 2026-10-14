/**
 * One measurement in the review list: the picture strip of the report row it was read from, the value (editable), the other values it
 * may be, how sure the reader is and why, and what filling it in would do. A measurement that was not found has a row too, with an
 * empty input to type into.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, Info, Loader2, ShieldCheck } from 'lucide-react';
import type { CephFlag, CephKey, CephReading } from '@/features/photos/cephParse';
import type { ReadDoc } from '@/features/reader/types';
import { ValueBox, unitPadding } from '@/ui/formField';
import { Button, Input, cx } from '@/ui/primitives';
import { formatNumber, localUnit, pick, type Lang } from '../schema';
import { fieldOf, chipValues, rowStatus } from './review';
import { stripId, type StripCache } from './strips';

/** Keeps a number reading left-to-right inside Arabic text (Unicode isolate: LRI ... PDI). */
export const isolate = (s: string) => String.fromCharCode(0x2066) + s + String.fromCharCode(0x2069);

export interface ReviewRowProps {
  fieldKey: CephKey;
  /** What the reader found for this measurement (absent: not found). */
  reading?: CephReading;
  /** The text in the value input. */
  text: string;
  ticked: boolean;
  /** The number the widget already holds for this measurement. */
  now: number | undefined;
  docs: readonly ReadDoc[];
  strips: StripCache;
  lang: Lang;
  /** ANB only: the value worked out from SNA and SNB when ANB itself was not printed. */
  derivedAnb?: number;
  /** Show the "this is the other measurement" button (a reading with `unit-unsure` whose other row is free). */
  canMove: boolean;
  onText: (text: string) => void;
  onToggle: (on: boolean) => void;
  onChip: (value: number) => void;
  onMove: () => void;
}

function useInView(ref: React.RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (seen || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setSeen(true);
        io.disconnect();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen]);
  return seen;
}

/** The row's text as read (PDF text, or what the strip could not show). Always left-to-right. */
function SourceText({ text }: { text: string }) {
  const { t } = useTranslation();
  return (
    <span dir="ltr" data-source className="block truncate text-start text-[11.5px] text-ink-3" title={text}>
      {t('cephReader.readFrom', { text })}
    </span>
  );
}

/** The part of the report the value was read from: a small picture, or the row's text when there is no picture to cut from. */
function Strip({ reading, docs, strips, label }: { reading: CephReading; docs: readonly ReadDoc[]; strips: StripCache; label: string }) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const visible = useInView(host);
  const box = reading.box;
  const docId = reading.docId ?? 0;
  const page = reading.page ?? 0;
  const raster = box ? docs[docId]?.pages[page]?.raster : undefined;
  const id = box ? stripId(docId, page, box) : '';
  const [done, setDone] = useState<{ id: string; url: string | null } | null>(null);

  useEffect(() => {
    if (!raster || !box || !visible) return;
    let live = true;
    void strips.get(id, raster, box).then((url) => {
      if (live) setDone({ id, url });
    });
    return () => {
      live = false;
    };
  }, [raster, box, visible, strips, id]);

  if (!raster || !box) return <SourceText text={reading.source} />;
  const ready = done && done.id === id ? done : null;
  if (ready && !ready.url) return <SourceText text={reading.source} />;
  return (
    <div ref={host} data-strip className="flex">
      {ready?.url ? (
        <img src={ready.url} alt={t('cephReader.stripAlt', { name: label })} decoding="async" className="block max-h-14 max-w-full rounded-md border border-line bg-surface-2 object-contain" />
      ) : (
        <span role="status" className="inline-flex h-14 min-w-32 max-w-full items-center justify-center gap-2 rounded-md border border-line bg-surface-2 px-3 text-[12px] text-ink-3">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          {t('cephReader.stripLoading')}
        </span>
      )}
    </div>
  );
}

export function ReviewRow({ fieldKey, reading: r, text, ticked, now, docs, strips, lang, derivedAnb, canMove, onText, onToggle, onChip, onMove }: ReviewRowProps) {
  const { t } = useTranslation();
  const f = fieldOf(fieldKey)!;
  const decimals = f.decimals ?? 1;
  const fmt = (n: number) => isolate(formatNumber(n, decimals, f.unit, lang));
  const abbr = f.abbr ?? f.key;
  const label = `${abbr} · ${pick(f.label, lang)}`;
  const { entry, value, unchanged, replace } = rowStatus(text, fieldKey, now);
  const invalid = entry.state === 'invalid';
  const errId = `ceph-err-${fieldKey}`;
  const inputId = `ceph-val-${fieldKey}`;

  const chips = chipValues(r, value);
  const alt = r?.altKey && r.flags.includes('unit-unsure') ? fieldOf(r.altKey) : undefined;

  const flags: CephFlag[] = r ? (r.labelMatch === 'fuzzy' && !r.flags.includes('fuzzy-label') ? [...r.flags, 'fuzzy-label'] : r.flags) : [];
  const Icon = r?.level === 'high' ? Check : r?.level === 'medium' ? Info : AlertTriangle;
  const tone = r?.level === 'high' ? 'bg-ok-soft text-ok' : r?.level === 'medium' ? 'bg-warn-soft text-warn' : 'bg-danger-soft text-danger';

  return (
    <li data-reading={fieldKey} data-found={r ? 'yes' : 'no'} className="rounded-xl border border-line bg-surface px-3 py-2">
      <div className="flex items-start justify-between gap-2">
        <label className={cx('flex min-h-11 min-w-0 flex-1 items-center gap-3', unchanged ? 'cursor-default' : value === undefined ? 'cursor-default' : 'cursor-pointer')}>
          {unchanged ? (
            <Check className="size-[18px] shrink-0 text-ok" aria-hidden />
          ) : (
            <input
              type="checkbox"
              checked={ticked && value !== undefined}
              disabled={value === undefined}
              onChange={(e) => onToggle(e.target.checked)}
              aria-label={label}
              className="size-[18px] shrink-0 rounded accent-[var(--accent)]"
            />
          )}
          <span className="min-w-0 break-words text-[13.5px] font-semibold text-ink">{label}</span>
        </label>
        {r ? (
          <span data-level={r.level} className={cx('mt-2.5 inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-bold', tone)}>
            <Icon className="size-3.5" aria-hidden />
            {t(`cephReader.level.${r.level}`)}
          </span>
        ) : (
          <span className="mt-2.5 shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[12px] font-semibold text-ink-3">{t('cephReader.notFoundRow')}</span>
        )}
      </div>

      <div className="flex flex-col gap-2 ps-[30px]">
        {r && <Strip reading={r} docs={docs} strips={strips} label={label} />}

        {/* the same value box as the form: the digits at the end, the unit a quiet suffix inside it */}
        <ValueBox unit={f.unit ? localUnit(f.unit, lang) : undefined} className="w-36 max-w-full">
          <Input
            id={inputId}
            inputMode="decimal"
            enterKeyHint="next"
            dir="ltr"
            autoComplete="off"
            value={text}
            onChange={(e) => onText(e.target.value)}
            aria-label={t('cephReader.valueOf', { name: label })}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errId : undefined}
            style={unitPadding(f.unit ? localUnit(f.unit, lang) : undefined)}
            className={cx('text-end font-bold tabular-nums', invalid && 'border-danger focus:border-danger focus:ring-danger/20')}
          />
        </ValueBox>
        {invalid && (
          <p id={errId} role="alert" className="text-[12.5px] font-semibold text-danger">
            {t('widgets.outOfRange', { min: f.min, max: f.max })}
          </p>
        )}

        {chips.length > 0 && (
          <div role="group" aria-label={t('cephReader.alternatives')} className="flex flex-wrap gap-2">
            {chips.map((v) => (
              <button
                key={v}
                type="button"
                data-chip={v}
                aria-label={t('cephReader.use', { value: fmt(v) })}
                onClick={() => onChip(v)}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-line bg-surface-2 px-3.5 text-[13.5px] font-bold tabular-nums text-ink outline-none hover:border-accent focus-visible:ring-[3px] focus-visible:ring-accent/50"
              >
                <span dir="ltr">{fmt(v)}</span>
              </button>
            ))}
          </div>
        )}

        {canMove && alt && r?.altKey && (
          <div>
            <Button className="h-auto min-h-11 max-w-full whitespace-normal py-2 text-start" onClick={onMove}>
              {t('cephReader.moveTo', { abbr: alt.abbr ?? r.altKey, unit: localUnit(alt.unit ?? '', lang) })}
            </Button>
          </div>
        )}

        <div className="flex flex-col gap-1 pb-1 text-[12.5px] text-ink-3">
          {value !== undefined ? (
            unchanged ? (
              <span data-state="same">{t('cephReader.same', { value: fmt(now!) })}</span>
            ) : replace ? (
              <span data-state="replace" className="font-semibold text-warn">
                {t('cephReader.replace', { old: fmt(now!), new: fmt(value) })}
              </span>
            ) : (
              <span data-state="empty">{t('cephReader.empty_now')}</span>
            )
          ) : now !== undefined ? (
            <span data-state="now">{t('cephReader.nowIs', { value: fmt(now) })}</span>
          ) : null}

          {!r && fieldKey === 'anb' && derivedAnb !== undefined && (
            <span data-derived="anb">{t('cephReader.derivedRow', { value: isolate(formatNumber(derivedAnb, 1, '°')) })}</span>
          )}

          {r &&
            flags.map((fl) => (
              <span key={fl} data-flag={fl} className="font-medium text-warn">
                {t(`cephReader.flag.${fl}`)}
              </span>
            ))}

          {r &&
            (r.verified !== 'none' ? (
              <span data-verified={r.verified} className="inline-flex items-center gap-1 text-ok">
                <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
                {t(`cephReader.verified.${r.verified}`)}
              </span>
            ) : (
              <span data-verified="none">{t('cephReader.single')}</span>
            ))}
        </div>
      </div>
    </li>
  );
}
