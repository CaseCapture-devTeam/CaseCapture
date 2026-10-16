import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useContent } from '@/features/content/store';
import { watermarkFor } from '@/features/content/access';
import type { ShareBuildOptions } from './build';

/**
 * The brand and free-trial line a shared page carries, the way the export gives them: the clinic's mark when the plan has branding, the trial line when the plan asks for one,
 * and the owner's switch for the treatment journey. Read at the moment of building (so a page made by "Update the shared copy" looks like the first one).
 */
export function shareBuildExtras(lang: 'en' | 'ar', journey: boolean): Pick<ShareBuildOptions, 'brand' | 'watermark' | 'journey'> {
  const settings = useSettings.getState();
  const features = useSession.getState().licence?.features;
  return {
    brand: features?.branding === false ? undefined : { clinic: settings.clinic, logoDataUrl: settings.logoDataUrl },
    watermark: features?.watermark ? watermarkFor(useContent.getState().doc, lang) : null,
    journey,
  };
}
