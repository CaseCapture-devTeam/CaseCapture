import { cx } from '@/ui/primitives';
import { PHONE_QUERY, useMediaQuery } from '@/lib/hooks';
import { SyncIndicator } from '@/features/sync/SyncIndicator';
import { NotificationBell } from '@/features/billing/NotificationBell';

/**
 * The phone's status cluster: the quiet sync icon and the borderless bell, side by side. Phones have no side rail (where both live
 * from 768px up), so every page shows this at the end of its first row instead of a bar of its own: on Home inside the navy hero
 * box (`tone="onDark"`), on every other page at the end of the page header's title row (see `PageHeaderSlotProvider`). It renders
 * nothing from the md breakpoint up (the one that shows the rail, see PHONE_QUERY), and never inside a case (the editor has its own
 * sync icon in its top bar).
 * Both buttons keep a 44px touch box; the negative margin lets that box overlap the row's own padding so the row stays slim.
 */
export function PhoneStatus({ tone = 'surface', className }: { tone?: 'surface' | 'onDark'; className?: string }) {
  const phone = useMediaQuery(PHONE_QUERY);
  if (!phone) return null;
  return (
    <div data-testid="phone-status" className={cx('-my-2.5 flex shrink-0 items-center', className)}>
      <SyncIndicator quiet tone={tone} align="end" side="bottom" />
      <NotificationBell variant="bare" tone={tone} />
    </div>
  );
}
