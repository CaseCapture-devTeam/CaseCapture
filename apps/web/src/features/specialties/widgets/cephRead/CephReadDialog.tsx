/**
 * "Read values from a tracing": pick a PDF or a picture of a ceph analysis report (a file, a camera photo or a picture of the case),
 * choose the table's area on a picture, read the printed values on the device, review them, and fill the ticked ones into the
 * Cephalometric widget.
 *
 * Flow: pick -> (opening) -> picture: survey -> crop -> read / PDF or text: read -> review. "Read another" returns to the pick step and
 * keeps what was found so far; the next read is merged into it. Nothing is applied until the dentist presses Apply, and the source
 * file is read on this device only and never saved to the case.
 *
 * What starts ticked is decided in one place, `shouldPreTick` (review.ts): only a double-checked reading with an exact name, no
 * warnings and an empty field. A value the dentist types or picks from the alternatives counts as confirmed and is ticked.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Camera, FileImage, Loader2, SearchX } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { fullPhotosMessage } from '@/features/drive/photosMessage';
import { CephReadCancelled, defaultCephReader } from '@/features/photos/cephRead';
import { CEPH_KEYS, mergeCephParses, type CephKey, type CephParse, type CephReading } from '@/features/photos/cephParse';
import type { CephReader, CephStep, CephSurvey } from '@/features/photos/ceph/types';
import type { ReadDoc } from '@/features/reader/types';
import { Button } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { trackFeature } from '@/features/sync/caseEvents';
import { loadFullPhotoBlob } from '../cephPhotos';
import { formatNumber, type Lang } from '../schema';
import { CropStep } from './CropStep';
import { isolate, ReviewRow } from './ReviewRow';
import { entryText, fieldOf, rowStatus, sameValue, shouldPreTick, wantedKeys } from './review';
import { StripCache } from './strips';
import { thumbBlob } from '@/features/photos/thumbUrl';
import type { Rect } from './geometry';

const toLang = (l: string): Lang => (l.startsWith('ar') ? 'ar' : 'en');

type ErrorKind = 'offline' | 'timeout' | 'pdf' | 'generic' | 'custom';

type Phase =
  | { name: 'pick' }
  | { name: 'busy'; step: CephStep | 'opening'; pass?: number; total?: number }
  | { name: 'crop' }
  | { name: 'review' }
  | { name: 'empty' }
  | { name: 'error'; kind: ErrorKind; message?: string };

/** The file being read now: opened, not yet part of the review (so it is freed when the read fails or is cancelled). */
interface Pending {
  doc: ReadDoc;
  blob: Blob;
  name: string;
  survey?: CephSurvey;
}

/** What the dentist and the reader have built so far. */
interface Session {
  parse?: CephParse;
  /** Text typed into a row (or chosen from the alternatives) by the dentist; it wins over the value that was read. */
  edits: Partial<Record<CephKey, string>>;
  ticked: ReadonlySet<CephKey>;
  /** Measurements that must keep a row although nothing was read for them (the other side of a moved reading). */
  extra: ReadonlySet<CephKey>;
  nothingNew?: boolean;
}

const EMPTY_SESSION: Session = { edits: {}, ticked: new Set(), extra: new Set() };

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
  /** Replaces parts of the real reader (tests inject fakes). */
  reader?: Partial<CephReader>;
}

const isPdf = (blob: Blob, name: string) => blob.type === 'application/pdf' || /\.pdf$/i.test(name);

function engineCode(e: unknown): string | undefined {
  return e instanceof Error && e.name === 'EngineError' ? (e as Error & { code?: string }).code : undefined;
}

function classify(e: unknown, stage: 'open' | 'read', pdf: boolean): { kind: ErrorKind; message?: string } {
  if (e && typeof e === 'object' && 'reason' in e) return { kind: 'custom' };
  const code = engineCode(e);
  if (code === 'timeout') return { kind: 'timeout' };
  if (code === 'load-failed' || code === 'unavailable') return { kind: 'offline' };
  const msg = e instanceof Error ? e.message : '';
  if (/fetch|network|offline|import/i.test(msg)) return { kind: 'offline' };
  if (stage === 'open' && pdf) return { kind: 'pdf' };
  if (/load/i.test(msg)) return { kind: 'offline' };
  return { kind: 'generic' };
}

const isCancel = (e: unknown) => e instanceof CephReadCancelled || engineCode(e) === 'aborted';

