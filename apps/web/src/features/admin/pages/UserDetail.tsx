import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import * as Tabs from '@radix-ui/react-tabs';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Ban, BadgeCheck, ChevronDown, Info, Mail, MailWarning, MessageCircle, Phone, Trash2, UserRound } from 'lucide-react';
import type { AdminCaseDto, AdminNoteDto, AdminPaymentRequestDto, AdminSessionDto, AdminSubscriptionDto, AdminUserDetailResponse } from '@casecapture/shared';
import { Badge, Button, Card, EmptyState, Field, Textarea, cx } from '@/ui/primitives';
import { Menu, confirmDialog, toast, type MenuItem } from '@/ui/overlays';
import { ReceiptThumb, StatusBadge } from '@/features/billing/parts';
import { requestTitle } from '@/features/billing/logic';
import { adminApi } from '../api';
import { can, useAdmin } from '../access';
import { useSetCrumb } from '../crumb';
import { errorText } from '../errors';
import { formatDay, formatEgp, formatNumber, formatStamp, initials, whatsappLink } from '../format';
import { caseTypeLabel, clinicTypeLabel, endedReasonLabel, governorateLabel, pickText, specialtyLabel } from '../labels';
import { sortRows, type SortState } from '../tableLogic';
import { DataTable, type Column } from '../ui/DataTable';
import { PropertyList } from '../ui/PropertyList';
import { Section } from '../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { AccountStatusBadge, PlanBadge, RoleBadge, SubscriptionStatusBadge } from '../ui/badges';
import { useLoader } from '../ui/hooks';
import { useContent } from '@/features/content/store';
import { useUrlState } from '../ui/useUrlState';
import { Timeline } from './user/Timeline';
import { WalletTab } from './user/WalletTab';
import { UserActionDialogs, type UserAction } from './user/UserActions';
import { ReferralSwitch } from './user/ReferralSwitch';
import { UserFeatures } from './user/UserFeatures';
import { TechnicalTab } from './user/TechnicalTab';
import { WhatsappSwitch } from './user/WhatsappSwitch';

const TABS = ['overview', 'activity', 'subscriptions', 'payments', 'wallet', 'cases', 'devices', 'technical', 'notes'] as const;
type TabId = (typeof TABS)[number];

