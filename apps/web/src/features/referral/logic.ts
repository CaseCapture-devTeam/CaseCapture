import { normalizePhone, type ReferralDto } from '@casecapture/shared';

/** Pure helpers for the "Invite a colleague" chip and pop-up (no React, no network). */

/** The WhatsApp link that opens a chat picker with the message filled in. */
export const whatsappShareUrl = (text: string): string => `https://wa.me/?text=${encodeURIComponent(text)}`;

/**
 * The digits a chat link needs for a typed phone number (country code first, no plus), or null when the number is not a usable one
 * (empty, or not a well-formed number). Egyptian local numbers (01x...) become 20x....
 */
export function chatDigits(phone: string | null | undefined): string | null {
  const known = phone ? normalizePhone(phone) : null;
  return known ? known.slice(1) : null;
}

/** The WhatsApp link with the message filled in: the chat with that number when it is usable, else the chat picker (same as `whatsappShareUrl`). */
export const whatsappChatUrl = (text: string, phone?: string | null): string => {
  const digits = chatDigits(phone);
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : whatsappShareUrl(text);
};

/** The link shown to the dentist. The origin is the main address (see publicAddress.ts), whichever address the dentist is on; the code is the same. */
export function inviteLink(code: string, origin: string): string {
  return `${origin.replace(/\/+$/, '')}/register?ref=${encodeURIComponent(code)}`;
}

/** Whether the invite chip shows: only when invites are on and the dentist has a code. */
export function inviteVisible(r: Pick<ReferralDto, 'enabled' | 'code'> | null): boolean {
  return !!r && r.enabled && !!r.code;
}

export const canWebShare = (): boolean => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

/** Copy text to the clipboard; false when the browser refuses (the caller then tells the dentist to copy by hand). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
