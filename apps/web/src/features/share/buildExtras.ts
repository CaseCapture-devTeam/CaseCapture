import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useContent } from '@/features/content/store';
import { watermarkFor } from '@/features/content/access';
import { SPECIALTY_NAMES } from '@/features/portfolio/specialtyNames';
import type { ShareBuildOptions } from './build';

/**
 * The brand and free-trial line a shared page carries, the way the export gives them: the clinic's mark when the plan has branding, the trial line when the plan asks for one,
 * and the owner's switch for the treatment journey. Read at the moment of building (so a page made by "Update the shared copy" looks like the first one).
 */
/** Whether this device can lock and open questions (the account lock exists): set by `refreshAskAvailable`, read by the build. A device without it simply leaves the "Ask" button off the page. */
let askAvailable = false;
export async function refreshAskAvailable(): Promise<boolean> {
  try {
    askAvailable = !!(await (await import('@/features/team/accountLock')).accountPublicKey());
  } catch {
    askAvailable = false;
  }
  return askAvailable;
}

/** Is the signed-in dentist on a Pro plan (the licence card's plan code starts with "pro")? The server decides what it allows; this only decides what the page is built with. */
export const isProPlan = (): boolean => /^pro/i.test(useSession.getState().licence?.plan?.id ?? '');

/** Would a page built now carry the dentist's identity card? A Pro plan with branding, and a clinic name to put on it (the same conditions `shareBuildExtras` and `buildShareHtml` use). */
export function proCardWanted(): boolean {
  return isProPlan() && useSession.getState().licence?.features?.branding !== false && !!useSettings.getState().clinic?.trim();
}

export function shareBuildExtras(lang: 'en' | 'ar', journey: boolean): Pick<ShareBuildOptions, 'brand' | 'watermark' | 'journey' | 'pro'> {
  const settings = useSettings.getState();
  const features = useSession.getState().licence?.features;
  const mine = useSession.getState().user;
  return {
    brand: features?.branding === false ? undefined : { clinic: settings.clinic, logoDataUrl: settings.logoDataUrl },
    watermark: features?.watermark ? watermarkFor(useContent.getState().doc, lang) : null,
    journey,
    // A Pro dentist's links carry the dentist's identity card (clinic, specialty, city: a signal of standing for the colleague who opens it) and the "Discuss this case" button (the account lock decides whether questions can be taken: see `canTakeQuestions`).
    ...(isProPlan() && features?.branding !== false ? { pro: { ask: askAvailable, specialty: mine?.mainSpecialty && Object.hasOwn(SPECIALTY_NAMES, mine.mainSpecialty) ? SPECIALTY_NAMES[mine.mainSpecialty]! : null, city: mine?.city ?? '' } } : {}),
  };
}
