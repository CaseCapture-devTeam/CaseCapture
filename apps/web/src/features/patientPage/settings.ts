import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { madeWithEnabled } from '@/features/export/madeWith';
import { cleanWhatsAppNumber } from '@casecapture/shared';

/** What the patient page takes from the dentist's settings: the clinic's name, the doctor, the logo, the WhatsApp number and the "Made with" rule. */
export interface PageBrand {
  clinic: string;
  doctor: string;
  logo: string | null;
  whatsapp: string | null;
  madeWith: boolean;
}

/**
 * Read from the stores at the moment of use (the service and the dialog both need it, and a hook would not reach the service). A plan that has
 * no branding gets no clinic name, doctor or logo on the page, like the other exports; the WhatsApp number is not branding and always works.
 */
export function pageBrand(): PageBrand {
  const s = useSettings.getState();
  const licence = useSession.getState().licence;
  const branded = licence?.features?.branding !== false;
  const number = cleanWhatsAppNumber(s.clinicWhatsApp ?? '');
  return {
    clinic: branded ? s.clinic : '',
    doctor: branded ? s.doctor : '',
    logo: branded ? s.logoDataUrl : null,
    whatsapp: number || null,
    madeWith: madeWithEnabled(licence, s.showMadeWith),
  };
}
