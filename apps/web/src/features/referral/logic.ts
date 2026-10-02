import type { ReferralDto } from '@casecapture/shared';

/** Pure helpers for the "Invite a colleague" card (no React, no network). */

/** The WhatsApp link that opens a chat picker with the message filled in. */
export const whatsappShareUrl = (text: string): string => `https://wa.me/?text=${encodeURIComponent(text)}`;

/** The link shown to the dentist. The app's own address is used so it also works on preview sites; the code is the same. */
export function inviteLink(code: string, origin: string): string {
  return `${origin.replace(/\/+$/, '')}/register?ref=${encodeURIComponent(code)}`;
}

/** What the dentist can still do with the card: show it, or nothing when invites are off or there is no code. */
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
