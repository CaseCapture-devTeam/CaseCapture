import { toothName } from '@/features/specialties/widgets/teeth/numbering';
import type { PagePromptReason } from './store';

/**
 * The friendly message "Tell the patient" puts into WhatsApp. It is written in the dentist's own language (the app's: the page has both languages and no longer has one of its own),
 * from the words in `patientPage.tell.*` / `patientPage.link.whatsappText`. Pure: the caller hands over the translator (`t` with `lng`), so a test needs no app.
 * It never promises a result and never prints a tooth number: the tooth is named in plain words ("upper right first molar").
 */

export type TellT = (key: string, options: Record<string, unknown>) => string;

export interface TellInput {
  /** The language of the message: the dentist's app language. */
  lang: 'ar' | 'en';
  /** The patient's link. */
  url: string;
  /** The patient's first name, only when the page shows it (the dentist's "Show the first name" switch); else null. */
  firstName: string | null;
  /** What just finished. */
  reason: PagePromptReason;
  /** The stage's title as the patient page words it (only for a finished stage). */
  stageTitle?: string;
}

const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/** The message for WhatsApp. A plain step (or a stage with no title to quote) is today's "here is your page" message. */
export function tellPatientText(input: TellInput, t: TellT): string {
  const { lang, url, firstName, reason } = input;
  const name = firstName ? t('patientPage.tell.name', { first: firstName, lng: lang }) : '';
  if (reason.kind === 'tooth') {
    const count = reason.count ?? 1;
    if (count > 1) return t('patientPage.tell.teeth', { name, count, url, lng: lang });
    // The English page words a tooth in lower case inside a sentence ("your upper right first molar").
    const tooth = lang === 'en' ? lowerFirst(toothName(reason.fdi, lang)) : toothName(reason.fdi, lang);
    return t('patientPage.tell.tooth', { name, tooth, url, lng: lang });
  }
  if (reason.kind === 'stage' && input.stageTitle?.trim()) return t('patientPage.tell.stage', { name, stage: input.stageTitle.trim(), url, lng: lang });
  return t('patientPage.link.whatsappText', { url, lng: lang });
}
