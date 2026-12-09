/**
 * "Read details from…": the dentist picks where the patient's details are (pictures of the case, a file, a photo taken now, pasted
 * text), sees what was found, and fills what they tick. Nothing is filled silently; one tap fills all ticked values at once, with Undo.
 * Everything is read on this device (see `features/photos/ocr.ts`).
 *
 * Opened (lazily) from the Patient step. The reader is a prop so tests can script it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, ClipboardPaste, FileUp, Lock, TriangleAlert, X } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { isPatientLocked } from '@/domain/charge';
import type { Patient, PhotoRecord } from '@/domain/types';
import { fullPhotosMessage } from '@/features/drive/photosMessage';
import {
  PatientReadError,
  isPreTickable,
  photoSource,
  readPatient,
  type FieldReading,
  type PatientField,
  type PatientReadResult,
  type PatientReadStatus,
  type ReadSource,
} from '@/features/photos/ocr';
import { ageFromDob } from '@/features/photos/ocrParse';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { trackFeature } from '@/features/sync/caseEvents';
import { objectUrl } from '@/lib/hooks';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { Dialog, toast } from '@/ui/overlays';
import { Button, Input, Segmented, Textarea, cx } from '@/ui/primitives';
import { FoldToggle } from '@/ui/fold';

const RADIOGRAPH_KINDS = new Set(['opg', 'ceph', 'rad']);
/** The order the fields are shown in. */
const ORDER: PatientField[] = ['name', 'age', 'dob', 'gender', 'fileNo'];
const LABEL = { name: 'patient.name', age: 'patient.age', dob: 'patient.dob', gender: 'patient.gender', fileNo: 'patient.fileNo' } as const;
/** The fields that become read-only after a paid export. */
const LOCKABLE = new Set<PatientField>(['name', 'fileNo']);
const norm = (v: string) => v.toLowerCase().replace(/\s+/g, ' ').trim();