/** The full-screen page for one dentist: who they are, where they stand, what they did, and every action you can take. */
export default function UserDetail() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const permissions = useAdmin((s) => s.me?.permissions);
  const myRole = useAdmin((s) => s.me?.role);
  const { data, error, reload, setData } = useLoader(() => adminApi.users.detail(id), [id]);
  const [q, patchQ] = useUrlState({ tab: 'overview' });
  const [action, setAction] = useState<UserAction | null>(null);
  // What this role may see of a dentist: contact details (phone, e-mail, notes), money (plan, payments, wallet), the technical view (devices, builds, problem reports, sync). The server leaves the rest out as well.
  const showContact = can(permissions, 'users.contact');
  const showBilling = can(permissions, 'users.billing');
  const showTechnical = can(permissions, 'usage.view');
  const tabs = TABS.filter((id2) => (id2 === 'subscriptions' || id2 === 'payments' || id2 === 'wallet' ? showBilling : id2 === 'notes' ? showContact : id2 === 'technical' ? showTechnical : true));
  const tab: TabId = (tabs as readonly string[]).includes(q.tab) ? (q.tab as TabId) : 'overview';
  useSetCrumb(data?.profile.name);

  if (error && !data) return <ErrorState error={error} onRetry={() => void reload()} />;
  if (!data) return <LoadingBlock rows={4} />;

  const { profile } = data;
  const canEdit = can(permissions, 'users.edit');
  const canGrant = can(permissions, 'users.grant_plan');
  const canDelete = can(permissions, 'users.delete') && myRole === 'owner';
  const isStaffAccount = profile.role !== 'user';
  const patch = (fn: (d: AdminUserDetailResponse) => AdminUserDetailResponse) => setData((cur) => (cur ? fn(cur) : cur));

  const items: MenuItem[] = [
    ...(canEdit ? (profile.status === 'active' ? [{ label: t('console.userActions.suspend'), icon: <Ban />, onSelect: () => setAction('suspend'), danger: true }] : [{ label: t('console.userActions.reactivate'), icon: <BadgeCheck />, onSelect: () => setAction('reactivate') }]) : []),
    ...(canEdit ? [{ label: t('console.userActions.logoutAll'), onSelect: () => setAction('logoutAll') }, { label: t('console.userActions.resetLink'), onSelect: () => setAction('resetLink') }, { label: t('console.userActions.correctEmail'), onSelect: () => setAction('correctEmail') }, { label: t('console.userActions.trialLimit'), onSelect: () => setAction('trialLimit'), separatorBefore: true }, { label: t('console.userActions.bonus'), onSelect: () => setAction('bonus') }] : []),
    ...(canGrant ? [{ label: t('console.userActions.grant'), onSelect: () => setAction('grantPlan'), separatorBefore: !canEdit }, { label: t('console.userActions.extend'), onSelect: () => setAction('extend'), disabled: !data.subscriptions.current }] : []),
    ...(canDelete ? [{ label: t('console.userActions.delete'), icon: <Trash2 />, onSelect: () => setAction('delete'), danger: true, separatorBefore: true }] : []),
  ];
  const planName = data.subscriptions.current ? pickText(data.subscriptions.current.planName, lang) : undefined;

  return (
    <div className="flex flex-col gap-5">
      <Link to="/admin/users" className="inline-flex min-h-9 w-fit items-center gap-1.5 pointer-coarse:min-h-11 text-[13.5px] font-semibold text-ink-3 hover:text-ink">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
        {t('console.userDetail.back')}
      </Link>

      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start gap-4">
          <span aria-hidden className="grid size-14 shrink-0 place-items-center rounded-2xl bg-accent-soft text-[20px] font-bold text-accent-text">
            {initials(profile.name)}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[24px] font-bold leading-tight tracking-[-0.02em] text-ink">{profile.name}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <AccountStatusBadge status={profile.status} />
              {isStaffAccount && <RoleBadge role={profile.role} />}
              {showBilling && <PlanBadge planCode={data.subscriptions.current?.planCode ?? 'trial'} name={planName} />}
              {profile.emailVerified ? (
                <Badge tone="ok">
                  <BadgeCheck className="size-3" aria-hidden />
                  {t('console.userDetail.verified')}
                </Badge>
              ) : (
                <Badge tone="warn">
                  <MailWarning className="size-3" aria-hidden />
                  {t('console.userDetail.notVerified')}
                </Badge>
              )}
            </div>
            {!isStaffAccount && showContact && (
              <div className="mt-2.5">
              <p className="flex flex-wrap items-center gap-x-4 text-[13px] text-ink-3">
                {data.referral.invitedBy && (
                  <span className="inline-flex items-center gap-1">
                    {t('console.userDetail.invitedBy')}
                    <Link to={`/admin/users/${data.referral.invitedBy.id}`} className="inline-flex min-h-9 items-center font-semibold text-accent-text hover:underline pointer-coarse:min-h-11">
                      {data.referral.invitedBy.name}
                    </Link>
                  </span>
                )}
                <span className="tnum">{t('console.userDetail.invitedStats', { invited: data.referral.invited, joined: data.referral.joined })}</span>
                <Link to={`/admin/plans?track=engagement&view=invites&inviter=${profile.id}`} className="inline-flex min-h-9 items-center font-semibold text-accent-text hover:underline pointer-coarse:min-h-11">
                  {t('console.userDetail.seeInvites')}
                </Link>
              </p>
              <div className="mt-1">
                <ReferralSwitch userId={profile.id} blocked={data.referral.blocked} canEdit={canEdit} onChanged={(blocked) => patch((d) => ({ ...d, referral: { ...d.referral, blocked } }))} />
              </div>
              <div>
                <WhatsappSwitch userId={profile.id} blocked={profile.whatsappBlocked} canEdit={canEdit} onChanged={(blocked) => patch((d) => ({ ...d, profile: { ...d.profile, whatsappBlocked: blocked } }))} />
              </div>
              </div>
            )}
            {showContact && (
            <div className="mt-3 flex flex-wrap gap-2">
              <a
                href={whatsappLink(profile.phone, t('console.userDetail.whatsappText', { name: profile.name }))}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-10 pointer-coarse:h-11 items-center gap-2 rounded-[10px] border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-ink hover:border-line-strong hover:bg-surface-2"
              >
                <MessageCircle className="size-4 text-ok" aria-hidden />
                {t('console.userDetail.whatsapp')}
              </a>
              <a href={`tel:${profile.phone}`} className="inline-flex h-10 pointer-coarse:h-11 items-center gap-2 rounded-[10px] border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-ink hover:border-line-strong hover:bg-surface-2">
                <Phone className="size-4 text-ink-3" aria-hidden />
                <span dir="ltr" className="tnum">{profile.phone}</span>
              </a>
              <a href={`mailto:${profile.email}`} className="inline-flex h-10 pointer-coarse:h-11 min-w-0 items-center gap-2 rounded-[10px] border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-ink hover:border-line-strong hover:bg-surface-2">
                <Mail className="size-4 shrink-0 text-ink-3" aria-hidden />
                <span dir="ltr" className="truncate">{profile.email}</span>
              </a>
            </div>
            )}
          </div>
          {items.length > 0 && (
            <Menu
              trigger={
                <Button variant="primary" icon={<ChevronDown className="size-4" aria-hidden />} className="flex-row-reverse">
                  {t('console.userDetail.actions')}
                </Button>
              }
              items={items}
            />
          )}
        </div>
        {profile.status === 'suspended' && (
          <Callout tone="danger" className="mt-4">
            {t('console.userDetail.suspendedBanner')}
            {profile.suspendedReason ? ` ${t('console.userDetail.suspendedReason', { reason: profile.suspendedReason })}` : ''}
          </Callout>
        )}
      </Card>

      <Tabs.Root value={tab} onValueChange={(v) => patchQ({ tab: v })}>
        <Tabs.List aria-label={t('console.userDetail.sections')} className="no-scrollbar -mx-4 mb-5 flex gap-1 overflow-x-auto border-b border-line px-4 sm:mx-0 sm:px-0">
          {tabs.map((id2) => (
            <Tabs.Trigger
              key={id2}
              value={id2}
              className={cx(
                'relative inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap px-3.5 text-[14px] font-semibold text-ink-3 transition-colors duration-150 hover:text-ink',
                'data-[state=active]:text-ink after:absolute after:inset-x-2 after:bottom-[-1px] after:h-0.5 after:rounded-full after:bg-transparent data-[state=active]:after:bg-accent',
              )}
            >
              {t(`console.userDetail.tab.${id2}`)}
              {id2 === 'wallet' && data.wallet.reuseFlags > 0 && <span aria-label={t('console.wallet.reuseFlags')} className="rounded-full bg-warn-soft px-1.5 text-[11px] font-bold text-warn tnum">{data.wallet.reuseFlags}</span>}
              {id2 === 'notes' && data.notes.length > 0 && <span className="rounded-full bg-surface-2 px-1.5 text-[11px] tnum">{data.notes.length}</span>}
              {id2 === 'payments' && data.requests.some((r) => r.status === 'pending') && <span aria-label={t('console.userDetail.hasPending')} className="size-2 rounded-full bg-warn" />}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="overview" className="outline-none">
          <OverviewTab data={data} showContact={showContact} showBilling={showBilling} />
        </Tabs.Content>
        <Tabs.Content value="activity" className="outline-none">
          <Section title={t('console.userDetail.tab.activity')} description={t('console.userDetail.activityHint')}>
            <Timeline userId={profile.id} initial={data.timeline.items} initialCursor={data.timeline.nextCursor} />
          </Section>
        </Tabs.Content>
        <Tabs.Content value="subscriptions" className="outline-none">
          <SubscriptionsTab data={data} />
        </Tabs.Content>
        <Tabs.Content value="payments" className="outline-none">
          <PaymentsTab requests={data.requests} />
        </Tabs.Content>
        <Tabs.Content value="wallet" className="outline-none">
          <WalletTab userId={profile.id} canAdjust={canGrant} onChanged={(wallet) => patch((d) => ({ ...d, wallet }))} />
        </Tabs.Content>
        <Tabs.Content value="cases" className="outline-none">
          <CasesTab cases={data.cases} />
        </Tabs.Content>
        <Tabs.Content value="devices" className="outline-none">
          <DevicesTab sessions={data.sessions} canEdit={canEdit} onLogoutAll={() => setAction('logoutAll')} />
        </Tabs.Content>
        <Tabs.Content value="technical" className="outline-none">
          {showTechnical && <TechnicalTab userId={profile.id} />}
        </Tabs.Content>
        <Tabs.Content value="notes" className="outline-none">
          <NotesTab userId={profile.id} notes={data.notes} canEdit={canEdit} onChange={(notes) => patch((d) => ({ ...d, notes }))} />
        </Tabs.Content>
      </Tabs.Root>

      <UserActionDialogs action={action} detail={data} onClose={() => setAction(null)} onPatched={patch} onReload={() => void reload()} />
    </div>
  );
}

/* ------------------------------ Overview ------------------------------ */

function Meter({ value, max, label }: { value: number; max: number | null; label: string }) {
  const pct = max && max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max ?? undefined} aria-valuenow={value} className="h-2 w-full overflow-hidden rounded-full bg-surface-3">
      <div className={cx('h-full rounded-full', pct >= 100 ? 'bg-warn' : 'bg-accent')} style={{ width: `${max === null ? 0 : pct}%` }} />
    </div>
  );
}

