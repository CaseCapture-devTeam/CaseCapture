import { useEffect, useRef, useState, type ButtonHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import { CirclePlay } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { useMotionMode } from '@/features/motion/motion';
import { GUIDES, type GuideId } from './guides';
import { GuideSheet } from './GuideSheet';
import { isGuideSeen, useGuidesSeen } from './seen';


export type GuideVariant = 'pill' | 'icon';
/** The look the owner chose: the labelled pill, or only the round icon. */
export const DEFAULT_GUIDE_VARIANT: GuideVariant = 'pill';

/** One pulse of the ring is 1.5 s and it runs three times (see `.guide-ring` in the stylesheet); the class is taken off a little after. */
const RING_MS = 3 * 1500 + 300;

/** While developing, `?guideVariant=icon` shows the other look (for pictures). Removed from the production build. */
function variantFromAddress(): GuideVariant | null {
  if (!import.meta.env.DEV || typeof location === 'undefined') return null;
  const v = new URLSearchParams(location.search).get('guideVariant');
  return v === 'icon' || v === 'pill' ? v : null;
}

/**
 * The "Guide" button of a screen (its words, tutorial and points are one entry in the registry, `guides.ts`): a calm, accent-tinted pill with a play icon (on a
 * phone narrower than 360 px only the round icon), or just the round icon (`variant="icon"`). It is always 44 px tall, whatever its state, so the row it sits in never
 * changes height. The first time this account meets a screen that has a guide, the button draws attention once: a soft ring pulses three times and rests (nothing
 * moves for someone who asked for less motion: the tint is the same). "Once" is remembered for the account, see `seen.ts`. A press opens the sheet (`GuideSheet`).
 * Extra attributes (such as `data-chapter-help`) go to the button.
 */
export function GuideButton({ id, variant, className, ...rest }: { id: GuideId; variant?: GuideVariant } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'onClick' | 'type'>) {
  const { t } = useTranslation();
  // The first-visit ring plays in full and gentle motion (gentle: 1.6 times slower, see index.css); only Motion = Off leaves it out.
  const calm = useMotionMode().off;
  const look = variant ?? variantFromAddress() ?? DEFAULT_GUIDE_VARIANT;
  const [open, setOpen] = useState(false);
  const { seen, mark } = useGuidesSeen();
  const [ring, setRing] = useState(false);
  const decided = useRef(false);

  // The first look at this screen: decide once, when the note of what was pointed out has been read.
  useEffect(() => {
    if (seen === null || decided.current) return;
    decided.current = true;
    if (isGuideSeen(seen, id)) return;
    mark(id);
    if (!calm) setRing(true);
  }, [seen, id, calm, mark]);
  useEffect(() => {
    if (!ring) return;
    const timer = setTimeout(() => setRing(false), RING_MS);
    return () => clearTimeout(timer);
  }, [ring]);

  const name = t(GUIDES[id].titleKey);
  const label = t('guide.buttonLabel', { name });
  const pill = look === 'pill';

  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        data-guide-button={id}
        data-variant={look}
        data-attention={ring ? 'true' : undefined}
        onClick={() => {
          setRing(false);
          mark(id);
          setOpen(true);
        }}
        {...rest}
        className={cx(
          // 44 px tall in every state; the ring is a shadow outside the box, so nothing around it moves.
          'inline-flex h-11 shrink-0 select-none items-center justify-center rounded-full bg-accent-soft font-semibold text-accent-text border border-accent/30',
          'transition-[background-color,transform] duration-150 ease-out hover:bg-accent/15 active:translate-y-px',
          pill ? 'gap-1.5 px-3.5 text-[14px] max-[359px]:w-11 max-[359px]:px-0' : 'w-11',
          ring && 'guide-ring',
          className,
        )}
      >
        <CirclePlay className={pill ? 'size-[18px] shrink-0' : 'size-5'} aria-hidden />
        {pill && <span className="max-[359px]:hidden">{t('guide.button')}</span>}
      </button>
      <GuideSheet id={id} open={open} onOpenChange={setOpen} />
    </>
  );
}
