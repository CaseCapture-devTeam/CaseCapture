import { HOW_GLYPH_FRAME, HOW_GLYPH_LINES, HOW_GLYPH_TICK } from './howGlyph';

/**
 * The small picture inside the "How it works" button of the shared page: a photo frame draws its outline, three short plan lines write themselves beside it, a tick
 * lands, it rests a moment and starts again (about 3.6 s; the keyframes are `hm-*` in styles/index.css). Strokes follow the button's ink (`currentColor`) at the
 * Lucide weight (2 on a 24 grid), the shapes sit in a fixed 20 px box, and only stroke-dashoffset and opacity move, so nothing around it shifts. It is a picture
 * only: hidden from screen readers, the button's words carry the meaning. In right-to-left pages the frame and lines are mirrored (CSS) and the tick keeps its shape.
 * Without the animation (reduced motion) the base style is the finished picture: frame, lines and tick all drawn.
 */
export function HowItWorksGlyph({ className }: { className?: string }) {
  return (
    <svg
      className={className ? `hm-g ${className}` : 'hm-g'}
      width={20}
      height={20}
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
