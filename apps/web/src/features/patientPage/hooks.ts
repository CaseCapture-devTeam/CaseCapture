import { useCallback, useEffect, useMemo, useState } from 'react';
import { getSpecialty, useEditor, useSettings } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { cleanWhatsAppNumber } from '@casecapture/shared';
import { madeWithEnabled } from '@/features/export/madeWith';
import { contentFor, loadWordingOf, specialtiesOf } from './build';
import type { PageWording } from './wording';
import { useLeadRoster } from '@/features/team/useLeadRoster';
import { hashOfContent, type PageContent } from './content';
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

export type WordingState = { status: 'idle' | 'loading' | 'error'; wording: null } | { status: 'ready'; wording: PageWording };

/**
 * The plain wording of every specialty the case draws on (its own and those of its added stages: small downloads, then remembered). `enabled` false = do nothing. A failed load is `error`, never an empty
 * map: the page must not be made from unexplained chips because a download hiccuped. `retry` tries again.
 */
export function useWording(c: Pick<CaseRecord, 'specialty' | 'journey'> | null | undefined, enabled: boolean): WordingState & { retry: () => void } {
  const [state, setState] = useState<WordingState>({ status: 'idle', wording: null });
  const [attempt, setAttempt] = useState(0);
  // One text for "which specialties", so the words are loaded again only when that changes (a stage added from another specialty).
  const specialties = c ? specialtiesOf(c).join('|') : '';
  useEffect(() => {
    if (!enabled || !specialties) return;
    let live = true;
    setState({ status: 'loading', wording: null });
    loadWordingOf(specialties.split('|')[0]!, specialties.split('|')).then(
      (wording) => live && setState({ status: 'ready', wording }),
      () => live && setState({ status: 'error', wording: null }),
    );
    return () => {
      live = false;
    };
  }, [specialties, enabled, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}

/**
 * What the patient page of the open editor's case says right now (the words the next update would send), or null when there is no live page, the owner
 * switched the feature off, or the words are not loaded yet.
 */
export function useLivePageContent(): PageContent | null {
  const c = useEditor((s) => s.c);
  const photos = useEditor((s) => s.photos);
  const on = useGlobalFeatures().patientPage;
  const page = c?.patientPage;
  const brand = usePageBrand();
  const w = useWording(c, on && !!page);
  // The people of a shared case (this device's own roster), only worked out for a page that shows the team.
  const roster = useLeadRoster(page?.team === true ? c?.team : undefined);
  return useMemo(() => {
    if (!on || !c || !page || !isLive(page) || w.status !== 'ready') return null;
    return contentFor(c, getSpecialty(c.specialty), w.wording, { ...page, showSpecialists: page.specialists === true, showTeam: page.team === true, roster }, photos, brand);
  }, [on, c, page, photos, brand, w.status, w.wording, roster]);
}

/**
 * Has the case of the open editor changed since its patient page was last sent? False when there is no page, the owner switched the feature off, the page
 * is past its 90 days (an update would then make a new page: the dialog says so), or the words are not loaded yet.
 */
export function usePatientPageStale(): boolean {
  const page = useEditor((s) => s.c?.patientPage);
  const content = useLivePageContent();
  return useMemo(() => !!page && !!content && hashOfContent(content) !== page.hash, [page, content]);
}
