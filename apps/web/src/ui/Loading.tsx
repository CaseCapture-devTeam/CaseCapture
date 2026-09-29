import { BrandLogo } from './BrandLogo';
import { cx } from './primitives';

/** Branded loading state. `full` fills the whole screen (app start); otherwise it fills a content area. */
export function Loading({ full }: { full?: boolean }) {
  return (
    <div className={cx('grid place-items-center', full ? 'h-dvh' : 'h-[60dvh]')} role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-4">
        <BrandLogo variant="mark" className="h-10 w-auto" />
        <div className="size-6 animate-spin rounded-full border-2 border-line border-t-accent" />
      </div>
    </div>
  );
}
