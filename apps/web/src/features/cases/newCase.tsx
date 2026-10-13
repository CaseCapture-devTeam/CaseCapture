import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { ArrowRight, Copy, FilePlus2, SlidersHorizontal } from 'lucide-react';
import { db } from '@/storage/db';
import { Dialog, toast } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import { allSpecialties, getSpecialty, noteSpecialtyUsed, useSettings, useSpecialties } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { allowCreate, duplicateGated, markCountedOnCreate } from '@/features/sync/gate';
import { trackCaseCreated } from '@/features/sync/caseEvents';
import { useContent } from '@/features/content/store';
import { newCaseOutput, planCodeOf } from '@/features/content/access';
import { useSession } from '@/features/auth/session';
import { dotted, pickDoctorName } from '@/lib/text';
import { blankCase, DEFAULT_OUTPUT, saveCase } from './repo';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { standardSpecialty } from '@/features/content/merge';
import { useTemplatesAccess } from '@/features/templates/access';
import { isOwnTemplateId, templatesRoute } from '@/features/templates/links';
import { isSample } from '@/features/sample/flag';
import { hasSample } from '@/features/sample/recipes';
import { SampleLink } from '@/features/sample/SampleLink';

export const useNewCase = create<{ open: boolean; show: () => void; hide: () => void }>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}));

/**
 * Create a case for a specialty with the user's defaults; returns its id, or null when the licence has no room for
 * another case (only when cases are counted on creation — the "out of cases" dialog is then showing).
 */
export async function createCase(specialtyId: string): Promise<string | null> {
  if (!(await allowCreate())) return null;
  const sp = getSpecialty(specialtyId);
  const s = useSettings.getState();
  // Remember the last output settings used for this specialty.
  const last = await db.cases
    .where('specialty')
    .equals(specialtyId)
    .filter((c) => !c.deletedAt && !isSample(c))
    .reverse()
    .sortBy('updatedAt');
  const prev = last[0];
  const c = blankCase(sp, {
    // The name in Settings, else the name on the dentist's account, so "Presented by" is never blank for a signed-in dentist.
    doctor: pickDoctorName(s.doctor, useSession.getState().user?.name),
    // A specialty used before starts from the dentist's last choices; otherwise from the owner's export defaults (as far as the plan allows).
    output: prev
      ? { ...prev.output }
      : {
          ...DEFAULT_OUTPUT,
          ...newCaseOutput(useContent.getState().doc, planCodeOf(useSession.getState().licence)),
          formats: s.defaultFormats,
        },
    notes: prev?.notes,
  });
  await saveCase(c);
  await markCountedOnCreate(c.id);
  void trackCaseCreated(c);
  noteSpecialtyUsed(specialtyId);
  return c.id;
}

async function findSimilar(specialtyId: string): Promise<CaseRecord | null> {
  const list = await db.cases
    .where('specialty')
    .equals(specialtyId)
    .filter((c) => !c.deletedAt && !isSample(c) && c.plan.some((r) => r.values.length > 0))
    .toArray();
  list.sort((a, b) => b.updatedAt - a.updatedAt);
  return list[0] ?? null;
}

