import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import { Info, X } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { readProtoCalm } from '@/app/diagnoseProto';

/**
 * One quiet line that says what the coloured dots are, shown where they first appear (the Plan chapter's problem rows and Track's steps): "Each problem has its own colour. A step wears the colour of
 * the problem it treats." The dentist dismisses it once and it stays away on this device (localStorage; with no storage it just comes back next time).
 */
const KEY = 'cc.dotsNote';

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === 'off';
  } catch {
    return false;
  }
}

export const useDotsNote = create<{ dismissed: boolean; dismiss: () => void }>((set) => ({
  dismissed: read(),
  dismiss: () => {
    try {
      localStorage.setItem(KEY, 'off');
    } catch {
      /* the note just comes back next time */
    }
    set({ dismissed: true });
  },
}));

/** `show`: at least one problem wears a colour on this screen (else there is nothing to explain). */
export function DotsNote({ show, className }: { show: boolean; className?: string }) {
  const { t } = useTranslation();
  const dismissed = useDotsNote((s) => s.dismissed);
  const dismiss = useDotsNote((s) => s.dismiss);
  if (!show || dismissed) return null;
  return (
    <p data-dots-note role="note" className={cx('flex items-center gap-2 rounded-xl bg-surface-2 py-0.5 ps-3 pe-1 text-[12.5px] leading-snug text-ink-3', className)}>
      <Info aria-hidden className="size-4 shrink-0" />
      {/* PROTOTYPE (calm): one line, the full words on hover / to a screen reader */}
      <span className={cx('min-w-0 flex-1 py-1.5', readProtoCalm() && 'truncate')} title={t('stepFor.dotsNote')}>
        {t('stepFor.dotsNote')}
      </span>
      <button
        type="button"
        data-dots-note-close
        aria-label={t('stepFor.dotsNoteClose')}
        title={t('stepFor.dotsNoteClose')}
        onClick={dismiss}
        className="grid size-8 shrink-0 place-items-center rounded-full text-ink-3 outline-none hover:bg-surface-3 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/40 pointer-coarse:size-11"
      >
        <X className="size-4" aria-hidden />
      </button>
    </p>
  );
}
