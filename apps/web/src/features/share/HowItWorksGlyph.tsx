import { HOW_GLYPH_FRAME, HOW_GLYPH_LINES, HOW_GLYPH_TICK } from './howGlyph';

/**
 * The golden ring of the "How it works" button: one thin line of light that travels round the button's own edge (rules `hm-ring` in styles/index.css). An empty span,
 * hidden from screen readers, with no text; the button it sits in must be `relative`. It only moves a transform inside a clipped, masked box, so nothing around it shifts.
 */
export function HowItWorksRing() {
  return <span className="hm-ring cue-gentle" aria-hidden="true" />;
}

/**
 * The small picture inside the "How it works" button of the shared page: a photo frame draws its outline, three short plan lines write themselves beside it, a tick
 * lands, it rests a moment and starts again (about 3.6 s; the keyframes are `hm-*` in styles/index.css). Strokes follow the button's ink (`currentColor`) at the
 * Lucide weight (2 on a 24 grid), the shapes sit in a fixed 20 px box, and only stroke-dashoffset and opacity move, so nothing around it shifts. It is a picture
 * only: hidden from screen readers, the button's words carry the meaning. In right-to-left pages the frame and lines are mirrored (CSS) and the tick keeps its shape.
 * It moves on every phone: for people who asked for less motion it wears `cue-gentle` and draws 1.6 times slower. Without the animation the base style is the
 * finished picture: frame, lines and tick all drawn.
 */
export function HowItWorksGlyph({ className, size = 20 }: { className?: string; size?: number }) {
  return (
    <svg
      className={className ? `hm-g cue-gentle ${className}` : 'hm-g cue-gentle'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <g className="hm-fl">
        <rect className="hm-d hm-f" pathLength={1} {...HOW_GLYPH_FRAME} />
        {HOW_GLYPH_LINES.map((d, i) => (
          <path key={d} className={`hm-d hm-l${i + 1}`} pathLength={1} d={d} />
        ))}
      </g>
      <g className="hm-tk">
        <path className="hm-d hm-t" pathLength={1} d={HOW_GLYPH_TICK} />
      </g>
    </svg>
  );
}

/**
 * The same picture, finished and standing still, laid under the moving one (a phone's round "How it works" button, which has no words beside it): the moving picture draws itself from nothing and fades between rounds,
 * and a button that is blank for a moment looks empty. This ghost is always there, softly, so the button is never an empty circle. It has no animation and no `cue-gentle`; it mirrors in right-to-left pages like the moving one.
 * The button it sits in must be `relative`; hidden from screen readers.
 */
export function HowItWorksGhost({ className, size = 20 }: { className?: string; size?: number }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" data-share-how-ghost>
      <g className="hm-fl">
        <rect {...HOW_GLYPH_FRAME} />
        {HOW_GLYPH_LINES.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <g className="hm-tk">
        <path d={HOW_GLYPH_TICK} />
      </g>
    </svg>
  );
}
