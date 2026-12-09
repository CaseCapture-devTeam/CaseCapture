import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Check, ImagePlus, Pencil, Sparkles, UserRound, Wand2 } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { useLearning, useSuggestions } from '@/features/learning/engine';
import { listPhotos } from '@/features/cases/repo';
import { PhotoPickerDialog } from '@/features/photos/PhotoPickerDialog';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import { useGlobalFeatures } from '@/features/appconfig/store';
import type { CaseRecord, Patient, PhotoRecord } from '@/domain/types';
import { Button, Card, Field, Input, SectionTitle, Segmented, Textarea, cx } from '@/ui/primitives';
import { FieldBlock, FormFields } from '@/ui/formField';
import { toast } from '@/ui/overlays';
import { normalizePhone } from '@casecapture/shared';
import { stableOrder } from '@/ui/scrollStable';
import { isPatientLocked } from '@/domain/charge';
import { PatientLockNote, useDuplicateAsNew } from './ExportCharge';
import { ccHas, ccToggle } from './complaint';

// Reading details from a picture, a file or text: loaded only when the dentist asks for it (it brings the reader's code along).
const PatientReadDialog = lazy(() => import('./PatientReadDialog'));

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
  const [readOpen, setReadOpen] = useState(false);
  const ocrOn = useGlobalFeatures().ocr;

  const patch = (fields: Partial<Patient>, coalesce?: string) =>
    useEditor.getState().update((d) => {
      Object.assign(d.patient, fields);
    }, coalesce);

  /** The patient's WhatsApp number: stored as typed (an empty box takes the field away); a well-formed number is tidied when the dentist leaves the box. */
  const setPhone = (v: string, coalesce?: string) =>
    useEditor.getState().update((d) => {
      if (v) d.patient.phone = v;
      else delete d.patient.phone;
    }, coalesce);
  const tidyPhone = () => {
    const typed = useEditor.getState().c?.patient.phone ?? '';
    const known = normalizePhone(typed);
    if (known && known !== typed) setPhone(known);
  };

  /**
   * The case's pictures made ready to read: pictures that are still small previews (restored from Google Drive) are completed first,
   * so the text is read from the real image. Rejects with the reason a picture could not be completed (offline, ...).
   */
  const loadPhotos = async (ids: string[]): Promise<PhotoRecord[]> => {
    await ensureFullPhotos(c.id, { photoIds: ids });
    const complete = new Map((await listPhotos(c.id)).map((p) => [p.id, p]));
    void useEditor.getState().refreshPhotos();
    return ids.map((id) => complete.get(id)).filter((p): p is PhotoRecord => !!p);
  };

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

  // PROTOTYPE (simple screens): the tab says "Patient"; the essentials come first (name, age, gender, complaint) and the rest folds under "More details"
  const simple = !!readDiagnoseProto();
  const [allCc, setAllCc] = useState(false);
  const fileField = (
    <FieldBlock label={t('patient.fileNo')} htmlFor="p-file">
      <Input
        id="p-file"
        data-patient-field
        value={c.patient.fileNo}
        readOnly={locked}
        aria-readonly={locked || undefined}
        className={cx(locked && 'cursor-not-allowed bg-surface-2 text-ink-2')}
        onChange={(e) => patch({ fileNo: e.target.value }, 'patient.fileNo')}
      />
    </FieldBlock>
  );
  const phoneField = (
    <FieldBlock label={t('patient.phone')} hint={t('patient.phoneHint')} htmlFor="p-phone">
      <Input id="p-phone" data-patient-field type="tel" inputMode="tel" dir="ltr" autoComplete="off" value={c.patient.phone ?? ''} onChange={(e) => setPhone(e.target.value, 'patient.phone')} onBlur={tidyPhone} />
    </FieldBlock>
  );
  const dobField = (
    <FieldBlock label={t('patient.dob')} htmlFor="p-dob">
      <Input id="p-dob" value={c.patient.dob} onChange={(e) => patch({ dob: e.target.value }, 'patient.dob')} />
    </FieldBlock>
  );
  const doctorField = (
    <FieldBlock label={t('patient.doctor')} hint={t('patient.doctorHint')} htmlFor="p-doctor">
      <Input
        id="p-doctor"
        value={c.doctor}
        onChange={(e) =>
          useEditor.getState().update((d) => {
            d.doctor = e.target.value;
          }, 'doctor')
        }
      />
    </FieldBlock>
  );

  return (
    <div className="flex flex-col gap-6">
      {!simple && <SectionTitle title={t('steps.patient')} subtitle={t('patient.subtitle')} />}

      {ocrOn && simple && (
        <div className="-mb-2 flex justify-end">
          <Button variant="ghost" size="sm" icon={<Wand2 className="size-4" />} onClick={() => setReadOpen(true)} className="pointer-coarse:min-h-11">
            {pt('Fill from a photo or file', 'تعبئة من صورة أو ملف')}
          </Button>
        </div>
      )}
      {ocrOn && !simple && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-accent/30 bg-accent-soft px-4 py-3">
          <div className="min-w-0 flex-1 basis-60">
            <div className="text-[14px] font-bold text-ink">{t('patientRead.bannerTitle')}</div>
            <p className="text-[12.5px] text-ink-2">{t('patientRead.bannerHint')}</p>
          </div>
          <Button variant="secondary" icon={<Wand2 className="size-4" />} onClick={() => setReadOpen(true)} className="min-h-11">
            {t('patientRead.button')}
          </Button>
        </div>
      )}

      {locked && <PatientLockNote onDuplicate={() => void duplicateAsNew(c.id)} />}

      <Card className="p-4 sm:p-5">
        <FormFields>
          <FieldBlock wide label={t('patient.name')} htmlFor="p-name">
          <div className="flex items-start gap-3">
            {/* PROTOTYPE: with no photos yet the cover picture box is only a dead end ("Add photos first"), so it waits until there are photos */}
            {!(simple && photos.length === 0) && <HeroBox c={c} photos={photos} />}
            <div className="min-w-0 flex-1">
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
            </div>
          </div>
          </FieldBlock>
          {!simple && fileField}
          {!simple && phoneField}
          <FieldBlock label={t('patient.age')} htmlFor="p-age">
            <Input
              id="p-age"
              value={c.patient.age}
              placeholder={t('patient.agePh')}
              onChange={(e) => patch({ age: e.target.value }, 'patient.age')}
            />
          </FieldBlock>
          {!simple && dobField}
          <FieldBlock label={t('patient.gender')}>
            <Segmented
              value={c.patient.gender}
              onChange={(v) => patch({ gender: v })}
              options={[
                { value: '', label: t('common.none') },
                { value: 'Male', label: t('patient.male') },
                { value: 'Female', label: t('patient.female') },
              ]}
            />
          </FieldBlock>
          {!simple && doctorField}
        </FormFields>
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
            {(simple && !allCc ? ccSuggestions.slice(0, 4) : ccSuggestions).map((s) => {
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
            {simple && ccSuggestions.length > 4 && (
              <button type="button" onClick={() => setAllCc((v) => !v)} className="inline-flex min-h-9 items-center rounded-full px-3 text-[13px] font-semibold text-accent-text pointer-coarse:min-h-11">
                {allCc ? pt('Show fewer', 'عرض أقل') : pt(`Show ${ccSuggestions.length - 4} more`, `عرض ${ccSuggestions.length - 4} أخرى`)}
              </button>
            )}
          </div>
        )}
      </Card>
      {simple && (
        <details className="rounded-[var(--radius)] border border-line bg-surface p-4" data-patient-more>
          <summary className="min-h-11 cursor-pointer py-2.5 text-[14px] font-semibold text-ink-2">{pt('More details (optional)', 'بيانات أخرى (اختياري)')}</summary>
          <div className="mt-2">
            <FormFields>
              {fileField}
              {phoneField}
              {dobField}
              {doctorField}
            </FormFields>
          </div>
        </details>
      )}
      {readOpen && (
        <Suspense fallback={null}>
          <PatientReadDialog open onClose={() => setReadOpen(false)} loadPhotos={loadPhotos} />
        </Suspense>
      )}
    </div>
  );
}

