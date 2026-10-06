import { useCallback, useEffect, useMemo, useState } from 'react';
import type { WordingMap } from '@casecapture/shared';
import { getSpecialty, useEditor, useSettings } from '@/app/stores';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { cleanWhatsAppNumber } from '@casecapture/shared';
import { madeWithEnabled } from '@/features/export/madeWith';
import { contentFor, wordingFor } from './build';
import { hashOfContent } from './content';
import type { PageBrand } from './settings';
import { isLive } from './model';

/** The clinic details the page uses, as the settings are RIGHT NOW (a change to the number or the logo re-draws the dialog's list). */
export function usePageBrand(): PageBrand {
  const clinic = useSettings((s) => s.clinic);
  const doctor = useSettings((s) => s.doctor);
  const logo = useSettings((s) => s.logoDataUrl);
  const number = useSettings((s) => s.clinicWhatsApp);
  const showMadeWith = useSettings((s) => s.showMadeWith);
  const licence = useSession((s) => s.licence);
  return useMemo(() => {
    const branded = licence?.features?.branding !== false;
    return {
      clinic: branded ? clinic : '',
      doctor: branded ? doctor : '',
      logo: branded ? logo : null,
      whatsapp: cleanWhatsAppNumber(number ?? '') || null,
      madeWith: madeWithEnabled(licence, showMadeWith),
    };
  }, [clinic, doctor, logo, number, showMadeWith, licence]);
}

export type WordingState = { status: 'idle' | 'loading' | 'error'; wording: null } | { status: 'ready'; wording: WordingMap | null };

/**
 * The plain-words file of a specialty (one small download, then remembered). `enabled` false = do nothing. A failed load is `error`, never an empty
 * map: the page must not be made from unexplained chips because a download hiccuped. `retry` tries again.
 */
export function useWording(specialtyId: string | undefined, enabled: boolean): WordingState & { retry: () => void } {
  const [state, setState] = useState<WordingState>({ status: 'idle', wording: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled || !specialtyId) return;
    let live = true;
    setState((s) => (s.status === 'ready' ? s : { status: 'loading', wording: null }));
    wordingFor(specialtyId).then(
      (wording) => live && setState({ status: 'ready', wording }),
      () => live && setState({ status: 'error', wording: null }),
    );
    return () => {
      live = false;
    };
  }, [specialtyId, enabled, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}

/**
 * Has the case of the open editor changed since its patient page was last sent? False when there is no page, the owner switched the feature off, the page
 * is past its 90 days (an update would then make a new page: the dialog says so), or the words are not loaded yet.
 */
export function usePatientPageStale(): boolean {
  const c = useEditor((s) => s.c);
  const photos = useEditor((s) => s.photos);
  const on = useGlobalFeatures().patientPage;
  const page = c?.patientPage;
  const brand = usePageBrand();
  const w = useWording(c?.specialty, on && !!page);
  return useMemo(() => {
    if (!on || !c || !page || !isLive(page) || w.status !== 'ready') return false;
    return hashOfContent(contentFor(c, getSpecialty(c.specialty), w.wording, page, photos, brand)) !== page.hash;
  }, [on, c, page, photos, brand, w.status, w.wording]);
}
