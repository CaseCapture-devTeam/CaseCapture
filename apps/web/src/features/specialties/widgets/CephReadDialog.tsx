/**
 * "Read values from a tracing": pick a picture of a ceph analysis report, read the printed values on the device, review them,
 * and fill the ticked ones into the Cephalometric widget.
 *
 * The picture is read on this device only and is NOT saved to the case. Nothing is applied until the dentist presses Apply; empty
 * fields with a clear reading are pre-ticked, a field that already has a different value is shown as "replace A with B" and is
 * not pre-ticked, and an unsure reading (flagged, low confidence) is not pre-ticked either.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Camera, Check, FileImage, Info, Loader2 } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { fullPhotosMessage } from '@/features/drive/photosMessage';
import { CephReadCancelled, readCephFromImage, type CephReadOptions } from '@/features/photos/cephRead';
import { CEPH_KEYS, type CephKey, type CephParse, type CephReading } from '@/features/photos/cephParse';
import { Button, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { loadFullPhotoBlob } from './cephPhotos';
import { CEPH_SECTIONS } from './tools/ceph.tool';
import { formatNumber, pick, type Lang } from './schema';

const toLang = (l: string): Lang => (l.startsWith('ar') ? 'ar' : 'en');
/** Keeps a number reading left-to-right inside Arabic text (Unicode isolate: LRI ... PDI). */
const isolate = (s: string) => String.fromCharCode(0x2066) + s + String.fromCharCode(0x2069);

const FIELDS = new Map(
  CEPH_SECTIONS.flatMap((s) => s.fields.flatMap((f) => (f.kind === 'number' || f.kind === 'computed' ? [[f.key as CephKey, f] as const] : []))),
);

const same = (a: number, b: number) => Math.abs(a - b) < 0.05;

type Phase =
  | { name: 'pick' }
  | { name: 'reading'; text: string }
  | { name: 'review'; parse: CephParse }
  | { name: 'error'; message: string };

export type CephRead = (image: Blob, options?: CephReadOptions) => Promise<CephParse>;

export interface CephReadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Numbers the dentist has already typed into the widget, by measurement key. */
  current: Partial<Record<CephKey, number>>;
  /** The measurements of the analyses in use: "found 5 of N" counts these (plus anything else the report held). Default: all of them. */
  keys?: readonly CephKey[];
  /** Called with the ticked values; the caller writes them through the widget's normal update path. */
  onApply: (values: Partial<Record<CephKey, number>>) => void;
  specialty: string;
}

