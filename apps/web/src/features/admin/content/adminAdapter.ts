import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { isLastEnabled } from './docOps';
import { useEditor } from './editorStore';
import { issueMap } from './paths';
import type { SpecialtyDraftAdapter } from './adapter';

/** The Owner Console's adapter: the draft is the console editor store's document, edited and autosaved there. */
export function useAdminDraftAdapter(id: string): SpecialtyDraftAdapter | null {
  const { i18n } = useTranslation();
  const doc = useEditor((s) => s.doc);
  const issues = useEditor((s) => s.issues);
  const editSpecialty = useEditor((s) => s.editSpecialty);
  const map = useMemo(() => issueMap(issues), [issues]);
  const update = useCallback((fn: Parameters<typeof editSpecialty>[1]) => editSpecialty(id, fn), [editSpecialty, id]);
  const sp = doc?.specialties.items[id];
  if (!sp || !doc) return null;
  return { sp, base: `specialties.items.${id}`, issues: map, update, canEdit: true, language: i18n.language === 'ar' ? 'ar' : 'en', lastEnabled: isLastEnabled(doc, id) };
}
