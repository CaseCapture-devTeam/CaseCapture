import type { TFunction } from 'i18next';
import { useEditor } from '@/app/stores';
import { db } from '@/storage/db';
import { confirmDialog } from '@/ui/overlays';
import { consentCurrent, consentSignature } from './logic';

export interface EnsureAgreementOptions {
  caseId?: string;
  force?: boolean;
}

async function rememberConsent(caseId: string, value: { at: number; sig: string }): Promise<void> {
  const editor = useEditor.getState();
  if (editor.c?.id === caseId) {
    const { past, future } = editor;
    editor.update((d) => void (d.patientConsent = value));
    useEditor.setState({ past, future });
    await useEditor.getState().flush();
    return;
  }
  await db.cases.update(caseId, { patientConsent: value });
}

export async function ensureAgreement(t: TFunction, options: EnsureAgreementOptions = {}): Promise<boolean> {
  const caseId = options.caseId ?? useEditor.getState().c?.id;
  if (!caseId) return true;
  const editorCase = useEditor.getState().c;
  const c = editorCase?.id === caseId ? editorCase : await db.cases.get(caseId);
  if (!c) return true;
  const photos = await db.photos.where('caseId').equals(caseId).toArray();
  if (consentCurrent(c, photos, options.force ?? false)) return true;
  const sig = consentSignature(c, photos);
  const ok = await confirmDialog({
    title: t('agreement.title'),
    body: t('agreement.body'),
    confirmLabel: t('agreement.confirm'),
    cancelLabel: t('agreement.cancel'),
  });
  if (!ok) return false;
  await rememberConsent(caseId, { at: Date.now(), sig });
  return true;
}
