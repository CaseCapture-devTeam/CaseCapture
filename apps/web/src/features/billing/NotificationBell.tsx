import { useState } from 'react';
import { Link } from 'react-router-dom';
import * as RMenu from '@radix-ui/react-dropdown-menu';
import { useTranslation } from 'react-i18next';
import { AtSign, Bell, BellRing, CircleCheck, CircleX, Clock, Flag, Layers, MessageCircle, Receipt, Gift, ShieldCheck, Trophy, TriangleAlert, UserCheck, UserMinus, UserPlus, Users, type LucideIcon } from 'lucide-react';
import type { NotificationDto } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { useRelativeTime } from '@/lib/hooks';
import { useBilling } from './store';
import { useCreditPrice } from './useCreditPrice';
import { describeNotification, noticeTarget } from './logic';
import { notificationText } from './notifications';
import { LeadCard, useLeads } from '@/features/share/LeadsInbox';

const ICON: Record<string, LucideIcon> = { plan_active: CircleCheck, pack_added: Layers, rejected: CircleX, submitted: Receipt, expiring: Clock, level_reached: Trophy, referral_reward: Gift, team_promoted: ShieldCheck, stage_specialist: UserCheck, share_signup: Users, share_ask: MessageCircle, patient_low: TriangleAlert, share_updated: BellRing, shared_invited: UserPlus, shared_joined: Users, shared_activity: MessageCircle, shared_removed: UserMinus, shared_turn: Flag, shared_mention: AtSign, shared_suggested: UserPlus, portfolio_taken_down: TriangleAlert, unknown: Bell };
const TONE: Record<string, string> = {
  plan_active: 'bg-ok-soft text-ok',
  pack_added: 'bg-ok-soft text-ok',
  rejected: 'bg-danger-soft text-danger',
  submitted: 'bg-accent-soft text-accent-text',
  expiring: 'bg-warn-soft text-warn',
  level_reached: 'bg-reward-soft text-reward-text',
  referral_reward: 'bg-reward-soft text-reward-text',
  team_promoted: 'bg-accent-soft text-accent-text',
  stage_specialist: 'bg-accent-soft text-accent-text',
  share_signup: 'bg-reward-soft text-reward-text',
  share_ask: 'bg-ok-soft text-ok',
  patient_low: 'bg-warn-soft text-warn',
  share_updated: 'bg-accent-soft text-accent-text',
  shared_invited: 'bg-accent-soft text-accent-text',
  shared_joined: 'bg-accent-soft text-accent-text',
  shared_activity: 'bg-accent-soft text-accent-text',
  shared_removed: 'bg-surface-2 text-ink-2',
  shared_turn: 'bg-accent-soft text-accent-text',
  shared_mention: 'bg-accent-soft text-accent-text',
  shared_suggested: 'bg-accent-soft text-accent-text',
  portfolio_taken_down: 'bg-warn-soft text-warn',
  unknown: 'bg-surface-2 text-ink-2',
};

/**
 * The notification bell with an unread-count badge. Opening it shows the latest notices (approved, rejected, …) and
 * marks them read. `variant="rail"` is the wide row for the dark side rail; `"icon"` is a round button for a page header; `"bare"` is
 * the borderless icon of the phone status cluster (its own 44px touch box, no frame). `tone="onDark"` is for the navy hero box.
 */
