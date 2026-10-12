import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleHelp } from 'lucide-react';
import { Dialog } from '@/ui/overlays';
import { IconButton } from '@/ui/primitives';

export type HelpChapter = 'diagnose' | 'plan' | 'track';
/** How many short lines each chapter's help holds (the words are `cycle.help.<chapter>.l1`, `l2` …). */
const LINES: Record<HelpChapter, number> = { diagnose: 4, plan: 5, track: 4 };

/**
 * The one small "?" at the end of a chapter's title row. The guidance that used to be printed under the title and under the controls lives here:
 * it opens a compact sheet with a few short lines, so the page itself stays quiet.
 */
export function ChapterHelp({ chapter }: { chapter: HelpChapter }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton label={t('cycle.help.open')} data-chapter-help={chapter} aria-haspopup="dialog" className="!size-11 shrink-0 text-ink-3" onClick={() => setOpen(true)}>
        <CircleHelp className="size-5" aria-hidden />
      </IconButton>
      <Dialog open={open} onOpenChange={setOpen} title={t('cycle.help.open')} size="sm" sheet>
        <ul data-chapter-help-lines className="flex flex-col gap-2.5 pb-1 text-[14.5px] text-ink-2">
          {Array.from({ length: LINES[chapter] }, (_, i) => (
            <li key={i} className="flex gap-2.5">
              <span aria-hidden className="mt-[0.55em] size-1.5 shrink-0 rounded-full bg-accent" />
              <span className="min-w-0 break-words">{t(`cycle.help.${chapter}.l${i + 1}`)}</span>
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}