export function NewCaseDialog() {
  const { t, i18n } = useTranslation();
  const open = useNewCase((s) => s.open);
  const hide = useNewCase((s) => s.hide);
  const nav = useNavigate();
  const recent = useSettings((s) => s.recentSpecialties);
  useSpecialties((s) => s.custom);
  const [similar, setSimilar] = useState<{ sp: string; c: CaseRecord } | null>(null);
  const [busy, setBusy] = useState(false);
  // "See a sample case first": the same list of specialties, but each opens that specialty's made-up case instead of a new one.
  const [sampleMode, setSampleMode] = useState(false);
  const ar = i18n.language === 'ar';
  const canCustomise = useTemplatesAccess().allowed;
  const doc = useContent((s) => s.doc);

  const list = allSpecialties();
  const ordered = [...list].sort((a, b) => {
    const ia = recent.indexOf(a.id),
      ib = recent.indexOf(b.id);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

  const go = (id: string) => {
    hide();
    setSimilar(null);
    setSampleMode(false);
    nav(`/cases/${id}/photos`);
  };
  /** Go to a new case; with no id (blocked by the licence) just close the picker so the upgrade dialog is clear. */
  const finishNew = async (id: string | null) => {
    if (id) go(id);
    else {
      hide();
      setSimilar(null);
    }
  };
  const pick = async (spId: string) => {
    if (sampleMode) {
      setBusy(true);
      try {
        const { openSample } = await import('@/features/sample/install');
        go(await openSample(spId, ar ? 'ar' : 'en'));
      } catch (e) {
        console.error(e);
        toast(t('sample.card.failed'), { tone: 'error' });
      } finally {
        setBusy(false);
      }
      return;
    }
    const sim = await findSimilar(spId);
    if (sim) return setSimilar({ sp: spId, c: sim });
    setBusy(true);
    await finishNew(await createCase(spId));
    setBusy(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          hide();
          setSimilar(null);
          setSampleMode(false);
        }
      }}
      title={similar ? t('specialtyPicker.similar') : sampleMode ? t('sample.newCase.pickTitle') : t('specialtyPicker.title')}
      description={
        similar
          ? t('specialtyPicker.similarHint', { name: similar.c.patient.name || getSpecialty(similar.sp).name })
          : sampleMode
            ? t('sample.newCase.pickBody')
            : t('specialtyPicker.subtitle')
      }
      size={similar ? 'sm' : 'lg'}
    >
      {similar ? (
        <div className="grid gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const id = await duplicateGated(similar.c.id, true);
              if (id) noteSpecialtyUsed(similar.sp);
              setBusy(false);
              await finishNew(id);
            }}
            className="flex items-center gap-3 rounded-xl border border-accent/40 bg-accent-soft p-4 text-start transition-colors hover:border-accent"
          >
            <Copy className="size-5 text-accent-text" />
            <span className="flex-1">
              <span className="block font-semibold text-ink">{t('specialtyPicker.similar')}</span>
              <span className="block text-[13px] text-ink-3">
                {dotted(similar.c.patient.name || '—', similar.c.casetype)}
              </span>
            </span>
            <ArrowRight className="size-4 text-accent-text rtl:rotate-180" />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await finishNew(await createCase(similar.sp));
              setBusy(false);
            }}
            className="flex items-center gap-3 rounded-xl border border-line p-4 text-start transition-colors hover:border-line-strong hover:bg-surface-2"
          >
            <FilePlus2 className="size-5 text-ink-3" />
            <span className="flex-1 font-semibold text-ink">{t('specialtyPicker.blank')}</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 pt-1 sm:grid-cols-3 lg:grid-cols-4">
          {ordered.filter((sp) => !sampleMode || hasSample(sp.id)).map((sp) => {
            const label = ar ? sp.nameAr : sp.name;
            return (
              <div key={sp.id} className="relative">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void pick(sp.id)}
                  className={cx(
                    'group flex h-full w-full flex-col items-start gap-2 rounded-2xl border border-line bg-surface p-3.5 text-start',
                    'transition-[border-color,background-color,transform] duration-150 hover:-translate-y-0.5 hover:border-accent/60 hover:bg-accent-soft/40',
                  )}
                >
                  <SpecialtyIcon id={sp.id} emoji={sp.icon} />
                  <span className="text-[14.5px] font-bold leading-tight text-ink">{label}</span>
                  <span className="text-[12px] leading-snug text-ink-3">{ar ? sp.descAr : sp.desc}</span>
                </button>
                {!sampleMode && canCustomise && (standardSpecialty(sp.id, doc) || isOwnTemplateId(sp.id)) && (
                  <button
                    type="button"
                    onClick={() => {
                      hide();
                      nav(templatesRoute(sp.id));
                    }}
                    aria-label={t('specialtyTemplates.customiseThisNamed', { name: label })}
                    title={t('specialtyTemplates.customiseThis')}
                    className="absolute end-1.5 top-1.5 grid size-9 place-items-center rounded-lg text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink pointer-coarse:size-11"
                  >
                    <SlidersHorizontal className="size-4" aria-hidden />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!similar && (sampleMode ? <SampleLink back onClick={() => setSampleMode(false)} /> : <SampleLink onClick={() => setSampleMode(true)} />)}
    </Dialog>
  );
}