export function NotificationBell({
  variant = 'icon',
  compact = false,
  tone = 'surface',
}: {
  variant?: 'rail' | 'icon' | 'bare';
  compact?: boolean;
  tone?: 'surface' | 'onDark';
}) {
  const { t, i18n } = useTranslation();
  const rel = useRelativeTime();
  const list = useBilling((s) => s.notifications);
  const unread = useBilling((s) => s.unreadCount);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [isOpen, setIsOpen] = useState(false);
  // A viewer's question is locked on the server: this device opens it. Looked at only while the bell is open and there is a question notice (a Pro dentist).
  const hasAsk = list.some((n) => n.type === 'share_ask');
  const { leads, remove: removeLead } = useLeads(isOpen && hasAsk);

  const label = unread > 0 ? t('bell.labelUnread', { count: unread }) : t('bell.label');
  const Icon = unread > 0 ? BellRing : Bell;
  const onDark = tone === 'onDark';
  const badge = unread > 0 && (
    <span
      aria-hidden
      className={cx(
        'absolute grid min-w-[18px] place-items-center rounded-full bg-danger px-1 text-[11px] font-bold leading-[18px] text-white tnum',
        // The borderless icon has no frame to sit in, so the badge hangs off its corner and leaves the bell readable.
        variant === 'bare' ? '-top-1.5 -end-2' : '-top-1 end-0',
        // On the navy box the badge gets a navy ring so it stays separate from the dark glass.
        onDark && 'ring-2 ring-rail',
      )}
    >
      {unread > 99 ? '99+' : unread}
    </span>
  );

  return (
    <RMenu.Root
      onOpenChange={(open) => {
        setIsOpen(open);
        if (open) {
          // Remember which ones were new so they stay highlighted while the list is open, then mark them read.
          setFresh(new Set(list.filter((n) => !n.readAt).map((n) => n.id)));
          void useBilling.getState().markAllRead();
        }
      }}
    >
      <RMenu.Trigger asChild>
        {variant === 'rail' ? (
          <button
            type="button"
            aria-label={label}
            title={t('bell.label')}
            className={cx(
              'flex h-10 items-center gap-3 rounded-xl px-3 text-[13.5px] font-medium text-rail-text pointer-coarse:h-11',
              'transition-[background-color,color] duration-150 hover:bg-rail-active/70 hover:text-white data-[state=open]:bg-rail-active data-[state=open]:text-white',
              compact ? 'justify-center' : 'justify-start',
            )}
          >
            <span className="relative">
              <Icon className="size-5" aria-hidden />
              {badge}
            </span>
            <span className={cx(compact && 'hidden')}>{t('bell.label')}</span>
          </button>
        ) : variant === 'bare' ? (
          <button
            type="button"
            data-bell="bare"
            aria-label={label}
            title={t('bell.label')}
            className={cx(
              'relative grid size-11 shrink-0 place-items-center rounded-xl transition-[background-color,color] duration-150',
              onDark ? 'text-white hover:bg-white/10 data-[state=open]:bg-white/15' : 'text-ink-2 hover:bg-surface-2 hover:text-ink data-[state=open]:bg-surface-2',
            )}
          >
            <span className="relative">
              <Icon className="size-5" aria-hidden />
              {badge}
            </span>
          </button>
        ) : (
          <button
            type="button"
            aria-label={label}
            title={t('bell.label')}
            className="relative grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink-2 transition-[background-color,border-color] duration-150 hover:border-line-strong hover:bg-surface-2 hover:text-ink"
          >
            <Icon className="size-5" aria-hidden />
            {badge}
          </button>
        )}
      </RMenu.Trigger>
      <RMenu.Portal>
        <RMenu.Content
          side={variant === 'rail' ? 'top' : 'bottom'}
          align={variant === 'rail' ? 'start' : 'end'}
          sideOffset={8}
          collisionPadding={12}
          className="z-[var(--z-popover)] w-[22rem] max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border border-line bg-surface shadow-lg data-[state=open]:animate-[menu-in_140ms_ease-out]"
        >
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-[14.5px] font-bold text-ink">{t('bell.title')}</h2>
          </div>
          {list.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-9 text-center">
              <span className="mb-3 grid size-11 place-items-center rounded-2xl bg-surface-2 text-ink-3">
                <Bell className="size-5" aria-hidden />
              </span>
              <p className="text-[14px] font-semibold text-ink">{t('bell.emptyTitle')}</p>
              <p className="mt-1 text-[13px] text-ink-3">{t('bell.emptyBody')}</p>
            </div>
          ) : (
            <ul className="scroll-thin max-h-[min(24rem,60dvh)] overflow-y-auto py-1">
              {leads.length > 0 && (
                <li data-testid="bell-leads" className="flex flex-col gap-2 px-3 pb-2 pt-1">
                  {leads.map((l) => (
                    <LeadCard key={l.id} lead={l} onRemove={() => void removeLead(l.id)} wrapButton={(node) => <RMenu.Item asChild>{node}</RMenu.Item>} />
                  ))}
                </li>
              )}
              {list.map((n) => (
                <li key={n.id}>
                  <Row n={n} isNew={fresh.has(n.id)} rel={rel} lang={i18n.language} />
                </li>
              ))}
            </ul>
          )}
        </RMenu.Content>
      </RMenu.Portal>
    </RMenu.Root>
  );
}

function Row({ n, isNew, rel, lang }: { n: NotificationDto; isNew: boolean; rel: (ts: number) => string; lang: string }) {
  const { t } = useTranslation();
  const view = describeNotification(n, lang);
  const kind = view.kind;
  const price = useCreditPrice();
  const text = notificationText(n, t, lang, price);
  // A team case notice has an icon and a colour of its own per type.
  const key = view.kind === 'shared' ? view.type : kind;
  const Icon = ICON[key] ?? Bell;
  return (
    <RMenu.Item asChild>
      <Link
        to={noticeTarget(view)}
        className={cx('flex cursor-pointer items-start gap-3 px-4 py-3 outline-none data-[highlighted]:bg-surface-2', isNew && 'bg-accent-soft/40')}
      >
        <span className={cx('mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl', TONE[key] ?? TONE.unknown)}>
          <Icon className="size-[18px]" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-semibold leading-snug text-ink">{text.title}</span>
          {text.body && <span className="mt-0.5 block text-[13px] leading-snug text-ink-3">{text.body}</span>}
          <span className="mt-1 block text-[12px] text-ink-3">{rel(new Date(n.createdAt).getTime())}</span>
        </span>
        {isNew && (
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" aria-label={t('bell.new')} />
        )}
      </Link>
    </RMenu.Item>
  );
}
