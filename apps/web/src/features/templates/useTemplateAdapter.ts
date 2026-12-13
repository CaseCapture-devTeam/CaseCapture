import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { SpecialtyDraftAdapter } from '@/features/admin/content/adapter';
import { issueMap } from '@/features/admin/content/paths';
import type { DraftSpecialty } from './convert';
import { useTemplateSession } from './session';

/**
 * The dentist's adapter for the shared specialty editor tabs: the draft is the editing session (see session.ts), which
 * saves it to the dentist's own database. Unlike the owner's, it hides photo-category ids (they are made for the dentist).
 */
export function useTemplateDraftAdapter(): SpecialtyDraftAdapter | null {
  const { i18n } = useTranslation();
  const id = useTemplateSession((s) => s.id);
  const draft = useTemplateSession((s) => s.draft);
  const issues = useTemplateSession((s) => s.issues);
  const map = useMemo(() => issueMap(issues), [issues]);
  const update = useCallback((fn: (sp: DraftSpecialty) => DraftSpecialty) => useTemplateSession.getState().edit(fn), []);
  if (!id || !draft) return null;
  return { sp: draft, base: `specialties.items.${id}`, issues: map, update, canEdit: true, language: i18n.language === 'ar' ? 'ar' : 'en', showCategoryIds: false };
}
