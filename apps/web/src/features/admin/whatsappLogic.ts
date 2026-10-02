import { WHATSAPP_TEMPLATE_MAX, renderWhatsappTemplate, unknownVariables, whatsappUrl, type WhatsappVars } from '@casecapture/shared';

/** Pure helpers of the WhatsApp lists tab (no React). */

/** WhatsApp lists show phone numbers: they need the messaging permission AND the one that shows phone numbers on the Users page. */
export const canUseWhatsapp = (permissions: readonly string[] | undefined): boolean => !!permissions && permissions.includes('messaging.send') && permissions.includes('users.view');

export interface Template {
  templateEn: string;
  templateAr: string;
  language: 'en' | 'ar';
}

/** The message for one dentist: the list's template in the list's language, with that dentist's own values in. */
export const whatsappMessage = (template: Template, vars: WhatsappVars): string => renderWhatsappTemplate(template.language === 'ar' ? template.templateAr : template.templateEn, vars);

/** The wa.me address that opens the chat with the message already typed (Arabic text and links are percent-encoded). */
export const whatsappHref = (phone: string, message: string): string => whatsappUrl(phone, message);

export interface TemplateProblems {
  /** Variables that do not exist, per language. */
  unknown: { en: string[]; ar: string[] };
  empty: ('en' | 'ar')[];
  tooLong: ('en' | 'ar')[];
}

export function templateProblems(t: Pick<Template, 'templateEn' | 'templateAr'>): TemplateProblems {
  const text = (l: 'en' | 'ar') => (l === 'en' ? t.templateEn : t.templateAr);
  return {
    unknown: { en: unknownVariables(t.templateEn), ar: unknownVariables(t.templateAr) },
    empty: (['en', 'ar'] as const).filter((l) => text(l).trim().length === 0),
    tooLong: (['en', 'ar'] as const).filter((l) => text(l).length > WHATSAPP_TEMPLATE_MAX),
  };
}

export function templateIsValid(t: Pick<Template, 'templateEn' | 'templateAr'>): boolean {
  const p = templateProblems(t);
  return p.unknown.en.length + p.unknown.ar.length + p.empty.length + p.tooLong.length === 0;
}

/** Put `{{variable}}` into a text at the cursor (or at the end), returning the new text and where the cursor goes. */
export function insertVariable(text: string, variable: string, selection?: { start: number; end: number } | null): { text: string; cursor: number } {
  const token = `{{${variable}}}`;
  const start = selection ? Math.min(selection.start, text.length) : text.length;
  const end = selection ? Math.min(selection.end, text.length) : text.length;
  return { text: text.slice(0, start) + token + text.slice(end), cursor: start + token.length };
}

/** `?list=<id>` of the WhatsApp tab: a stored segment id, or an Insights opportunity id (the Insights page links with those). */
export const whatsappListLink = (segment: string): string => `/admin/messaging?tab=whatsapp&list=${encodeURIComponent(segment)}`;

/** True when the same text is saved already (the Save button stays off). */
export const sameTemplate = (a: Template, b: Template): boolean => a.templateEn === b.templateEn && a.templateAr === b.templateAr && a.language === b.language;
