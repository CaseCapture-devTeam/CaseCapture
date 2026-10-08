import { Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEditor } from '@/app/stores';
import { cx } from '@/ui/primitives';
import { isKeyText, setKeyFinding } from '../cycle/sync';

/**
 * The small star on a problem chip: lit when the problem is also a key finding. One tap makes it one, or takes it out of the key findings (one undo step);
 * the choice is remembered, so the next case starts the way the dentist works.
 */
export function KeyStar({ slot, text }: { slot: string; text: string }) {
  const { t } = useTranslation();
  const on = useEditor((s) => (s.c ? isKeyText(s.c, text) : false));
  return (
    <button
      type="button"
      data-chip-action
      data-key-star
      aria-pressed={on}
      aria-label={t('cycle.star', { text })}
      title={t('cycle.starTitle')}
      onClick={() => setKeyFinding(slot, text, !on)}
      className={cx(
        'grid size-7 shrink-0 place-items-center rounded-full outline-none hover:bg-black/10 focus-visible:ring-[3px] focus-visible:ring-accent/50 pointer-coarse:size-11',
        on ? 'text-accent-text opacity-100' : 'opacity-70 hover:opacity-100',
      )}
    >
      <Star className="size-3.5" fill={on ? 'currentColor' : 'none'} aria-hidden />
    </button>
  );
}
