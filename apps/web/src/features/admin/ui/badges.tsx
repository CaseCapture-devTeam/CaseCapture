import { useTranslation } from 'react-i18next';
import { Ban, CircleCheck, Clock, CircleX, Crown, Shield, Sparkles } from 'lucide-react';
import type { Role, SubscriptionStatus } from '@casecapture/shared';
import { Badge } from '@/ui/primitives';

const ROLE_TONE: Record<string, 'accent' | 'warn' | 'neutral' | 'ok'> = { owner: 'accent', manager: 'ok', payments: 'warn', support: 'neutral', content: 'neutral', marketing: 'neutral', developer: 'accent', viewer: 'neutral', user: 'neutral' };

/** Owner / Manager / … as a small coloured label (the word is always shown, colour only helps). */
export function RoleBadge({ role }: { role: Role | string }) {
  const { t } = useTranslation();
  return (
    <Badge tone={ROLE_TONE[role] ?? 'neutral'}>
      {role === 'owner' ? <Crown className="size-3" aria-hidden /> : role !== 'user' ? <Shield className="size-3" aria-hidden /> : null}
      {t(`console.roles.${role}`, { defaultValue: role })}
    </Badge>
  );
}

/** Active / Suspended. */
export function AccountStatusBadge({ status }: { status: 'active' | 'suspended' }) {
  const { t } = useTranslation();
  return status === 'active' ? (
    <Badge tone="ok">
      <CircleCheck className="size-3" aria-hidden />
      {t('console.status.active')}
    </Badge>
  ) : (
    <Badge tone="danger">
      <Ban className="size-3" aria-hidden />
      {t('console.status.suspended')}
    </Badge>
  );
}

/** The plan a dentist is on: a paid plan's name, or "Free trial". */
export function PlanBadge({ planCode, name }: { planCode: string; name?: string }) {
  const { t } = useTranslation();
  return planCode === 'trial' ? (
    <Badge tone="neutral" className="whitespace-nowrap">
      <Sparkles className="size-3" aria-hidden />
      {t('console.plan.trial')}
    </Badge>
  ) : (
    <Badge tone="accent" className="whitespace-nowrap">{name ?? planCode}</Badge>
  );
}

const SUB_TONE: Record<SubscriptionStatus, 'ok' | 'accent' | 'neutral' | 'danger'> = { active: 'ok', scheduled: 'accent', expired: 'neutral', cancelled: 'danger' };
const SUB_ICON = { active: CircleCheck, scheduled: Clock, expired: Clock, cancelled: CircleX } as const;

export function SubscriptionStatusBadge({ status }: { status: SubscriptionStatus }) {
  const { t } = useTranslation();
  const Icon = SUB_ICON[status];
  return (
    <Badge tone={SUB_TONE[status]}>
      <Icon className="size-3" aria-hidden />
      {t(`console.subStatus.${status}`)}
    </Badge>
  );
}

