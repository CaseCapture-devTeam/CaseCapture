import { useRef } from 'react';
import { Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEditor } from '@/app/stores';
import { cx } from '@/ui/primitives';
import { applyScrollDelta, findScrollParent, scrollDelta } from '@/ui/scrollStable';
import { isKeyText, setKeyFinding } from '../cycle/sync';
import { useEditorWords } from './useEditorWords';

/**
 * The small star on a problem chip: lit when the problem is also a key finding. One tap makes it one, or takes it out of the key findings (one undo step);
 * the choice is remembered, so the next case starts the way the dentist works.
 */
export function KeyStar({ slot, text }: { slot: string; text: string }) {
  const { t } = useTranslation();
  const { sayDerived } = useEditorWords();
  const on = useEditor((s) => (s.c ? isKeyText(s.c, text) : false));
  const button = useRef<HTMLButtonElement>(null);
  // A new key finding can add a row of pills ABOVE the problem list: the page scrolls by that much, so the chip under the finger stays where it is.
  const tap = () => {
    const before = button.current?.getBoundingClientRect().top;
    setKeyFinding(slot, text, !on);
    requestAnimationFrame(() => {
      const el = button.current;
      if (el?.isConnected) applyScrollDelta(findScrollParent(el), scrollDelta(before, el.getBoundingClientRect().top));
    });
  };
  return (
    <button
      ref={button}
      type="button"
      data-chip-action
      data-key-star
      aria-pressed={on}
      aria-label={t('cycle.star', { text: sayDerived(text) })}
      title={t('cycle.starTitle')}
      onClick={tap}
      className={cx(
        'grid size-7 shrink-0 place-items-center rounded-full outline-none hover:bg-black/10 focus-visible:ring-[3px] focus-visible:ring-accent/50 pointer-coarse:size-11',
        on ? 'text-accent-text opacity-100' : 'opacity-70 hover:opacity-100',
      )}
    >
      <Star className="size-3.5" fill={on ? 'currentColor' : 'none'} aria-hidden />
    </button>
  );
}
