import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Sparkles, Wand2 } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { useLearning, useSuggestions } from '@/features/learning/engine';
import { readPatientFromImages } from '@/features/photos/ocr';
import { listPhotos } from '@/features/cases/repo';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import { fullPhotosMessage } from '@/features/drive/photosMessage';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { trackFeature } from '@/features/sync/caseEvents';
import type { Patient } from '@/domain/types';
import { Button, Card, Field, Input, SectionTitle, Segmented, Textarea, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { stableOrder } from '@/ui/scrollStable';
import { isPatientLocked } from '@/domain/charge';
import { PatientLockNote, useDuplicateAsNew } from './ExportCharge';
import { ccHas, ccToggle } from './complaint';

const RADIOGRAPH_KINDS = new Set(['opg', 'ceph', 'rad']);

export function PatientStep() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const c = useEditor((s) => s.c)!;
  const photos = useEditor((s) => s.photos);
  const sp = getSpecialty(c.specialty);
  const recordUse = useLearning((s) => s.use);
  const ccField = `${c.specialty}|cc`;
  const ccRef = useRef<HTMLTextAreaElement>(null);
  // The suggestion chips keep the order they first appeared in: picking one makes it "learned" (it would jump to the front),
  // and a chip that moves under the finger gets the next tap wrong.
  const ccRanked = useSuggestions(ccField, sp.cc);
  const ccOrder = useRef<string[] | null>(null);
  if (ccOrder.current === null && ccRanked.length) ccOrder.current = ccRanked.slice(0, 8).map((x) => x.value.toLowerCase());
  const ccSuggestions = ccOrder.current ? stableOrder(ccRanked, ccOrder.current).slice(0, ccOrder.current.length) : [];

  const locked = isPatientLocked(c);
  const duplicateAsNew = useDuplicateAsNew();
  const [ocrStatus, setOcrStatus] = useState<string | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const ocrOn = useGlobalFeatures().ocr;

  const patch = (fields: Partial<Patient>, coalesce?: string) =>
    useEditor.getState().update((d) => {
      Object.assign(d.patient, fields);
    }, coalesce);

  const radiographs = useMemo(() => {
    const kindById = new Map(photoCategoriesFor(sp).map((cat) => [cat.id, cat.kind]));
    return photos.filter((p) => RADIOGRAPH_KINDS.has(kindById.get(p.category) ?? ''));
  }, [photos, sp]);

  /** Tap a suggestion to add it to the complaint, tap again to remove it; the toast offers a one-tap undo. */
  const toggleCc = (phrase: string) => {
    const before = useEditor.getState().c?.patient.cc ?? '';
    const { text, added } = ccToggle(before, phrase, ar);
    patch({ cc: text });
    if (added) recordUse(ccField, phrase, sp.cc);
    toast(t(added ? 'patient.ccAdded' : 'patient.ccRemoved', { phrase }), {
      action: { label: t('common.undo'), run: () => patch({ cc: before }) },
    });
  };

  const runOcr = async () => {
    const source = radiographs.length ? radiographs : photos;
    if (!source.length) {
      setOcrStatus(t('patient.ocrNoImages'));
      return;
    }
    setOcrBusy(true);
    setOcrStatus(t('patient.ocrLoading'));
    try {
      // Text is read from the full-size images: pictures that are still small previews (restored from Google Drive) are completed first.
      try {
        await ensureFullPhotos(c.id, { photoIds: source.map((p) => p.id) });
      } catch (e) {
        setOcrStatus(fullPhotosMessage(e, t));
        return;
      }
      const complete = new Map((await listPhotos(c.id)).map((p) => [p.id, p]));
      void useEditor.getState().refreshPhotos();
      const result = await readPatientFromImages(source.map((p) => (complete.get(p.id) ?? p).blob), (msg) => {
        if (msg === 'loading' || msg === 'arabic') setOcrStatus(t('patient.ocrLoading'));
        else {
          const m = /^reading:(\d+)\/(\d+)$/.exec(msg);
          if (m) setOcrStatus(t('patient.ocrReading', { n: m[1] }));
        }
      });
      if (!result) {
        setOcrStatus(t('patient.ocrNone'));
        return;
      }
      const filled: string[] = [];
      const found = result.patient;
      useEditor.getState().update((d) => {
        (Object.keys(found) as (keyof typeof found)[]).forEach((k) => {
          const v = found[k];
          if (v && !d.patient[k]) {
            d.patient[k] = v;
            filled.push(t(`patient.${k}`, k));
          }
        });
      });
      if (filled.length) void trackFeature('ocr', c.specialty);
      // A date like 03/04/1990 can be read two ways; we assumed day first, so say so when we filled it.
      const checkDate = filled.length > 0 && result.flags.dob?.includes('ambiguous-date') && !c.patient.dob;
      setOcrStatus(
        filled.length ? t('patient.ocrDone', { fields: filled.join(', ') }) + (checkDate ? ` ${t('patient.ocrCheckDate')}` : '') : t('patient.ocrNone'),
      );
    } catch (e) {
      console.error(e);
      setOcrStatus(t('patient.ocrFailed'));
    } finally {
      setOcrBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <SectionTitle title={t('steps.patient')} subtitle={t('patient.subtitle')} />

      {ocrOn && radiographs.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-accent/30 bg-accent-soft px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-bold text-ink">{t('patient.ocrBanner')}</div>
            <p className="text-[12.5px] text-ink-2">{t('patient.ocrHint')}</p>
            {ocrStatus && (
              <p className="mt-1 text-[13px] font-medium text-ink" role="status">
                {ocrStatus}
              </p>
            )}
          </div>
          <Button variant="secondary" icon={<Wand2 className="size-4" />} loading={ocrBusy} onClick={() => void runOcr()} className="min-h-11">
            {t('patient.ocr')}
          </Button>
        </div>
      )}

      {locked && <PatientLockNote onDuplicate={() => void duplicateAsNew(c.id)} />}

      <Card className="p-4 sm:p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('patient.name')} htmlFor="p-name">
            <Input
              id="p-name"
              data-patient-field
              value={c.patient.name}
              placeholder={t('patient.namePh')}
              readOnly={locked}
              aria-readonly={locked || undefined}
              className={cx(locked && 'cursor-not-allowed bg-surface-2 text-ink-2')}
              onChange={(e) => patch({ name: e.target.value }, 'patient.name')}
            />
          </Field>
          <Field label={t('patient.fileNo')} htmlFor="p-file">
            <Input
              id="p-file"
              data-patient-field
              value={c.patient.fileNo}
              readOnly={locked}
              aria-readonly={locked || undefined}
              className={cx(locked && 'cursor-not-allowed bg-surface-2 text-ink-2')}
              onChange={(e) => patch({ fileNo: e.target.value }, 'patient.fileNo')}
            />
          </Field>
          <Field label={t('patient.age')} htmlFor="p-age">
            <Input
              id="p-age"
              value={c.patient.age}
              placeholder={t('patient.agePh')}
              onChange={(e) => patch({ age: e.target.value }, 'patient.age')}
            />
          </Field>
          <Field label={t('patient.dob')} htmlFor="p-dob">
            <Input id="p-dob" value={c.patient.dob} onChange={(e) => patch({ dob: e.target.value }, 'patient.dob')} />
          </Field>
          <Field label={t('patient.gender')}>
            <Segmented
              value={c.patient.gender}
              onChange={(v) => patch({ gender: v })}
              options={[
                { value: '', label: t('common.none') },
                { value: 'Male', label: t('patient.male') },
                { value: 'Female', label: t('patient.female') },
              ]}
            />
          </Field>
          <Field label={t('patient.doctor')} hint={t('patient.doctorHint')} htmlFor="p-doctor">
            <Input
              id="p-doctor"
              value={c.doctor}
              onChange={(e) =>
                useEditor.getState().update((d) => {
                  d.doctor = e.target.value;
                }, 'doctor')
              }
            />
          </Field>
        </div>
      </Card>

      <Card className="p-4 sm:p-5">
        <Field label={t('patient.cc')} hint={t('patient.ccHint')} htmlFor="p-cc">
          <Textarea
            ref={ccRef}
            id="p-cc"
            value={c.patient.cc}
            placeholder={t('patient.ccPh')}
            onChange={(e) => patch({ cc: e.target.value }, 'patient.cc')}
          />
        </Field>
        {ccSuggestions.length > 0 && (
          <div
            className="mt-3 flex flex-wrap gap-1.5"
            role="group"
            aria-label={t('patient.ccPick')}
            // Tapping a suggestion while typing must not take focus away from the text box (the keyboard would flicker).
            onMouseDown={(e) => {
              if (document.activeElement === ccRef.current && (e.target as HTMLElement).closest('button')) e.preventDefault();
            }}
          >
            {ccSuggestions.map((s) => {
              const on = ccHas(c.patient.cc, s.value);
              return (
                <button
                  key={s.value}
                  type="button"
                  aria-pressed={on}
                  title={on ? t('patient.ccTapRemove') : t('patient.ccTapAdd')}
                  onClick={() => toggleCc(s.value)}
                  className={cx(
                    'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium pointer-coarse:min-h-11',
                    'transition-[background-color,border-color,color] duration-150',
                    on
                      ? 'border-transparent bg-accent text-on-accent'
                      : s.learned
                        ? 'border-accent/35 bg-accent-soft text-accent-text hover:border-accent'
                        : 'border-line bg-surface text-ink-2 hover:border-accent hover:text-accent-text',
                  )}
                >
                  {on ? <Check className="size-3.5" aria-hidden /> : s.learned && <Sparkles className="size-3 opacity-70" aria-hidden />}
                  {s.value}
                </button>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
