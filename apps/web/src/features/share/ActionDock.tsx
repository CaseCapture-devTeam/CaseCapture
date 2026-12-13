import type { ReactNode } from 'react';
import { cx } from '@/ui/primitives';

/**
 * THE ONE BOTTOM BAR of a shared case (the "action dock"). Everything a visitor can do about the case itself (Discuss it with the dentist, Follow it, Save it as a PDF) lives here, in ONE slim see-through bar anchored to the bottom, instead of
 * floating pills over the case. The same bar carries the slide-up invitation to try CaseCapture and the quiet "Updated just now": ONE bottom element is on screen at any time (the page's "overlay governor" in SharePage.tsx picks which one:
 * the invitation first, then the note, then the dock), and each takes the others' place instead of stacking on them.
 *
 * It never covers the case: the case page leaves room for it (see SHARE_DOCK_STYLE in visit.ts), it slides in only after the visitor has read a little, it is hidden while a picture or a form is open, and it is safe-area aware.
 * Always the dark tokens, like the top bar: it sits on the case, which is dark by design. Motion: a small rise and fade (softer in gentle mode, none in off mode, see `.share-dock` in styles/index.css).
 */

/** One button of the dock: icon + short label, 44 px high, the same look whoever owns it (Discuss, Follow, Save PDF). `primary` = the one that is the main thing (Discuss), `on` = switched on (Following). */
export const dockBtn = (variant: 'primary' | 'plain' | 'on' = 'plain'): string =>
  cx(
    'relative inline-flex h-11 min-w-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 text-[13.5px] font-semibold outline-none',
    'transition-[background-color,color] duration-150 ease-out focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:opacity-70 motion-reduce:transition-none',
    variant === 'primary' && 'bg-accent text-on-accent hover:bg-accent-hover',
    variant === 'plain' && 'text-ink hover:bg-white/10',
    variant === 'on' && 'bg-accent-soft text-accent-text',
  );

export type BottomMode = 'dock' | 'nudge' | 'off';

/**
 * The glass of the bottom bar. `mode`: `dock` = the dock's buttons, `nudge` = the invitation (`nudge`), `off` = slid away (kept in the page so a form that is open keeps its place, but out of reach of taps and of the keyboard).
 * `buttons` stays in the page in every mode (the question form belongs to one of them), hidden while the invitation is shown.
 */
export function BottomBar({ mode, label, message, nudge, buttons, onHoldChange }: { mode: BottomMode; label: string; message?: ReactNode; nudge?: ReactNode; buttons: ReactNode; onHoldChange?: (hold: boolean) => void }) {
  const away = mode === 'off';
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center px-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.5rem)]" data-share-bottom data-mode={mode}>
      <div
        className="share-dock dark pointer-events-auto w-full max-w-md rounded-2xl border border-white/15 bg-surface/90 p-1.5 shadow-lg supports-[backdrop-filter]:bg-surface/60 supports-[backdrop-filter]:backdrop-blur-md"
        data-share-dock
        data-state={away ? 'hidden' : 'shown'}
        role="group"
        aria-label={label}
        // (a bar that is slid away is out of the tab order and out of reach of a screen reader; React 18 has no `inert` prop, the attribute is set by hand)
        {...(away ? ({ inert: '' } as Record<string, string>) : {})}
        onMouseEnter={() => onHoldChange?.(true)}
        onMouseLeave={() => onHoldChange?.(false)}
        onFocus={() => onHoldChange?.(true)}
        onBlur={() => onHoldChange?.(false)}
      >
        {mode === 'nudge' ? nudge : null}
        <div hidden={mode === 'nudge'}>
          {message}
          <div className={cx('grid grid-flow-col auto-cols-fr gap-1')} data-share-dock-buttons>
            {buttons}
          </div>
        </div>
      </div>
    </div>
  );
}
