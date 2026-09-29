import { cx } from '@/ui/primitives';
import { CAPTURE_PATHS, CASE_PATHS, FULL_VIEWBOX, ICON_PATHS, MARK_VIEWBOX, SOURCE_TRANSFORM } from './brandPaths';

export type BrandLogoVariant = 'full' | 'mark';
export type BrandLogoTone = 'auto' | 'onDark';

/**
 * The CaseCapture logo, rendered as inline SVG (no network fetch, no @/public asset).
 *
 * - `variant="full"` — icon + "Case" (navy) + "Capture" (cyan) wordmark, tightly cropped.
 * - `variant="mark"` — icon only, roughly square, for compact placements (rail, favicon-ish spots).
 * - `tone="auto"` (default) — uses `--brand-navy` / `--brand-cyan`, which flip to the on-dark
 *   tints inside `.dark`. Use this anywhere the surface follows the app's light/dark theme.
 * - `tone="onDark"` — forces the fixed on-dark tints regardless of the app theme. Use this on
 *   surfaces that are always dark (e.g. the side rail), since those don't flip with `.dark`.
 *
 * Sized via `className` height utilities (e.g. `h-12`); width follows the mark's own aspect
 * ratio. Never mirror this component for RTL — the wordmark and icon must read the same in
 * Arabic, so no `rtl:` transform classes are applied here.
 */
export function BrandLogo({
  variant = 'full',
  tone = 'auto',
  className,
}: {
  variant?: BrandLogoVariant;
  tone?: BrandLogoTone;
  className?: string;
}) {
  const navy = tone === 'onDark' ? 'var(--brand-navy-on-dark)' : 'var(--brand-navy)';
  const cyan = tone === 'onDark' ? 'var(--brand-cyan-on-dark)' : 'var(--brand-cyan)';
  const viewBox = variant === 'mark' ? MARK_VIEWBOX : FULL_VIEWBOX;

  return (
    <svg
      viewBox={viewBox}
      role="img"
      aria-label="CaseCapture"
      className={cx('block h-8 w-auto shrink-0', className)}
      style={{ direction: 'ltr' }}
    >
      <g transform={SOURCE_TRANSFORM} stroke="none">
        <g fill={navy}>
          {ICON_PATHS.map((d, i) => (
            <path key={`icon-${i}`} d={d} />
          ))}
          {variant === 'full' &&
            CASE_PATHS.map((d, i) => <path key={`case-${i}`} d={d} />)}
        </g>
        {variant === 'full' && (
          <g fill={cyan}>
            {CAPTURE_PATHS.map((d, i) => (
              <path key={`capture-${i}`} d={d} />
            ))}
          </g>
        )}
      </g>
    </svg>
  );
}
