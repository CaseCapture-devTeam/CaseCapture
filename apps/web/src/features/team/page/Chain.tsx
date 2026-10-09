import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Pencil } from 'lucide-react';
import { Card, EmptyState } from '@/ui/primitives';
import type { ChapterTab, PageData } from './ctx';

/**
 * The top of a chapter tab. The chain row above the panel already says which chapter this is and its numbers, so the chapter's name is only a heading for screen
 * readers; what shows is the lead's quiet way into the same chapter of his own case (only when that case is on this device). Nothing is drawn for anyone else, so the
 * panel starts at once.
 */
export function ChapterTop({ data, chapter }: { data: PageData; chapter: ChapterTab }) {
  const { t } = useTranslation();
  const href = data.editHref(chapter);
  return (
    <>
      <h2 className="sr-only">{t(`cycle.${chapter}`)}</h2>
      {href && (
        <div className="flex justify-end">
          <Link
            to={href}
            data-testid="edit-in-my-case"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[13.5px] font-semibold text-accent-text outline-none hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50"
          >
            <Pencil className="size-4" aria-hidden />
            {t('team.page.chapter.edit')}
          </Link>
        </div>
      )}
    </>
  );
}

/** What a chapter says while the lead has put nothing into it yet, in plain words. */
export function ChapterEmpty({ icon, title, body, testId }: { icon: ReactNode; title: string; body?: string; testId: string }) {
  return (
    <Card as="section" data-testid={testId}>
      <EmptyState className="py-10" icon={icon} title={title} {...(body ? { body } : {})} />
    </Card>
  );
}
