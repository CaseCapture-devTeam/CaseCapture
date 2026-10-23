import type { ChatPreviewBody, ChatPreviewKind } from '@casecapture/shared';
import type { CasePreviewPhoto, CaseRecord, PhotoRecord } from '@/domain/types';
import { useEditor, useSettings } from '@/app/stores';
import { getCase, listPhotos, saveCase } from '@/features/cases/repo';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import type { Specialty } from '@/features/specialties/catalog';
import { putPreview } from './api';
import { cardOf, parsePreviewPhoto, previewLangOf, previewWords, usablePreviewPhoto } from './model';
import { blobToBase64, renderPreviewJpeg } from './render';

/**
 * Keep the case's chat-link-preview choice (the teeth-only photo and the patient's agreement) on the case and save it NOW. It is a decision, not an edit: it does not count as a change the dentist could undo.
 * With the case open in the editor the editor's copy is changed (so the open screen shows it); otherwise the saved case is. `null` takes the choice away (no photo: the branded card).
 */
export async function commitPreviewPhoto(caseId: string, choice: CasePreviewPhoto | null): Promise<void> {
  const editor = useEditor.getState();
  if (editor.c?.id === caseId) {
    const { past, future } = editor;
    editor.update((d) => {
      if (choice) d.previewPhoto = choice;
      else delete d.previewPhoto;
    }, undefined, { auto: true });
    useEditor.setState({ past, future });
    await useEditor.getState().flush();
    return;
  }
  const row = await getCase(caseId);
  if (!row) return;
  if (choice) row.previewPhoto = choice;
  else delete row.previewPhoto;
  await saveCase(row, { auto: true });
}

export interface SendPreview {
  kind: ChatPreviewKind;
  /** The link's id (a share link's, or a patient page's). */
  id: string;
  c: CaseRecord;
  sp: Specialty;
  /** The dentist's own switch for THIS link: the patient's first name goes into the words only when it is on. */
  showName: boolean;
  /** The photos of the case, when the caller has them already. */
  photos?: readonly PhotoRecord[];
  /** The choice to use instead of the one saved on the case (the dialog sends it before it is saved). `null` = no photo. */
  choice?: CasePreviewPhoto | null;
}

export type SendPreviewResult = 'sent' | 'failed' | 'gone';

/**
 * Send the link's chat-preview record: the words (built here, never anything but the dentist's own words, the case type and, when the dentist switched it on, the patient's FIRST name) and the card picture (drawn here:
 * the teeth-only photo only if the dentist picked it and the patient agreed, else a branded card with no photo). Best effort by design: the link is made or updated either way, so this never throws; a failure (offline,
 * an older server) is tried again with the link's next update. A choice that no longer names a usable intra-oral photo is dropped from the case and the card is sent without a photo.
 */
export async function sendPreview(o: SendPreview): Promise<SendPreviewResult> {
  try {
    const lang = previewLangOf(o.kind, o.c);
    const words = previewWords(o.c, o.sp, { kind: o.kind, showName: o.showName, settingsDoctor: useSettings.getState().doctor ?? '' });
    const base = o.choice === undefined ? o.c : { ...o.c, previewPhoto: o.choice ?? undefined };
    let photos = o.photos ?? (await listPhotos(o.c.id));
    let chosen = usablePreviewPhoto(base, o.sp, photos);
    if (chosen?.pending) {
      // restored from Google Drive with only the small picture: fetch the full one if it can be had (the card is drawn from the full picture)
      await ensureFullPhotos(o.c.id, { photoIds: [chosen.id] }).catch(() => undefined);
      photos = await listPhotos(o.c.id);
      chosen = usablePreviewPhoto(base, o.sp, photos);
    }
    // a saved choice that no longer holds (the photo was deleted, moved out of the intra-oral group, or the agreement is not on record) is taken off the case
    if (o.choice === undefined && o.c.previewPhoto && !chosen) await commitPreviewPhoto(o.c.id, null).catch(() => undefined);

    let image: string | undefined;
    try {
      const drawn = await renderPreviewJpeg({ words, kind: o.kind, lang, card: cardOf(o.sp), photo: chosen?.blob ?? null });
      image = await blobToBase64(drawn.blob);
    } catch {
      image = undefined; // no canvas here: the words go alone and the picture the link already has (or the ready-made card) stays
    }
    const body: ChatPreviewBody = { title: words.title, description: words.description, ribbon: words.ribbon, by: words.by, lang, card: cardOf(o.sp), ...(image !== undefined ? { image } : {}) };
    await putPreview(o.kind, o.id, body);
    return 'sent';
  } catch (e) {
    return (e as { status?: number })?.status === 404 ? 'gone' : 'failed';
  }
}

export { parsePreviewPhoto };
