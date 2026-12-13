import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Wrench } from 'lucide-react';
import type { ContentDoc } from '@casecapture/shared';
import { Callout } from '../ui/States';
import { useEditor } from './editorStore';
import { widgetName } from './photoOps';

/** The tools to name per specialty: those that were added and are still switched on (one the owner already removed is not listed). */
export function listedNewTools(newTools: Record<string, string[]>, doc: Pick<ContentDoc, 'specialties'> | null): { id: string; tools: string[] }[] {
  if (!doc) return [];
  return Object.entries(newTools)
    .map(([id, tools]) => ({ id, tools: tools.filter((w) => doc.specialties.items[id]?.widgets.includes(w)) }))
    .filter((e) => e.tools.length > 0 && !!doc.specialties.items[e.id]);
}

/**
 * Shown only when the app gained clinical tools since the owner last published: names, per built-in specialty, the tools that were
 * switched on for them. Publishing records the tools as seen, so the ones the owner removes stay removed.
 */
export function NewToolsNotice() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const doc = useEditor((s) => s.doc);
  const newTools = useEditor((s) => s.newTools);
  const rows = useMemo(() => listedNewTools(newTools, doc), [newTools, doc]);
  if (rows.length === 0 || !doc) return null;
  const list = new Intl.ListFormat(lang.startsWith('ar') ? 'ar' : 'en', { style: 'long', type: 'conjunction' });
  return (
    <Callout tone="info" className="flex items-start gap-2.5">
      <Wrench className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="font-bold">{t('console.content.list.newTools.title')}</p>
        <p className="mt-0.5 font-normal">{t('console.content.list.newTools.body')}</p>
        <ul className="mt-2 flex list-disc flex-col gap-1 ps-5 font-normal">
          {rows.map((r) => {
            const sp = doc.specialties.items[r.id]!;
            return (
              <li key={r.id}>
                {t('console.content.list.newTools.entry', {
                  name: lang.startsWith('ar') ? sp.name.ar : sp.name.en,
                  tools: list.format(r.tools.map((w) => widgetName(w, lang))),
                })}
              </li>
            );
          })}
        </ul>
      </div>
    </Callout>
  );
}