/**
 * The picture shown beside the patient's name on the cover. Tap it to choose one of the case's photos (or none). It is not part of
 * who the patient is, so it stays changeable when the name and file number are locked. Without photos it sends the dentist to the
 * Photos step.
 */
function HeroBox({ c, photos }: { c: CaseRecord; photos: PhotoRecord[] }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const sp = getSpecialty(c.specialty);
  const cats = useMemo(() => photoCategoriesFor(sp), [sp]);
  const hero = c.heroId ? photos.find((p) => p.id === c.heroId) : undefined;
  const none = photos.length === 0;

  const choose = (ids: string[]) =>
    useEditor.getState().update((d) => {
      d.heroId = ids[0] ?? null;
    });

  const boxCls = 'relative grid size-20 shrink-0 place-items-center overflow-hidden rounded-xl text-center';
  let box;
  if (none) {
    box = (
      <button
        type="button"
        onClick={() => nav(`/cases/${c.id}/photos`)}
        aria-label={t('patient.heroNoPhotosAria')}
        className={cx(boxCls, 'border-2 border-dashed border-line-strong bg-surface-2 px-1.5 text-ink-3 transition-colors duration-150 hover:border-accent hover:text-accent-text')}
      >
        <span className="flex flex-col items-center gap-1 text-[11px] font-semibold leading-tight">
          <ImagePlus className="size-5" aria-hidden />
          {t('patient.heroNoPhotos')}
        </span>
      </button>
    );
  } else if (hero) {
    box = (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('patient.heroChangeAria', { name: hero.name })}
        className={cx(boxCls, 'border border-line bg-surface-2 transition-shadow duration-150 hover:ring-2 hover:ring-accent/40')}
      >
        <img data-patient-photo src={thumbUrl(hero)} alt="" draggable={false} className="size-full object-cover" />
        <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-rail/80 py-0.5 text-[11px] font-semibold text-white" aria-hidden>
          <Pencil className="size-3" />
          {t('patient.heroChange')}
        </span>
      </button>
    );
  } else {
    box = (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('patient.heroAddAria')}
        className={cx(boxCls, 'border-2 border-dashed border-line-strong bg-surface-2 px-1.5 text-ink-3 transition-colors duration-150 hover:border-accent hover:bg-accent-soft/40 hover:text-accent-text')}
      >
        <span className="flex flex-col items-center gap-1 text-[11px] font-semibold leading-tight">
          <UserRound className="size-5" aria-hidden />
          {t('patient.heroAdd')}
        </span>
      </button>
    );
  }

  return (
    <div className="flex w-20 shrink-0 flex-col items-center gap-1">
      {box}
      <span className="text-center text-[11.5px] leading-tight text-ink-3">{t('patient.hero')}</span>
      <PhotoPickerDialog
        open={open}
        onClose={() => setOpen(false)}
        photos={photos}
        cats={cats}
        mode="single"
        selected={hero ? [hero.id] : []}
        onApply={choose}
        title={t('photoPicker.heroTitle')}
        hint={t('photoPicker.heroHint')}
      />
    </div>
  );
}
