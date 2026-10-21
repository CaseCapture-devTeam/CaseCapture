import type { ChatPreviewBody, ChatPreviewKind } from '@casecapture/shared';
import { authedCall } from '@/features/auth/api';

/**
 * The chat-link-preview calls (CLAUDE.md rule 7, the eighth stated exception): the READABLE words and the card picture of one link, stored for the life of the link so that a chat app can show a card.
 * `PUT /v1/share/:id/preview` and `PUT /v1/patient-pages/:id/preview`; the picture travels as base64 inside the JSON (a JPEG of about 150 KB).
 */
const base = (kind: ChatPreviewKind, id: string): string => `/${kind === 'share' ? 'share' : 'patient-pages'}/${id}/preview`;

/** Send the record. Resolves with whether the link now has a picture. Throws the usual `ApiError` (404 when the link is gone, 422 when the server refuses the shape). */
export async function putPreview(kind: ChatPreviewKind, id: string, body: ChatPreviewBody): Promise<{ hasImage: boolean }> {
  const res = await authedCall<{ ok: true; hasImage: boolean }>('PUT', base(kind, id), body);
  return { hasImage: res.hasImage === true };
}

/** Take the whole record (words and picture) away. False when the link is gone. */
export async function deletePreview(kind: ChatPreviewKind, id: string): Promise<boolean> {
  try {
    await authedCall<unknown>('DELETE', base(kind, id));
    return true;
  } catch (e) {
    if ((e as { status?: number })?.status === 404) return false;
    throw e;
  }
}
