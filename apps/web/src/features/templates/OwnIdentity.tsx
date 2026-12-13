import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ContentIcon } from '@casecapture/shared';
import { Card } from '@/ui/primitives';
import { IconPicker } from '@/features/admin/content/SpecialtyTabs';
import { TextField } from '@/features/admin/content/ui';
import { issueMap } from '@/features/admin/content/paths';
import { OWN_NAME_MAX } from './convert';
import { useTemplateSession } from './session';

/**
 * "Name & icon" of a dentist's OWN template (a customised standard specialty keeps the owner's name and icon, so it has no such block).
 * The name is shown as typed in both languages unless an Arabic name is given. Edits go through the editing session like every other change
 * (autosaved, undoable); a name that breaks a rule waits on screen and blocks saving until it is fixed.
 */
export function OwnIdentity() {
  const { t } = useTranslation();
  const id = useTemplateSession((s) => s.id);
  const draft = useTemplateSession((s) => s.draft);
  const issues = useTemplateSession((s) => s.issues);
  const map = useMemo(() => issueMap(issues), [issues]);
  if (!id || !draft) return null;
  const base = `specialties.items.${id}`;
  const edit = useTemplateSession.getState().edit;
  return (
    <Card as="section" className="flex flex-col gap-4 p-4 sm:p-5">
      <div>
        <h3 className="text-[15px] font-bold text-ink">{t('specialtyTemplates.identity.title')}</h3>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-3">{t('specialtyTemplates.identity.hint')}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id="own-name-en"
          label={t('specialtyTemplates.identity.name')}
          value={draft.name.en}
          onChange={(v) => edit((d) => ({ ...d, name: { ...d.name, en: v } }))}
          path={`${base}.name.en`}
          issues={map}
          maxLen={OWN_NAME_MAX}
        />
        <TextField
          id="own-name-ar"
          label={t('specialtyTemplates.identity.nameAr')}
          value={draft.name.ar}
          onChange={(v) => edit((d) => ({ ...d, name: { ...d.name, ar: v } }))}
          path={`${base}.name.ar`}
          issues={map}
          maxLen={OWN_NAME_MAX}
          dir="rtl"
          hint={t('specialtyTemplates.identity.nameArHint')}
        />
      </div>
      <IconPicker value={draft.icon as ContentIcon} onChange={(icon) => edit((d) => ({ ...d, icon }))} path={`${base}.icon`} />
    </Card>
  );
}
