import { CTA_KINDS, isSafeHttpsUrl, type AnnouncementDto, type CtaKind, type LocalizedText } from '@casecapture/shared';
import { z } from 'zod';

/** Pure rules of the in-app messages (banner, pop-up, call to action). No React, no storage: easy to test. */

/** The text in the reader's language; the other language when that one is empty. */
export const pickText = (text: LocalizedText, lang: string): string => (lang === 'ar' ? text.ar || text.en : text.en || text.ar);

/** Newest first (by when the dentist got it), ties by id so the order never flickers. */
export function newestFirst(list: readonly AnnouncementDto[]): AnnouncementDto[] {
  return [...list].sort((a, b) => b.deliveredAt - a.deliveredAt || a.id.localeCompare(b.id));
}

/** The banner to show: the newest banner the dentist has not dismissed. One at a time. */
export function pickBanner(items: readonly AnnouncementDto[], dismissed: ReadonlySet<string>): AnnouncementDto | null {
  return newestFirst(items).find((a) => a.display === 'banner' && !dismissed.has(a.id)) ?? null;
}

/** The pop-up to show: the newest one that has never been shown on this device and was not dismissed. */
export function pickPopup(items: readonly AnnouncementDto[], shown: ReadonlySet<string>, dismissed: ReadonlySet<string>): AnnouncementDto | null {
  return newestFirst(items).find((a) => a.display === 'popup' && !shown.has(a.id) && !dismissed.has(a.id)) ?? null;
}

export interface Cta {
  kind: CtaKind;
  /** The owner's own label in the reader's language, or null to use the app's default wording for this kind. */
  label: string | null;
  /** Only for kind 'link', and only when it is a plain https address. */
  url: string | null;
}

/**
 * The button of a message, or null when it has none or cannot work: a link must be https (nothing else is ever opened),
 * and "invite" needs the invite feature to be switched on for this dentist.
 */
export function ctaOf(a: Pick<AnnouncementDto, 'cta'>, lang: string, opts: { canInvite: boolean }): Cta | null {
  const cta = a.cta;
  if (!cta) return null;
  if (cta.kind === 'link' && !(cta.url && isSafeHttpsUrl(cta.url))) return null;
  if (cta.kind === 'invite' && !opts.canInvite) return null;
  return { kind: cta.kind, label: cta.label ? pickText(cta.label, lang).trim() || null : null, url: cta.kind === 'link' ? (cta.url ?? null) : null };
}

const localizedTextSchema = z.object({ en: z.string(), ar: z.string() });

const announcementCtaSchema = z.object({
  kind: z.enum(CTA_KINDS),
  label: localizedTextSchema.optional(),
  url: z.string().optional(),
});

/** A message read from storage or from the server: anything that is not a well-formed announcement is dropped (never trusted). */
export function parseAnnouncements(raw: unknown): AnnouncementDto[] {
  if (!Array.isArray(raw)) return [];
  const out: AnnouncementDto[] = [];
  for (const r of raw) {
    if (typeof r !== 'object' || r === null) continue;
    const a = r as Partial<AnnouncementDto>;
    const text = (v: unknown): v is LocalizedText => typeof v === 'object' && v !== null && typeof (v as LocalizedText).en === 'string' && typeof (v as LocalizedText).ar === 'string';
    if (typeof a.id !== 'string' || (a.display !== 'banner' && a.display !== 'popup') || !text(a.title) || !text(a.body) || typeof a.deliveredAt !== 'number') continue;
    const cta = a.cta && typeof a.cta === 'object' ? announcementCtaSchema.safeParse(a.cta).data ?? null : null;
    out.push({
      id: a.id,
      display: a.display,
      title: a.title,
      body: a.body,
      cta,
      dismissible: a.dismissible !== false,
      gift: a.gift && typeof a.gift.credits === 'number' ? { credits: a.gift.credits } : null,
      deliveredAt: a.deliveredAt,
    });
  }
  return out;
}

/** Keep a list short: the last `max` entries. */
export const keepLast = <T,>(list: readonly T[], max: number): T[] => (list.length > max ? list.slice(list.length - max) : [...list]);
