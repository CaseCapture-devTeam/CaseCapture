import { useRef } from 'react';
import { Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEditor } from '@/app/stores';
import { cx } from '@/ui/primitives';
import { applyScrollDelta, findScrollParent, scrollDelta } from '@/ui/scrollStable';
import { eqi } from '@/lib/text';
import { isKeyText, setKeyFinding } from '../cycle/sync';
import { useEditorWords } from './useEditorWords';

/**
 * The small star on a problem chip: lit when the problem is also a key finding. One tap makes it one, or takes it out of the key findings (one undo step);
 * the choice is remembered, so the next case starts the way the dentist works.
 */
export function KeyStar({ slot, text, large = false }: { slot: string; text: string; large?: boolean }) {
  const { t } = useTranslation();
  const { sayDerived } = useEditorWords();
  const on = useEditor((s) => (s.c ? isKeyText(s.c, text) : false));
  // an urgent key finding is the red one in the files: its star is red too
  const urgent = useEditor((s) => !!s.c?.findings.some((f) => f.flag && eqi(f.text, text)));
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
      data-urgent={on && urgent ? 'true' : undefined}
      onClick={tap}
      className={cx(
        'grid shrink-0 place-items-center rounded-full outline-none hover:bg-black/10 focus-visible:ring-[3px] focus-visible:ring-accent/50',
        large ? 'size-11' : 'size-7 pointer-coarse:size-11',
        on ? (urgent ? 'text-danger opacity-100' : 'text-accent-text opacity-100') : 'opacity-70 hover:opacity-100',
      )}
    >
      <Star className={large ? 'size-[18px]' : 'size-3.5'} fill={on ? 'currentColor' : 'none'} aria-hidden />
    </button>
  );
}