function OverviewTab({ data, showContact, showBilling }: { data: AdminUserDetailResponse; showContact: boolean; showBilling: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const content = useContent((s) => s.doc);
  const { profile, quota } = data;
  const onTrial = !data.subscriptions.current;
  return (
    <div className="flex flex-col gap-5">
    <div className={cx('grid gap-5', showBilling && 'lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]')}>
      <Section title={t('console.userDetail.profile')}>
        <PropertyList
          items={[
            { label: t('console.userDetail.name'), value: profile.name },
            ...(showContact ? [{ label: t('console.userDetail.email'), value: profile.email, ltr: true }, { label: t('console.userDetail.phone'), value: profile.phone, ltr: true }] : []),
            { label: t('console.userDetail.role'), value: <RoleBadge role={profile.role} /> },
            { label: t('console.userDetail.joined'), value: formatStamp(profile.createdAt, lang) },
            { label: t('console.userDetail.lastLogin'), value: profile.lastLoginAt ? formatStamp(profile.lastLoginAt, lang) : t('console.userDetail.never') },
            { label: t('console.userDetail.governorate'), value: governorateLabel(t, profile.governorate) },
            { label: t('console.userDetail.city'), value: profile.city ?? '—' },
            { label: t('console.userDetail.specialty'), value: specialtyLabel(profile.mainSpecialty, lang, content) },
            { label: t('console.userDetail.clinicType'), value: clinicTypeLabel(t, profile.clinicType) },
            ...(showContact ? [{ label: t('console.userDetail.marketing'), value: profile.marketingOptIn ? t('common.yes') : t('common.no') }] : []),
          ]}
        />
      </Section>

      {showBilling && <Section title={t('console.userDetail.quota')} description={onTrial ? t('console.userDetail.quotaTrialHint') : t('console.userDetail.quotaPlanHint')}>
        <div className="flex flex-col gap-5">
          {onTrial ? (
            <div>
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <span className="text-[13px] font-semibold text-ink-3">{t('console.userDetail.trialCases')}</span>
                <span className="text-[15px] font-bold text-ink tnum">{t('console.userDetail.ofTotal', { used: quota.trial.used, limit: quota.trial.limit })}</span>
              </div>
              <Meter value={quota.trial.used} max={quota.trial.limit} label={t('console.userDetail.trialCases')} />
              {quota.trial.override !== null && <p className="mt-2 text-[12.5px] text-ink-3">{t('console.userDetail.trialOverride', { limit: quota.trial.override })}</p>}
            </div>
          ) : (
            <div>
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <span className="text-[13px] font-semibold text-ink-3">{t(quota.period === 'year' ? 'console.userDetail.yearPool' : 'console.userDetail.thisPeriod')}</span>
                <span className="text-[15px] font-bold text-ink tnum">{quota.monthlyLimit === null ? `${quota.usedThisPeriod} · ${t('console.userDetail.unlimited')}` : t('console.userDetail.ofTotal', { used: quota.usedThisPeriod, limit: quota.monthlyLimit })}</span>
              </div>
              <Meter value={quota.usedThisPeriod} max={quota.monthlyLimit} label={t(quota.period === 'year' ? 'console.userDetail.yearPool' : 'console.userDetail.thisPeriod')} />
              {quota.periodStart && quota.periodEnd && <p className="mt-2 text-[12.5px] text-ink-3">{t('console.userDetail.period', { from: formatDay(quota.periodStart, lang), to: formatDay(quota.periodEnd, lang) })}</p>}
            </div>
          )}
          <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-3.5 py-3">
            <div>
              <div className="text-[13px] font-semibold text-ink-2">{t('console.userDetail.bonus')}</div>
              <div className="text-[12.5px] text-ink-3">{t('console.userDetail.bonusHint', { granted: quota.bonusGranted })}</div>
            </div>
            <span className="text-[20px] font-bold text-ink tnum">{formatNumber(quota.bonusRemaining, lang)}</span>
          </div>
        </div>
      </Section>}
    </div>
      <UserFeatures userId={profile.id} />
    </div>
  );
}

/* ------------------------------ Subscriptions ------------------------------ */

function SubscriptionsTab({ data }: { data: AdminUserDetailResponse }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { current, scheduled, history } = data.subscriptions;
  const columns: Column<AdminSubscriptionDto>[] = [
    { id: 'plan', header: t('console.subs.colPlan'), card: 'title', cell: (s) => <span className="font-semibold text-ink">{pickText(s.planName, lang)} <span className="font-normal text-ink-3">· {t(`subscription.${s.billing}`)}</span></span> },
    { id: 'status', header: t('console.subs.colStatus'), cell: (s) => <SubscriptionStatusBadge status={s.status} /> },
    { id: 'period', header: t('console.subs.colPeriod'), cell: (s) => <span className="whitespace-nowrap text-[13px] text-ink-2">{formatDay(s.startsAt, lang)} → {formatDay(s.endsAt, lang)}</span> },
    { id: 'paid', header: t('console.subs.colPaid'), cell: (s) => <span className="tnum">{s.source === 'admin' ? t('console.subs.free') : formatEgp(s.pricePaid, lang)}</span> },
    { id: 'source', header: t('console.subs.colSource'), cell: (s) => <Badge tone={s.source === 'admin' ? 'warn' : 'neutral'}>{t(`console.subs.source.${s.source}`)}</Badge> },
    { id: 'ended', header: t('console.subs.colEnded'), cell: (s) => <span className="text-[13px] text-ink-3">{endedReasonLabel(t, s.endedReason)}</span> },
  ];
  const rows = [...(current ? [current] : []), ...scheduled, ...history];
  return (
    <div className="flex flex-col gap-5">
      {!current && <Callout>{t('console.userDetail.noCurrentPlan')}</Callout>}
      <DataTable
        caption={t('console.userDetail.tab.subscriptions')}
        columns={columns}
        rows={rows}
        rowKey={(s) => s.id}
        empty={<EmptyState title={t('console.userDetail.noSubscriptions')} />}
      />
    </div>
  );
}

/* ------------------------------ Payments ------------------------------ */

function PaymentsTab({ requests }: { requests: AdminPaymentRequestDto[] }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const columns: Column<AdminPaymentRequestDto>[] = [
    { id: 'item', header: t('console.requests.colItem'), card: 'title', cell: (r) => <span className="font-semibold text-ink">{requestTitle(r, lang)}</span> },
    { id: 'amount', header: t('console.requests.colAmount'), cell: (r) => <span className="font-bold tnum">{formatEgp(r.amount, lang)}</span> },
    { id: 'status', header: t('console.requests.colStatus'), cell: (r) => <StatusBadge status={r.status} /> },
    { id: 'ref', header: t('admin.reference'), cell: (r) => <Link to={`/admin/requests?q=${encodeURIComponent(r.referenceCode)}&status=all`} dir="ltr" className="font-semibold text-accent-text hover:underline tnum">{r.referenceCode}</Link> },
    { id: 'method', header: t('admin.method'), cell: (r) => (r.method === 'instapay' ? t('checkout.instapay') : t('checkout.vodafone')) },
    { id: 'date', header: t('admin.submitted'), cell: (r) => <span className="whitespace-nowrap text-[13px] text-ink-2">{formatStamp(r.createdAt, lang)}</span> },
    { id: 'receipt', header: t('admin.colReceipt'), cell: (r) => <ReceiptThumb request={r} size="sm" caption={`${r.referenceCode} · ${r.user.name}`} /> },
  ];
  return <DataTable caption={t('console.userDetail.tab.payments')} columns={columns} rows={requests} rowKey={(r) => r.id} empty={<EmptyState title={t('console.userDetail.noRequests')} />} />;
}

/* ------------------------------ Cases ------------------------------ */

function CasesTab({ cases }: { cases: AdminCaseDto[] }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const content = useContent((s) => s.doc);
  const [sort, setSort] = useState<SortState | null>({ id: 'createdAt', dir: 'desc' });
  const rows = sortRows(cases, sort, (c, id) => (id === 'createdAt' ? c.createdAt : id === 'exportCount' ? c.exportCount : id === 'lastExportedAt' ? c.lastExportedAt : id === 'specialty' ? specialtyLabel(c.specialty, lang, content) : null), lang);
  const day = (iso: string | null) => (iso ? formatDay(iso, lang) : '—');
  const columns: Column<AdminCaseDto>[] = [
    {
      id: 'specialty',
      header: t('console.userDetail.caseSpecialty'),
      sortable: true,
      card: 'title',
      cell: (c) => (
        <span>
          <span className="font-semibold text-ink">{specialtyLabel(c.specialty, lang, content)}</span>
          <span className="block text-[12.5px] text-ink-3">{caseTypeLabel(c.specialty, c.caseTypeIndex, content) ?? (c.caseTypeIndex !== null ? t('console.userDetail.caseTypeIndex', { n: c.caseTypeIndex + 1 }) : '—')}</span>
        </span>
      ),
    },
    { id: 'status', header: t('console.userDetail.caseStatus'), cell: (c) => (c.deletedAt ? <Badge tone="danger">{t('console.userDetail.deleted')}</Badge> : <Badge tone="neutral">{t(`status.${c.status}`, { defaultValue: c.status })}</Badge>) },
    { id: 'createdAt', header: t('console.userDetail.caseCreated'), sortable: true, firstSort: 'desc', cell: (c) => <span className="whitespace-nowrap text-[13px]">{day(c.createdAt)}</span> },
    { id: 'firstExportedAt', header: t('console.userDetail.caseFirstExport'), cell: (c) => <span className="whitespace-nowrap text-[13px]">{day(c.firstExportedAt)}</span> },
    { id: 'lastExportedAt', header: t('console.userDetail.caseLastExport'), sortable: true, firstSort: 'desc', cell: (c) => <span className="whitespace-nowrap text-[13px]">{day(c.lastExportedAt)}</span> },
    { id: 'exportCount', header: t('console.userDetail.caseExports'), sortable: true, firstSort: 'desc', align: 'end', cell: (c) => <span className="tnum">{c.exportCount}</span> },
    { id: 'formats', header: t('console.userDetail.caseFormats'), cell: (c) => (c.formats.length ? <span className="flex flex-wrap gap-1">{c.formats.map((f) => <Badge key={f}>{f.toUpperCase()}</Badge>)}</span> : '—') },
    { id: 'photos', header: t('console.userDetail.casePhotos'), align: 'end', cell: (c) => <span className="tnum">{c.photoCount}</span> },
    { id: 'slides', header: t('console.userDetail.caseSlides'), align: 'end', cell: (c) => <span className="tnum">{c.slideCount}</span> },
  ];
  return (
    <div className="flex flex-col gap-4">
      <Callout>
        <span className="inline-flex items-start gap-2">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t('console.userDetail.casesPrivacy')}
        </span>
      </Callout>
      <DataTable caption={t('console.userDetail.tab.cases')} columns={columns} rows={rows} rowKey={(c) => c.caseUuid} sort={sort} onSort={setSort} empty={<EmptyState title={t('console.userDetail.noCases')} />} />
    </div>
  );
}