/** Row text for a measurement: what the dentist typed, else the value that was read. */
const textFor = (s: Session, key: CephKey, r: CephReading | undefined): string => s.edits[key] ?? (r ? entryText(r.value, key) : '');

export function CephReadDialog({ open, onOpenChange, current, keys = CEPH_KEYS, onApply, specialty, reader: injected }: CephReadDialogProps) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  const c = useEditor((s) => s.c);
  const photos = useEditor((s) => s.photos);

  const reader = useMemo<CephReader>(() => ({ ...defaultCephReader, ...(injected ?? {}) }), [injected]);
  const readerRef = useRef(reader);
  readerRef.current = reader;

  const [phase, setPhase] = useState<Phase>({ name: 'pick' });
  const [session, setSession] = useState<Session>(EMPTY_SESSION);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [docs, setDocs] = useState<ReadDoc[]>([]);
  const docsRef = useRef<ReadDoc[]>([]);
  const [pending, setPendingState] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const [strips] = useState(() => new StripCache());
  const abort = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const setPending = useCallback((p: Pending | null) => {
    pendingRef.current = p;
    setPendingState(p);
  }, []);

  /** Free the file that is being read (not part of the review). */
  const dropPending = useCallback(() => {
    const p = pendingRef.current;
    if (p) readerRef.current.close(p.doc);
    setPending(null);
  }, [setPending]);

  /** Stop any work and free every opened document and strip. */
  const teardown = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    dropPending();
    for (const d of docsRef.current) readerRef.current.close(d);
    docsRef.current = [];
    setDocs([]);
    strips.clear();
  }, [dropPending, strips]);

  // Start fresh each time the dialog opens; stop and free everything when it closes or goes away.
  useEffect(() => {
    if (open) {
      teardown();
      setSession(EMPTY_SESSION);
      setPhase({ name: 'pick' });
    } else {
      teardown();
    }
  }, [open, teardown]);
  useEffect(() => teardown, [teardown]);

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
    return new Map(candidates.map(({ p }) => [p.id, create ? URL.createObjectURL(thumbBlob(p)) : ''] as const));
  }, [candidates, open]);
  useEffect(
    () => () => {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') urls.forEach((u) => u && URL.revokeObjectURL(u));
    },
    [urls],
  );

  const fail = (e: unknown, ctl: AbortController, stage: 'open' | 'read', blob?: Blob, name = '') => {
    if (isCancel(e) || ctl.signal.aborted) {
      if (!ctl.signal.aborted) {
        dropPending();
        setPhase({ name: 'pick' });
      }
      return;
    }
    console.error(e);
    const k = classify(e, stage, blob ? isPdf(blob, name) : false);
    setPhase({ name: 'error', kind: k.kind, message: k.kind === 'custom' ? fullPhotosMessage(e, t) : undefined });
  };

  /** Read a document (or the chosen area of it) and merge the result into the review. */
  const runRead = async (p: Pending, rect?: Rect) => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setPhase({ name: 'busy', step: 'loading' });
    try {
      const previous = sessionRef.current.parse;
      const result = await readerRef.current.read(p.doc, {
        signal: ctl.signal,
        rect,
        previous,
        onProgress: (g) => {
          if (!ctl.signal.aborted) setPhase({ name: 'busy', step: g.step, pass: g.pass, total: g.total });
        },
      });
      if (ctl.signal.aborted) return;
      if (result.found === 0) {
        if (previous && previous.found > 0) {
          dropPending();
          setSession((s) => ({ ...s, nothingNew: true }));
          setPhase({ name: 'review' });
        } else {
          setPhase({ name: 'empty' });
        }
        return;
      }
      const docId = docsRef.current.length;
      docsRef.current = [...docsRef.current, p.doc];
      setDocs(docsRef.current);
      setPending(null);
      const tagged: CephParse = { ...result, readings: result.readings.map((r) => ({ ...r, docId: r.docId ?? docId })) };
      setSession((s) => {
        const merged = mergeCephParses(s.parse, tagged);
        const ticked = new Set(s.ticked);
        for (const r of merged.readings) {
          const before = s.parse?.readings.find((b) => b.key === r.key);
          const typed = s.edits[r.key] !== undefined;
          if (!before) {
            if (!typed && shouldPreTick(r, current[r.key])) ticked.add(r.key);
          } else if (!typed && !sameValue(before.value, r.value)) {
            // the value changed under the dentist (a better reading arrived): it must earn its tick again
            if (shouldPreTick(r, current[r.key])) ticked.add(r.key);
            else ticked.delete(r.key);
          }
        }
        return { ...s, parse: merged, ticked, nothingNew: false };
      });
      setPhase({ name: 'review' });
    } catch (e) {
      fail(e, ctl, 'read', p.blob, p.name);
    }
  };

  /** Open a source, look at it (pictures) and go on to the crop step, or read it straight away (PDF and text). */
  const start = async (getBlob: () => Promise<Blob>, name: string) => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    dropPending();
    setPhase({ name: 'busy', step: 'opening' });
    let blob: Blob | undefined;
    try {
      blob = await getBlob();
      if (ctl.signal.aborted) return;
      const doc = await readerRef.current.open(blob, name);
      if (ctl.signal.aborted) {
        readerRef.current.close(doc);
        return;
      }
      const p: Pending = { doc, blob, name };
      setPending(p);
      if (doc.kind === 'image' && doc.pages[0]) {
        setPhase({ name: 'busy', step: 'survey' });
        const survey = await readerRef.current.survey(doc, {
          signal: ctl.signal,
          onProgress: (g) => {
            if (!ctl.signal.aborted) setPhase({ name: 'busy', step: g.step, pass: g.pass, total: g.total });
          },
        });
        if (ctl.signal.aborted) return;
        setPending({ ...p, survey });
        setPhase({ name: 'crop' });
      } else {
        await runRead(p);
      }
    } catch (e) {
      fail(e, ctl, 'open', blob, name);
    }
  };

  const cancelWork = () => {
    abort.current?.abort();
    dropPending();
    setPhase({ name: 'pick' });
  };

  const toPick = () => {
    dropPending();
    setPhase({ name: 'pick' });
  };

  const onFile = (file: File | undefined) => {
    if (file) void start(async () => file, file.name);
  };

  /** "Try again": a picture goes back to the crop step, a file that was opened is read again, anything else starts over. */
  const tryAgain = () => {
    const p = pendingRef.current;
    if (p?.survey) setPhase({ name: 'crop' });
    else if (p) void runRead(p);
    else setPhase({ name: 'pick' });
  };

  // ---- the review ----------------------------------------------------------------------------------------------------------

  const parse = session.parse;
  const wanted = useMemo(() => wantedKeys(keys, parse, session.extra), [keys, parse, session.extra]);
  const byKey = useMemo(() => new Map((parse?.readings ?? []).map((r) => [r.key, r] as const)), [parse]);

  const editText = (key: CephKey, text: string) =>
    setSession((s) => {
      const ticked = new Set(s.ticked);
      const st = rowStatus(text, key, current[key]);
      // typing a valid number is the dentist's own confirmation; a number that is not valid never applies
      if (st.value !== undefined && !st.unchanged) ticked.add(key);
      else ticked.delete(key);
      return { ...s, edits: { ...s.edits, [key]: text }, ticked };
    });

  const toggle = (key: CephKey, on: boolean) =>
    setSession((s) => {
      const ticked = new Set(s.ticked);
      if (on) ticked.add(key);
      else ticked.delete(key);
      return { ...s, ticked };
    });

  /** "This is {{abbr}}": the reading belongs to the other measurement; its old row becomes "not found" and it can be moved back. */
  const moveReading = (key: CephKey) =>
    setSession((s) => {
      const r = s.parse?.readings.find((x) => x.key === key);
      const to = r?.altKey;
      if (!s.parse || !r || !to || s.parse.readings.some((x) => x.key === to)) return s;
      const moved: CephReading = { ...r, key: to, altKey: key };
      const readings = CEPH_KEYS.map((k) => (k === to ? moved : s.parse!.readings.find((x) => x.key === k && x !== r))).filter((x): x is CephReading => !!x);
      const edits = { ...s.edits };
      if (edits[key] !== undefined) {
        edits[to] = edits[key];
        delete edits[key];
      }
      const ticked = new Set(s.ticked);
      ticked.delete(key);
      const text = textFor({ ...s, edits }, to, moved);
      const st = rowStatus(text, to, current[to]);
      if (st.value !== undefined && !st.unchanged) ticked.add(to);
      return { ...s, parse: { ...s.parse, readings }, edits, ticked, extra: new Set([...s.extra, key, to]) };
    });

  // what Apply would write
  const applicable = useMemo(() => {
    const out: Partial<Record<CephKey, number>> = {};
    for (const k of wanted) {
      if (!session.ticked.has(k)) continue;
      const st = rowStatus(textFor(session, k, byKey.get(k)), k, current[k]);
      if (st.value !== undefined && !st.unchanged) out[k] = st.value;
    }
    return out;
  }, [wanted, session, byKey, current]);
  const count = Object.keys(applicable).length;

  const apply = () => {
    if (phase.name !== 'review' || count === 0) return;
    onApply(applicable);
    void trackFeature('ceph_read', specialty);
    onOpenChange(false);
  };

  // ---- parts of the screen -------------------------------------------------------------------------------------------------

  const found = wanted.filter((k) => byKey.has(k));
  const missing = wanted.filter((k) => !byKey.has(k));

  const row = (k: CephKey) => {
    const r = byKey.get(k);
    const alt = r?.altKey;
    return (
      <ReviewRow
        key={k}
        fieldKey={k}
        reading={r}
        text={textFor(session, k, r)}
        ticked={session.ticked.has(k)}
        now={current[k]}
        docs={docs}
        strips={strips}
        lang={lang}
        derivedAnb={parse?.derivedAnb}
        canMove={!!r && !!alt && r.flags.includes('unit-unsure') && !byKey.has(alt) && !!fieldOf(alt)}
        onText={(text) => editText(k, text)}
        onToggle={(on) => toggle(k, on)}
        onChip={(v) => editText(k, entryText(v, k))}
        onMove={() => moveReading(k)}
      />
    );
  };

  const errorText = (p: Extract<Phase, { name: 'error' }>) => (p.kind === 'custom' ? p.message ?? t('cephReader.error.generic') : t(`cephReader.error.${p.kind}`));

  const footer =
    phase.name === 'review' ? (
      <>
        <Button className="min-h-11" onClick={() => onOpenChange(false)}>
          {t('common.cancel')}
        </Button>
        <Button className="min-h-11" onClick={toPick}>
          {t('cephReader.readAnother')}
        </Button>
        <Button className="min-h-11" variant="primary" disabled={count === 0} onClick={apply}>
          {t('cephReader.apply', { count })}
        </Button>
      </>
    ) : phase.name === 'busy' ? (
      <Button className="min-h-11" onClick={cancelWork}>
        {t('common.cancel')}
      </Button>
    ) : (
      <Button className="min-h-11" onClick={() => (phase.name === 'crop' ? toPick() : onOpenChange(false))}>
        {phase.name === 'crop' ? t('common.back') : t('common.cancel')}
      </Button>
    );

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('cephReader.title')} description={t('cephReader.description')} size="lg" footer={footer}>
      <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden data-testid="ceph-file" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden data-testid="ceph-camera" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />

      {phase.name === 'pick' && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" variant="primary" icon={<FileImage className="size-4" />} onClick={() => fileRef.current?.click()}>
              {t('cephReader.chooseFile')}
            </Button>
            <Button className="min-h-11" icon={<Camera className="size-4" />} onClick={() => cameraRef.current?.click()}>
              {t('cephReader.takePhoto')}
            </Button>
            {parse && (
              <Button className="min-h-11" onClick={() => setPhase({ name: 'review' })}>
                {t('cephReader.backToValues')}
              </Button>
            )}
          </div>
          <section aria-labelledby="ceph-case-photos" className="flex flex-col gap-2">
            <h4 id="ceph-case-photos" className="text-[13.5px] font-bold text-ink">
              {t('cephReader.fromCase')}
            </h4>
            {candidates.length === 0 ? (
              <p className="text-[13px] text-ink-3">{t('cephReader.noCasePhotos')}</p>
            ) : (
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
                {candidates.map(({ p, ceph }) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      aria-label={t('cephReader.pickPhoto', { name: p.name })}
                      onClick={() => c && void start(() => loadFullPhotoBlob(c.id, p), p.name)}
                      className="relative block min-h-11 w-full overflow-hidden rounded-lg border border-line bg-surface-2 outline-none hover:border-accent focus-visible:ring-[3px] focus-visible:ring-accent/50"
                    >
                      {urls.get(p.id) ? <img src={urls.get(p.id)} alt="" className="aspect-square w-full object-cover" /> : <span className="grid aspect-square w-full place-items-center text-[11px] text-ink-3">{p.name}</span>}
                      {ceph && <span className="absolute start-1 top-1 rounded-md bg-accent px-1.5 py-0.5 text-[10.5px] font-bold text-on-accent">{t('cephReader.badge')}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <p className="text-[12.5px] text-ink-3">{t('cephReader.privacy')}</p>
        </div>
      )}

      {phase.name === 'busy' && (
        <div role="status" className="flex items-center gap-3 py-8">
          <Loader2 className="size-5 shrink-0 animate-spin text-accent-text" aria-hidden />
          <div className="flex flex-col">
            <span className="text-[14px] font-medium text-ink">{t(`cephReader.step.${phase.step}`)}</span>
            {phase.pass !== undefined && phase.total !== undefined && <span className="text-[12.5px] text-ink-3">{t('cephReader.stepOf', { pass: phase.pass, total: phase.total })}</span>}
          </div>
        </div>
      )}

      {phase.name === 'crop' && pending?.survey && pending.doc.pages[0] && (
        <CropStep
          key={pending.name}
          page={pending.doc.pages[0]}
          blob={pending.blob}
          survey={pending.survey}
          onRead={(rect) => void runRead(pending, rect)}
          onReadAll={() => void runRead(pending, { x: 0, y: 0, w: pending.doc.pages[0].width, h: pending.doc.pages[0].height })}
        />
      )}

      {phase.name === 'error' && (
        <div className="flex flex-col items-start gap-3 py-4">
          <p role="alert" className="flex items-start gap-2 text-[14px] font-semibold text-danger">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {errorText(phase)}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" variant="primary" onClick={tryAgain}>
              {t('cephReader.tryAgain')}
            </Button>
            <Button className="min-h-11" onClick={toPick}>
              {t('cephReader.chooseAnother')}
            </Button>
          </div>
        </div>
      )}

      {phase.name === 'empty' && (
        <div data-empty className="flex flex-col items-start gap-3 py-4">
          <div className="flex items-start gap-3">
            <SearchX className="mt-0.5 size-5 shrink-0 text-ink-3" aria-hidden />
            <div className="flex flex-col gap-1">
              <h3 className="text-[15px] font-bold text-ink">{t('cephReader.empty.title')}</h3>
              <p className="text-[13px] text-ink-3">{t('cephReader.empty.body')}</p>
            </div>
          </div>
          <ul className="list-disc ps-9 text-[13px] text-ink-2">
            <li>{t('cephReader.empty.tip1')}</li>
            <li>{t('cephReader.empty.tip2')}</li>
            <li>{t('cephReader.empty.tip3')}</li>
          </ul>
          <div className="flex flex-wrap gap-2">
            {pending?.survey && (
              <Button className="min-h-11" variant="primary" onClick={() => setPhase({ name: 'crop' })}>
                {t('cephReader.empty.adjust')}
              </Button>
            )}
            <Button className="min-h-11" onClick={toPick}>
              {t('cephReader.chooseAnother')}
            </Button>
          </div>
        </div>
      )}

      {phase.name === 'review' && parse && (
        <div className="flex flex-col gap-3">
          <p role="status" className="text-[14px] font-bold text-ink">
            {t('cephReader.found', { count: parse.found, total: wanted.length })}
          </p>
          {session.nothingNew && <p data-notice="nothing-new" className="text-[12.5px] font-medium text-warn">{t('cephReader.nothingNew')}</p>}
          <p className="text-[12.5px] text-ink-3">{t('cephReader.reviewHint')}</p>
          <ul className="flex flex-col gap-2">{found.map(row)}</ul>
          {missing.length > 0 && (
            <section aria-labelledby="ceph-missing" className="flex flex-col gap-2 pt-1">
              <div>
                <h4 id="ceph-missing" className="text-[13.5px] font-bold text-ink">
                  {t('cephReader.notFoundTitle')} <span dir="ltr" className="font-semibold text-ink-3">({missing.length})</span>
                </h4>
                <p className="text-[12.5px] text-ink-3">{t('cephReader.notFoundHint')}</p>
              </div>
              <ul data-missing className="flex flex-col gap-2">
                {missing.map(row)}
              </ul>
            </section>
          )}
          {parse.derivedAnb !== undefined && !byKey.has('anb') && !wanted.includes('anb') && (
            <p data-derived="anb" className="text-[12.5px] text-ink-3">
              {t('cephReader.calculated', { name: 'ANB', value: isolate(formatNumber(parse.derivedAnb, 1, '°')) })}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