function ReadingRow({ r, now, on, onToggle, lang }: { r: CephReading; now: number | undefined; on: boolean; onToggle: (v: boolean) => void; lang: Lang }) {
  const { t } = useTranslation();
  const f = FIELDS.get(r.key)!;
  const decimals = f.decimals ?? 1;
  const shown = isolate(formatNumber(r.value, decimals, f.unit, lang));
  const unchanged = now !== undefined && same(now, r.value);
  const replace = now !== undefined && !unchanged;
  const Icon = r.level === 'high' ? Check : r.level === 'medium' ? Info : AlertTriangle;
  const tone = r.level === 'high' ? 'bg-ok-soft text-ok' : r.level === 'medium' ? 'bg-warn-soft text-warn' : 'bg-danger-soft text-danger';
  const label = `${f.abbr ?? f.key} · ${pick(f.label, lang)}`;
  return (
    <li data-reading={r.key} className="rounded-xl border border-line bg-surface px-3 py-2">
      <label className={cx('flex min-h-11 items-start gap-3 py-1', unchanged ? 'cursor-default' : 'cursor-pointer')}>
        {unchanged ? (
          <Check className="mt-1 size-[18px] shrink-0 text-ok" aria-hidden />
        ) : (
          <input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} aria-label={label} className="mt-1 size-[18px] shrink-0 rounded accent-[var(--accent)]" />
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <span className="text-[13.5px] font-semibold text-ink">{label}</span>
            <span dir="ltr" className="text-[15px] font-bold tabular-nums text-ink">
              {shown}
            </span>
          </span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-3">
            <span data-level={r.level} className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-bold', tone)}>
              <Icon className="size-3.5" aria-hidden />
              {t(`cephRead.level.${r.level}`)}
            </span>
            {unchanged ? (
              <span>{t('cephRead.same', { value: isolate(formatNumber(now!, decimals, f.unit, lang)) })}</span>
            ) : replace ? (
              <span className="font-semibold text-warn">{t('cephRead.replace', { old: isolate(formatNumber(now!, decimals, f.unit, lang)), new: shown })}</span>
            ) : (
              <span>{t('cephRead.empty')}</span>
            )}
          </span>
          {r.flags.map((fl) => (
            <span key={fl} className="text-[12.5px] font-medium text-warn">
              {t(`cephRead.flag.${fl}`)}
            </span>
          ))}
          <span dir="ltr" className="truncate text-start text-[11.5px] text-ink-3" title={r.source}>
            {t('cephRead.source', { text: r.source })}
          </span>
        </span>
      </label>
    </li>
  );
}

export function CephReadDialog({ open, onOpenChange, current, keys = CEPH_KEYS, onApply, specialty, read = readCephFromImage }: CephReadDialogProps & { read?: CephRead }) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  const c = useEditor((s) => s.c);
  const photos = useEditor((s) => s.photos);
  const [phase, setPhase] = useState<Phase>({ name: 'pick' });
  const [ticked, setTicked] = useState<ReadonlySet<CephKey>>(new Set());
  const abort = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  // Start fresh each time the dialog opens; stop any reading when it closes.
  useEffect(() => {
    if (open) {
      setPhase({ name: 'pick' });
      setTicked(new Set());
    } else {
      abort.current?.abort();
    }
  }, [open]);
  useEffect(() => () => abort.current?.abort(), []);

  const candidates = useMemo(() => {
    const kindById = new Map(photoCategoriesFor(getSpecialty(specialty)).map((cat) => [cat.id, cat.kind]));
    const rank = (p: PhotoRecord) => {
      const k = kindById.get(p.category);
      return k === 'ceph' ? 0 : k === 'rad' ? 1 : k === 'opg' ? 3 : 2;
    };
    return [...photos].sort((a, b) => rank(a) - rank(b) || a.order - b.order).map((p) => ({ p, ceph: kindById.get(p.category) === 'ceph' }));
  }, [photos, specialty]);

  // Thumbnails are object URLs: make them once per list and free them afterwards.
  const urls = useMemo(() => {
    const create = open && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
    return new Map(candidates.map(({ p }) => [p.id, create ? URL.createObjectURL(p.thumb) : ''] as const));
  }, [candidates, open]);
  useEffect(
    () => () => {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') urls.forEach((u) => u && URL.revokeObjectURL(u));
    },
    [urls],
  );

  const run = async (getBlob: () => Promise<Blob>) => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setPhase({ name: 'reading', text: t('cephRead.loading') });
    try {
      const blob = await getBlob();
      if (ctl.signal.aborted) return;
      const parse = await read(blob, {
        signal: ctl.signal,
        onProgress: (p) => {
          if (ctl.signal.aborted) return;
          setPhase({ name: 'reading', text: p === 'loading' ? t('cephRead.loading') : t('cephRead.reading', { n: p.pass, total: p.total }) });
        },
      });
      if (ctl.signal.aborted) return;
      // Pre-tick empty fields with a clear reading. A different existing value, or an unsure reading, stays unticked.
      setTicked(new Set(parse.readings.filter((r) => current[r.key] === undefined && r.level !== 'low').map((r) => r.key)));
      setPhase({ name: 'review', parse });
    } catch (e) {
      if (e instanceof CephReadCancelled || ctl.signal.aborted) return;
      console.error(e);
      const offline = e instanceof Error && /fetch|network|load|import|offline/i.test(e.message);
      const message = e && typeof e === 'object' && 'reason' in e ? fullPhotosMessage(e, t) : t(offline ? 'cephRead.failedOffline' : 'cephRead.failed');
      setPhase({ name: 'error', message });
    }
  };

  const cancelReading = () => {
    abort.current?.abort();
    setPhase({ name: 'pick' });
  };

  const onFile = (file: File | undefined) => {
    if (file) void run(async () => file);
  };

  const apply = () => {
    if (phase.name !== 'review') return;
    const values: Partial<Record<CephKey, number>> = {};
    for (const r of phase.parse.readings) if (ticked.has(r.key)) values[r.key] = r.value;
    onApply(values);
    onOpenChange(false);
  };

  const review = phase.name === 'review' ? phase.parse : null;
  const wanted = review ? [...new Set([...keys, ...review.readings.map((r) => r.key)])] : [];
  const missing = review ? wanted.filter((k) => !review.readings.some((r) => r.key === k) && !(k === 'anb' && review.derivedAnb !== undefined)) : [];
  const count = review ? [...ticked].filter((k) => review.readings.some((r) => r.key === k)).length : 0;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('cephRead.title')}
      description={t('cephRead.description')}
      size="lg"
      footer={
        phase.name === 'review' ? (
          <>
            <Button className="min-h-11" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button className="min-h-11" onClick={() => setPhase({ name: 'pick' })}>
              {t('cephRead.readAnother')}
            </Button>
            <Button className="min-h-11" variant="primary" disabled={count === 0} onClick={apply}>
              {t('cephRead.apply', { count })}
            </Button>
          </>
        ) : phase.name === 'reading' ? (
          <Button className="min-h-11" onClick={cancelReading}>
            {t('common.cancel')}
          </Button>
        ) : (
          <Button className="min-h-11" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
        )
      }
    >
      <input ref={fileRef} type="file" accept="image/*" hidden data-testid="ceph-file" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden data-testid="ceph-camera" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />

      {phase.name === 'pick' && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" variant="primary" icon={<FileImage className="size-4" />} onClick={() => fileRef.current?.click()}>
              {t('cephRead.chooseFile')}
            </Button>
            <Button className="min-h-11" icon={<Camera className="size-4" />} onClick={() => cameraRef.current?.click()}>
              {t('cephRead.takePhoto')}
            </Button>
          </div>
          <section aria-labelledby="ceph-case-photos" className="flex flex-col gap-2">
            <h4 id="ceph-case-photos" className="text-[13.5px] font-bold text-ink">
              {t('cephRead.fromCase')}
            </h4>
            {candidates.length === 0 ? (
              <p className="text-[13px] text-ink-3">{t('cephRead.noCasePhotos')}</p>
            ) : (
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
                {candidates.map(({ p, ceph }) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      aria-label={t('cephRead.pickPhoto', { name: p.name })}
                      onClick={() => c && void run(() => loadFullPhotoBlob(c.id, p))}
                      className="relative block min-h-11 w-full overflow-hidden rounded-lg border border-line bg-surface-2 outline-none hover:border-accent focus-visible:ring-[3px] focus-visible:ring-accent/50"
                    >
                      {urls.get(p.id) ? <img src={urls.get(p.id)} alt="" className="aspect-square w-full object-cover" /> : <span className="grid aspect-square w-full place-items-center text-[11px] text-ink-3">{p.name}</span>}
                      {ceph && <span className="absolute start-1 top-1 rounded-md bg-accent px-1.5 py-0.5 text-[10.5px] font-bold text-on-accent">{t('cephRead.badge')}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <p className="text-[12.5px] text-ink-3">{t('cephRead.privacy')}</p>
        </div>
      )}

      {phase.name === 'reading' && (
        <div role="status" className="flex items-center gap-3 py-8">
          <Loader2 className="size-5 animate-spin text-accent-text" aria-hidden />
          <span className="text-[14px] font-medium text-ink">{phase.text}</span>
        </div>
      )}

      {phase.name === 'error' && (
        <div className="flex flex-col items-start gap-3 py-4">
          <p role="alert" className="text-[14px] font-semibold text-danger">
            {phase.message}
          </p>
          <Button className="min-h-11" onClick={() => setPhase({ name: 'pick' })}>
            {t('cephRead.tryAgain')}
          </Button>
        </div>
      )}

      {review && (
        <div className="flex flex-col gap-3">
          <p role="status" className="text-[14px] font-bold text-ink">
            {t('cephRead.found', { count: review.found, total: wanted.length })}
          </p>
          {review.found === 0 ? (
            <p className="text-[13px] text-ink-3">{t('cephRead.none')}</p>
          ) : (
            <>
              <p className="text-[12.5px] text-ink-3">{t('cephRead.reviewHint')}</p>
              <ul className="flex flex-col gap-2">
                {review.readings.map((r) => (
                  <ReadingRow
                    key={r.key}
                    r={r}
                    now={current[r.key]}
                    on={ticked.has(r.key)}
                    lang={lang}
                    onToggle={(v) =>
                      setTicked((cur) => {
                        const next = new Set(cur);
                        if (v) next.add(r.key);
                        else next.delete(r.key);
                        return next;
                      })
                    }
                  />
                ))}
              </ul>
              {review.derivedAnb !== undefined && (
                <p data-derived="anb" className="text-[12.5px] text-ink-3">
                  {t('cephRead.calculated', { name: 'ANB', value: isolate(formatNumber(review.derivedAnb, 1, '°')) })}
                </p>
              )}
            </>
          )}
          {missing.length > 0 && (
            <p data-missing className="text-[12.5px] text-ink-3">
              {t('cephRead.notFound', { names: missing.map((k) => (FIELDS.get(k)!.abbr ?? k)).join(', ') })}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