/** The age worked out from a date of birth as the dentist may have typed it (12-03-1985, 12/3/1985, 12.03.1985); null when it is not a date. */
function ageOfDobText(text: string): string | null {
  const m = /^\s*(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\s*$/.exec(text);
  if (!m) return null;
  const [d, mo, y] = [+m[1], +m[2], +m[3]];
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return null;
  return ageFromDob(`${String(d).padStart(2, '0')}-${String(mo).padStart(2, '0')}-${y}`);
}

export interface PatientReadDialogProps {
  open: boolean;
  onClose: () => void;
  /** The reader (default: the on-device one). Tests pass a scripted one. */
  reader?: typeof readPatient;
  /**
   * Make the case pictures ready to read (the full-size picture, not a preview) and hand back their records. Rejects with the reason
   * the pictures could not be made ready. Default: the pictures the editor already holds.
   */
  loadPhotos?: (ids: string[]) => Promise<PhotoRecord[]>;
}

interface Extra {
  id: string;
  name: string;
  source: ReadSource;
}

interface Row {
  on: boolean;
  value: string;
}

type Phase =
  | { kind: 'choose' }
  | { kind: 'reading'; status: PatientReadStatus | null }
  | { kind: 'review'; result: PatientReadResult }
  | { kind: 'error'; message: string };

let extraId = 0;

export default function PatientReadDialog({ open, onClose, reader = readPatient, loadPhotos }: PatientReadDialogProps) {
  const { t, i18n } = useTranslation();
  const c = useEditor((s) => s.c);
  const photos = useEditor((s) => s.photos);
  const locked = c ? isPatientLocked(c) : false;
  const patient = c?.patient;

  const radiographIds = useMemo(() => {
    if (!c) return [] as string[];
    const kindById = new Map(photoCategoriesFor(getSpecialty(c.specialty)).map((cat) => [cat.id, cat.kind]));
    return photos.filter((p) => RADIOGRAPH_KINDS.has(kindById.get(p.category) ?? '')).map((p) => p.id);
  }, [c, photos]);

  const [selected, setSelected] = useState<Set<string>>(() => new Set(radiographIds));
  const [extras, setExtras] = useState<Extra[]>([]);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [text, setText] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'choose' });
  const [rows, setRows] = useState<Partial<Record<PatientField, Row>>>({});
  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const ageTouched = useRef(false);

  // closing (or leaving) stops a reading that is still going
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    if (!open) abortRef.current?.abort();
  }, [open]);

  if (!c || !patient) return null;

  const defaultLoad = async (ids: string[]) => photos.filter((p) => ids.includes(p.id));
  const hasSource = selected.size > 0 || extras.length > 0 || text.trim().length > 0;

  const togglePhoto = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const addFiles = (files: FileList | null, kind: 'file' | 'photo') => {
    if (!files?.length) return;
    const added: Extra[] = [...files].map((f) => ({
      id: `x${++extraId}`,
      name: kind === 'photo' ? t('patientRead.photoTaken') : f.name || t('patientRead.chooseFile'),
      source: kind === 'photo' ? { kind: 'photo', blob: f, name: f.name } : { kind: 'file', file: f, name: f.name },
    }));
    setExtras((e) => [...e, ...added]);
  };

  const messageOf = (e: unknown, stage: 'photos' | 'reading'): string => {
    if (stage === 'photos') return fullPhotosMessage(e, t);
    const code = e instanceof PatientReadError ? e.code : 'failed';
    switch (code) {
      case 'engine':
        return t('patientRead.errEngine');
      case 'timeout':
        return t('patientRead.errTimeout');
      case 'unreadable':
        return t('patientRead.errUnreadable');
      default:
        return t('patientRead.errFailed');
    }
  };

  const initRows = (result: PatientReadResult): Partial<Record<PatientField, Row>> => {
    const out: Partial<Record<PatientField, Row>> = {};
    for (const f of ORDER) {
      const r = result.fields[f];
      if (!r) continue;
      const current = patient[f];
      const isLocked = locked && LOCKABLE.has(f);
      // ticked for the dentist only when it fills an empty field and was read as a labelled, sure, unflagged value
      out[f] = { on: !isLocked && !current && isPreTickable(r), value: r.value };
    }
    // An age worked out from the date of birth follows the date of birth: ticked when that is ticked (and was read without a doubt).
    const age = result.fields.age;
    const dob = result.fields.dob;
    if (age && out.age && dob && out.dob && age.flags.length === 1 && age.flags[0] === 'derived') out.age.on = out.dob.on && !patient.age;
    return out;
  };

  const start = async () => {
    const ctl = new AbortController();
    abortRef.current?.abort();
    abortRef.current = ctl;
    setPhase({ kind: 'reading', status: { step: 'opening' } });
    let stage: 'photos' | 'reading' = 'photos';
    try {
      const ids = [...selected];
      const records = ids.length ? await (loadPhotos ?? defaultLoad)(ids) : [];
      if (ctl.signal.aborted) return;
      stage = 'reading';
      const sources: ReadSource[] = [...records.map(photoSource), ...extras.map((x) => x.source)];
      if (text.trim()) sources.push({ kind: 'text', text });
      const result = await reader(sources, {
        lang: i18n.language,
        signal: ctl.signal,
        onStatus: (status) => setPhase((p) => (p.kind === 'reading' ? { kind: 'reading', status } : p)),
      });
      if (ctl.signal.aborted) return;
      if (!Object.keys(result.fields).length) {
        setPhase({ kind: 'error', message: t('patientRead.errNothing') });
        return;
      }
      ageTouched.current = false;
      setRows(initRows(result));
      setPhase({ kind: 'review', result });
    } catch (e) {
      if (ctl.signal.aborted || (e instanceof PatientReadError && e.code === 'aborted')) return;
      if (!(e instanceof PatientReadError)) console.error(e);
      setPhase({ kind: 'error', message: messageOf(e, stage) });
    } finally {
      if (abortRef.current === ctl) abortRef.current = null;
    }
  };

  const cancelReading = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase({ kind: 'choose' });
  };

  /** Is the age on screen the one worked out from the date of birth (and not yet touched by the dentist)? */
  const ageFollowsDob = (result: PatientReadResult) => {
    const a = result.fields.age;
    return !!a && a.flags.includes('derived') && !ageTouched.current;
  };

  const setRow = (f: PatientField, patch: Partial<Row>) =>
    setRows((r) => {
      const next = { ...r, [f]: { ...(r[f] as Row), ...patch } };
      if (f === 'age') ageTouched.current = true;
      if (f === 'dob' && phase.kind === 'review' && next.age && ageFollowsDob(phase.result)) {
        const dobRow = next.dob as Row;
        const worked = ageOfDobText(dobRow.value);
        if (!worked || !dobRow.on) next.age = { ...next.age, on: false, ...(worked ? { value: worked } : {}) };
        else {
          const dobReading = phase.result.fields.dob;
          // ticking a date that was read without a doubt ticks the age with it; a flagged date leaves the age as it was
          const clean = !!dobReading && dobReading.flags.length === 0 && dobReading.value === dobRow.value;
          next.age = { value: worked, on: patch.on === true && clean && !patient.age ? true : next.age.on && !patient.age };
        }
      }
      return next;
    });

  const ticked = ORDER.filter((f) => rows[f]?.on && rows[f]!.value.trim() && !(locked && LOCKABLE.has(f)));

  const fill = () => {
    const now = useEditor.getState().c;
    if (!now || !ticked.length) return;
    const patch: Partial<Patient> = {};
    for (const f of ticked) patch[f] = rows[f]!.value.trim();
    const keys = Object.keys(patch) as PatientField[];
    const before: Partial<Patient> = {};
    for (const k of keys) before[k] = now.patient[k];
    // all ticked values in ONE change, so one Undo takes them all back
    useEditor.getState().update((d) => {
      Object.assign(d.patient, patch);
    });
    void trackFeature('ocr', now.specialty);
    void trackFeature('patient_read', now.specialty);
    toast(t('patientRead.filled', { fields: ticked.map((f) => t(LABEL[f])).join(', ') }), {
      action: {
        label: t('common.undo'),
        run: () =>
          useEditor.getState().update((d) => {
            // a value the dentist changed since is left alone
            for (const k of keys) if (d.patient[k] === patch[k]) d.patient[k] = before[k] ?? '';
          }),
      },
    });
    onClose();
  };

  const body = (() => {
    switch (phase.kind) {
      case 'reading':
        return <Progress status={phase.status} />;
      case 'error':
        return (
          <div role="alert" className="flex items-start gap-3 rounded-xl border border-warn/40 bg-warn-soft px-4 py-3.5 text-[14px] leading-snug text-ink">
            <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
            <p>{phase.message}</p>
          </div>
        );
      case 'review':
        return (
          <Review
            result={phase.result}
            rows={rows}
            patient={patient}
            locked={locked}
            onRow={setRow}
            notFound={ORDER.filter((f) => !phase.result.fields[f])}
          />
        );
      default:
        return (
          <div className="flex flex-col gap-5">
            <section aria-labelledby="pr-pictures">
              <h3 id="pr-pictures" className="mb-2 text-[13px] font-semibold text-ink-2">
                {t('patientRead.casePictures')}
              </h3>
              {photos.length === 0 ? (
                <p className="rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] text-ink-3">{t('patientRead.noPictures')}</p>
              ) : (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2">
                  {photos.map((p) => {
                    const on = selected.has(p.id);
                    return (
                      <li key={p.id}>
                        <button
                          type="button"
                          aria-pressed={on}
                          aria-label={t('patientRead.pickPicture', { name: p.name })}
                          onClick={() => togglePhoto(p.id)}
                          className={cx(
                            'relative block aspect-square min-h-11 w-full overflow-hidden rounded-xl border-2 bg-surface-2 transition-[border-color,box-shadow] duration-150',
                            on ? 'border-accent ring-[3px] ring-accent/25' : 'border-line hover:border-line-strong',
                          )}
                        >
                          <img src={thumbUrl(p)} alt="" className="size-full object-cover" loading="lazy" />
                          {on && (
                            <span className="absolute end-1 top-1 grid size-5 place-items-center rounded-full bg-accent text-on-accent" aria-hidden>
                              <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M2.5 6.5 5 9l4.5-5.5" />
                              </svg>
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" icon={<FileUp className="size-4" />} onClick={() => fileRef.current?.click()}>
                {t('patientRead.chooseFile')}
              </Button>
              <Button variant="secondary" icon={<Camera className="size-4" />} onClick={() => cameraRef.current?.click()}>
                {t('patientRead.takePhoto')}
              </Button>
              <FoldToggle icon={<ClipboardPaste className="size-4" aria-hidden />} open={pasteOpen} controls="pr-paste-box" onClick={() => setPasteOpen((o) => !o)} word={t('patientRead.pasteText')} className="min-h-11 text-[14px]" />
            </div>
            <p className="-mt-3 text-[12.5px] text-ink-3">{t('patientRead.chooseFileHint')}</p>
            {/* No `accept` on the file picker: a filter would grey out .dcm files on iPhone and Android. */}
            <input ref={fileRef} data-testid="pr-file" type="file" multiple className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => (addFiles(e.target.files, 'file'), (e.target.value = ''))} />
            <input
              ref={cameraRef}
              data-testid="pr-camera"
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => (addFiles(e.target.files, 'photo'), (e.target.value = ''))}
            />

            {extras.length > 0 && (
              <section aria-labelledby="pr-extras">
                <h3 id="pr-extras" className="mb-2 text-[13px] font-semibold text-ink-2">
                  {t('patientRead.yourSources')}
                </h3>
                <ul className="flex flex-wrap gap-2">
                  {extras.map((x) => (
                    <li key={x.id} className="inline-flex min-h-11 max-w-full items-center gap-1 rounded-full border border-line bg-surface ps-3.5 pe-1 text-[13.5px] text-ink">
                      <span className="truncate">{x.name}</span>
                      <button
                        type="button"
                        aria-label={t('patientRead.removeSource', { name: x.name })}
                        onClick={() => setExtras((e) => e.filter((y) => y.id !== x.id))}
                        className="grid size-9 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-surface-2 hover:text-ink"
                      >
                        <X className="size-4" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {pasteOpen && (
              <div id="pr-paste-box" className="flex flex-col gap-1.5">
                <label htmlFor="pr-paste" className="text-[13px] font-semibold text-ink-2">
                  {t('patientRead.pasteLabel')}
                </label>
                <Textarea id="pr-paste" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('patientRead.pastePlaceholder')} dir="auto" className="font-mono text-[14px]" />
              </div>
            )}
            <p className="text-[12.5px] text-ink-3">{t('patientRead.privacy')}</p>
          </div>
        );
    }
  })();

  const footer = (() => {
    switch (phase.kind) {
      case 'reading':
        return <Button onClick={cancelReading}>{t('patientRead.cancel')}</Button>;
      case 'review':
        return (
          <>
            <Button variant="ghost" onClick={() => setPhase({ kind: 'choose' })}>
              {t('patientRead.readAgain')}
            </Button>
            <Button variant="primary" disabled={!ticked.length} onClick={fill} title={ticked.length ? undefined : t('patientRead.nothingTicked')}>
              {t('patientRead.fill')}
              {ticked.length > 0 && <span className="ms-1 tabular-nums">({ticked.length})</span>}
            </Button>
          </>
        );
      case 'error':
        return (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t('patientRead.close')}
            </Button>
            <Button variant="primary" onClick={() => setPhase({ kind: 'choose' })}>
              {t('patientRead.readAgain')}
            </Button>
          </>
        );
      default:
        return (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t('patientRead.cancel')}
            </Button>
            <Button variant="primary" disabled={!hasSource} onClick={() => void start()}>
              {t('patientRead.read')}
            </Button>
          </>
        );
    }
  })();

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={phase.kind === 'review' ? t('patientRead.reviewTitle') : t('patientRead.title')}
      description={phase.kind === 'review' ? t('patientRead.reviewIntro') : phase.kind === 'choose' ? t('patientRead.intro') : undefined}
      size="lg"
      footer={footer}
    >
      <div className="pt-2">{body}</div>
    </Dialog>
  );
}

// ---- progress -------------------------------------------------------------------------------------------------------------------

function Progress({ status }: { status: PatientReadStatus | null }) {
  const { t } = useTranslation();
  const text = (() => {
    switch (status?.step) {
      case 'loading':
        return t('patientRead.stepLoading');
      case 'arabic':
        return t('patientRead.stepArabic');
      case 'reading':
        return status.of && status.of > 1 ? t('patientRead.stepReading', { n: status.picture ?? 1, of: status.of }) : t('patientRead.stepReadingOne');
      case 'finishing':
        return t('patientRead.stepFinishing');
      default:
        return t('patientRead.stepOpening');
    }
  })();
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-3 rounded-xl bg-surface-2 px-4 py-5 text-[14.5px] text-ink">
      <span className="size-5 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent motion-reduce:animate-none" aria-hidden />
      <span>{text}</span>
    </div>
  );
}

// ---- review ---------------------------------------------------------------------------------------------------------------------

function Review({
  result,
  rows,
  patient,
  locked,
  onRow,
  notFound,
}: {
  result: PatientReadResult;
  rows: Partial<Record<PatientField, Row>>;
  patient: Patient;
  locked: boolean;
  onRow: (f: PatientField, patch: Partial<Row>) => void;
  notFound: PatientField[];
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-3">
        {ORDER.filter((f) => result.fields[f] && rows[f]).map((f) => (
          <ReviewRow key={f} field={f} reading={result.fields[f]!} row={rows[f]!} current={patient[f]} locked={locked && LOCKABLE.has(f)} onRow={(p) => onRow(f, p)} />
        ))}
      </ul>
      {notFound.length > 0 && <p className="text-[13px] text-ink-3">{t('patientRead.notFound', { fields: notFound.map((f) => t(LABEL[f])).join(', ') })}</p>}
    </div>
  );
}

function ReviewRow({
  field,
  reading,
  row,
  current,
  locked,
  onRow,
}: {
  field: PatientField;
  reading: FieldReading;
  row: Row;
  current: string;
  locked: boolean;
  onRow: (p: Partial<Row>) => void;
}) {
  const { t } = useTranslation();
  const label = t(LABEL[field]);
  const same = !!current && norm(current) === norm(row.value);
  const replace = !!current && !same;
  const sourceText = {
    dicom: t('patientRead.sourceDicom'),
    pdf: t('patientRead.sourcePdf'),
    picture: t('patientRead.sourcePicture'),
    text: t('patientRead.sourceText'),
  }[reading.source];
  const flagText = {
    'ambiguous-date': t('patientRead.flagAmbiguous'),
    derived: t('patientRead.flagDerived'),
    unlabelled: t('patientRead.flagUnlabelled'),
    conflict: t('patientRead.flagConflict'),
    'two-digit-year': t('patientRead.flagTwoDigit'),
  } as const;
  const warnings = reading.flags.map((f) => flagText[f]);
  if (!warnings.length && !isPreTickable(reading)) warnings.push(t('patientRead.lowConfidence'));
  const stripUrl = reading.where?.strip ? objectUrl(reading.where.strip) : undefined;
  const inputId = `pr-${field}`;
  const disabled = locked;

  return (
    <li className={cx('rounded-xl border bg-surface p-3.5', row.on && !disabled ? 'border-accent/50' : 'border-line')}>
      <div className="flex items-start gap-3">
        <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center">
          <input
            type="checkbox"
            checked={row.on && !disabled}
            disabled={disabled || same}
            onChange={(e) => onRow({ on: e.target.checked })}
            aria-label={t('patientRead.tick', { field: label })}
            className="size-[22px] rounded accent-[var(--accent)]"
          />
        </label>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <label htmlFor={inputId} className="text-[13px] font-semibold text-ink-2">
              {label}
            </label>
            <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-[12px] font-medium text-ink-2">{sourceText}</span>
          </div>

          {field === 'gender' ? (
            <Segmented
              value={row.value === 'Male' || row.value === 'Female' ? row.value : ''}
              onChange={(v) => !disabled && onRow({ value: v })}
              options={[
                { value: '', label: t('patientRead.noGender') },
                { value: 'Male', label: t('patientRead.male') },
                { value: 'Female', label: t('patientRead.female') },
              ]}
            />
          ) : (
            <Input
              id={inputId}
              value={row.value}
              readOnly={disabled}
              aria-readonly={disabled || undefined}
              aria-label={t('patientRead.edit', { field: label })}
              dir="auto"
              onChange={(e) => onRow({ value: e.target.value })}
              className={cx(disabled && 'cursor-not-allowed bg-surface-2 text-ink-2')}
            />
          )}

          {disabled && (
            <p className="flex items-start gap-1.5 text-[12.5px] leading-snug text-ink-3">
              <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {t('reuse.locked')}
            </p>
          )}
          {!disabled && replace && <p className="text-[12.5px] leading-snug text-ink-2">{t('patientRead.replaceNote', { old: current })}</p>}
          {!disabled && same && <p className="text-[12.5px] leading-snug text-ink-3">{t('patientRead.alreadySame')}</p>}
          {warnings.map((w) => (
            <p key={w} className="flex items-start gap-1.5 text-[12.5px] leading-snug text-warn">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {w}
            </p>
          ))}

          {reading.alternatives.length > 0 && !disabled && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('patientRead.alternatives')}>
              {reading.alternatives.map((a) => (
                <button
                  key={a.value}
                  type="button"
                  aria-label={t('patientRead.useValue', { value: a.value })}
                  onClick={() => onRow({ value: a.value })}
                  className="inline-flex min-h-9 items-center rounded-full border border-line bg-surface px-3 text-[13px] font-medium text-ink-2 hover:border-accent hover:text-accent-text pointer-coarse:min-h-11"
                >
                  {a.value}
                </button>
              ))}
            </div>
          )}

          {stripUrl && <img src={stripUrl} alt={t('patientRead.stripAlt', { field: label })} className="max-h-20 w-auto max-w-full self-start rounded-md border border-line bg-black/5 object-contain" />}
        </div>
      </div>
    </li>
  );
}