/* ------------------------------ Devices ------------------------------ */

function DevicesTab({ sessions, canEdit, onLogoutAll }: { sessions: AdminSessionDto[]; canEdit: boolean; onLogoutAll: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const columns: Column<AdminSessionDto>[] = [
    { id: 'device', header: t('console.userDetail.device'), card: 'title', cell: (s) => <span><span className="font-semibold text-ink">{s.deviceLabel ?? t('console.userDetail.unknownDevice')}</span>{s.userAgent && <span dir="ltr" className="block max-w-[26rem] truncate text-start text-[12px] text-ink-3 rtl:text-right">{s.userAgent}</span>}</span> },
    { id: 'ip', header: 'IP', cell: (s) => <span dir="ltr" className="tnum">{s.ip ?? '—'}</span> },
    { id: 'created', header: t('console.userDetail.signedIn'), cell: (s) => <span className="whitespace-nowrap text-[13px]">{formatStamp(s.createdAt, lang)}</span> },
    { id: 'last', header: t('console.userDetail.lastUsed'), cell: (s) => <span className="whitespace-nowrap text-[13px]">{formatStamp(s.lastUsedAt, lang)}</span> },
    { id: 'expires', header: t('console.userDetail.expires'), cell: (s) => <span className="whitespace-nowrap text-[13px]">{formatDay(s.expiresAt, lang)}</span> },
  ];
  return (
    <Section
      title={t('console.userDetail.tab.devices')}
      description={t('console.userDetail.devicesHint')}
      actions={canEdit && sessions.length > 0 ? <Button variant="secondary" onClick={onLogoutAll}>{t('console.userActions.logoutAll')}</Button> : undefined}
      bodyClassName="p-0 sm:p-0"
    >
      <DataTable caption={t('console.userDetail.tab.devices')} columns={columns} rows={sessions} rowKey={(s) => s.id} empty={<EmptyState icon={<UserRound className="size-6" aria-hidden />} title={t('console.userDetail.noSessions')} />} className="border-0 !rounded-none" />
    </Section>
  );
}

/* ------------------------------ Notes ------------------------------ */

function NotesTab({ userId, notes, canEdit, onChange }: { userId: string; notes: AdminNoteDto[]; canEdit: boolean; onChange: (notes: AdminNoteDto[]) => void }): ReactNode {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const add = async () => {
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      const note = await adminApi.users.addNote(userId, value);
      onChange([note, ...notes]);
      setText('');
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (n: AdminNoteDto) => {
    if (!(await confirmDialog({ title: t('console.userDetail.deleteNoteTitle'), body: t('console.userDetail.deleteNoteBody'), confirmLabel: t('common.delete'), danger: true }))) return;
    try {
      await adminApi.users.deleteNote(userId, n.id);
      onChange(notes.filter((x) => x.id !== n.id));
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {canEdit && (
        <Section title={t('console.userDetail.addNote')} description={t('console.userDetail.notesHint')}>
          <Field label={t('console.userDetail.noteLabel')} htmlFor="new-note" aside={<span className="text-[12px] text-ink-3 tnum">{text.trim().length}/2000</span>}>
            <Textarea id="new-note" value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} />
          </Field>
          <div className="mt-3 flex justify-end">
            <Button variant="primary" loading={busy} disabled={!text.trim()} onClick={() => void add()}>
              {t('console.userDetail.saveNote')}
            </Button>
          </div>
        </Section>
      )}
      {notes.length === 0 ? (
        <Card>
          <EmptyState title={t('console.userDetail.noNotes')} body={t('console.userDetail.noNotesBody')} />
        </Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {notes.map((n) => (
            <li key={n.id}>
              <Card className="p-4">
                <p className="whitespace-pre-wrap break-words text-[14.5px] leading-relaxed text-ink">{n.text}</p>
                <div className="mt-3 flex items-center justify-between gap-3 text-[12.5px] text-ink-3">
                  <span>
                    {n.author?.name ?? t('console.userDetail.unknownAuthor')} · {formatStamp(n.createdAt, lang)}
                  </span>
                  {canEdit && (
                    <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => void remove(n)}>
                      {t('common.delete')}
                    </Button>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
