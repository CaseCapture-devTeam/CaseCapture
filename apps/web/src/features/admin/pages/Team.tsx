import { useEffect, useMemo, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { useTranslation } from 'react-i18next';
import { useAutoFocus } from '@/lib/hooks';
import { KeyRound, Lock, MailPlus, MoreHorizontal, RotateCcw, ShieldAlert, ShieldCheck, UserMinus, X } from 'lucide-react';
import { PERMISSIONS, STAFF_ROLES, type Permission, type RolesResponse, type StaffInviteDto, type StaffRole, type TeamMemberDto } from '@casecapture/shared';
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, cx, inputCls } from '@/ui/primitives';
import { Dialog, Menu, confirmDialog, toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { useAdmin } from '../access';
import { errorText, fieldErrorText, fieldErrorsOf, saveErrorText } from '../errors';
import { formatDay, relativeDays } from '../format';
import { EDITABLE_ROLES, changedRoles, isDefaultRole, isOwnerOnly, permKey, resetRole, sortPermissions, togglePermission, type RoleMatrix } from '../rolesLogic';
import { DataTable, type Column } from '../ui/DataTable';
import { TapCheckbox } from '../ui/TapCheckbox';
import { RoleBadge } from '../ui/badges';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { Section } from '../ui/Section';
import { useLoader } from '../ui/hooks';
import { useUrlState } from '../ui/useUrlState';
import { SaveBar, useGroupForm } from './settings/useGroupForm';

/** The team: who has access, what role they hold, invitations, and what each role may do. */
export default function Team() {
  const { t } = useTranslation();
  const [q, patchQ] = useUrlState({ tab: 'members' });
  const tab = q.tab === 'roles' ? 'roles' : 'members';
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t('console.team.title')} subtitle={t('console.team.subtitle')} />
      <Tabs.Root value={tab} onValueChange={(v) => patchQ({ tab: v })}>
        <Tabs.List aria-label={t('console.team.title')} className="mb-5 flex gap-1 border-b border-line">
          {(['members', 'roles'] as const).map((id) => (
            <Tabs.Trigger
              key={id}
              value={id}
              className={cx(
                'relative inline-flex h-11 items-center px-4 text-[14px] font-semibold text-ink-3 transition-colors duration-150 hover:text-ink data-[state=active]:text-ink',
                'after:absolute after:inset-x-2 after:bottom-[-1px] after:h-0.5 after:rounded-full after:bg-transparent data-[state=active]:after:bg-accent',
              )}
            >
              {t(`console.team.tab.${id}`)}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="members" className="outline-none">
          <MembersTab />
        </Tabs.Content>
        <Tabs.Content value="roles" className="outline-none">
          <RolesTab />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

/* ------------------------------ members ------------------------------ */

function MembersTab() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const myId = useAdmin((s) => s.me?.user.id);
  const team = useLoader(() => adminApi.team.get(), []);
  const [inviting, setInviting] = useState(false);

  if (team.error && !team.data) return <ErrorState error={team.error} onRetry={() => void team.reload()} />;
  if (!team.data) return <LoadingBlock rows={3} />;
  const { members, invites } = team.data;

  const patchTeam = (fn: (m: TeamMemberDto[], i: StaffInviteDto[]) => [TeamMemberDto[], StaffInviteDto[]]) =>
    team.setData((cur) => {
      if (!cur) return cur;
      const [m, i] = fn(cur.members, cur.invites);
      return { members: m, invites: i };
    });

  const changeRole = async (m: TeamMemberDto, role: StaffRole) => {
    if (role === m.role) return;
    const ok = await confirmDialog({
      title: t('console.team.changeRoleTitle', { name: m.name }),
      body: t('console.team.changeRoleBody', { from: t(`console.roles.${m.role}`), to: t(`console.roles.${role}`) }),
      confirmLabel: t('console.team.changeRole'),
      danger: m.role === 'owner',
    });
    if (!ok) return;
    try {
      await adminApi.team.changeRole(m.id, role);
      patchTeam((ms, is) => [ms.map((x) => (x.id === m.id ? { ...x, role } : x)), is]);
      toast(t('console.team.roleChanged', { name: m.name }), { tone: 'ok' });
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    }
  };

  const resetMfa = async (m: TeamMemberDto) => {
    if (!(await confirmDialog({ title: t('console.team.resetMfaTitle', { name: m.name }), body: t('console.team.resetMfaBody'), confirmLabel: t('console.team.resetMfa'), danger: true }))) return;
    try {
      await adminApi.team.resetMfa(m.id);
      patchTeam((ms, is) => [ms.map((x) => (x.id === m.id ? { ...x, mfaEnabled: false } : x)), is]);
      toast(t('console.team.mfaReset', { name: m.name }), { tone: 'ok' });
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    }
  };

  const remove = async (m: TeamMemberDto) => {
    if (!(await confirmDialog({ title: t('console.team.removeTitle', { name: m.name }), body: t('console.team.removeBody'), confirmLabel: t('console.team.remove'), danger: true }))) return;
    try {
      await adminApi.team.remove(m.id);
      patchTeam((ms, is) => [ms.filter((x) => x.id !== m.id), is]);
      toast(t('console.team.removed', { name: m.name }), { tone: 'ok' });
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    }
  };

  const revoke = async (i: StaffInviteDto) => {
    if (!(await confirmDialog({ title: t('console.team.revokeTitle', { email: i.email }), body: t('console.team.revokeBody'), confirmLabel: t('console.team.revoke'), danger: true }))) return;
    try {
      await adminApi.team.revokeInvite(i.id);
      patchTeam((ms, is) => [ms, is.filter((x) => x.id !== i.id)]);
      toast(t('console.team.revoked'), { tone: 'ok' });
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    }
  };

  const columns: Column<TeamMemberDto>[] = [
    {
      id: 'name',
      header: t('console.team.colMember'),
      card: 'title',
      cell: (m) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[14.5px] font-bold text-ink">{m.name}</span>
            {m.id === myId && <Badge tone="accent">{t('console.team.you')}</Badge>}
            {m.status === 'suspended' && <Badge tone="danger">{t('console.status.suspended')}</Badge>}
          </div>
          <div dir="ltr" className="truncate text-start text-[12.5px] text-ink-3 rtl:text-right">{m.email}</div>
        </div>
      ),
    },
    {
      id: 'role',
      header: t('console.team.colRole'),
      cell: (m) =>
        m.id === myId ? (
          <RoleBadge role={m.role} />
        ) : (
          <select
            aria-label={t('console.team.roleOf', { name: m.name })}
            value={m.role}
            onChange={(e) => void changeRole(m, e.target.value as StaffRole)}
            className={cx(inputCls, 'h-10 w-40 appearance-auto py-0')}
          >
            {STAFF_ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`console.roles.${r}`)}
              </option>
            ))}
          </select>
        ),
    },
    {
      id: 'mfa',
      header: t('console.team.colMfa'),
      cell: (m) =>
        m.mfaEnabled ? (
          <Badge tone="ok">
            <ShieldCheck className="size-3" aria-hidden />
            {t('console.team.mfaOn')}
          </Badge>
        ) : (
          <Badge tone="warn">
            <ShieldAlert className="size-3" aria-hidden />
            {t('console.team.mfaOff')}
          </Badge>
        ),
    },
    { id: 'last', header: t('console.team.colLastLogin'), cell: (m) => <span className="whitespace-nowrap text-[13px] text-ink-2">{m.lastLoginAt ? relativeDays(m.lastLoginAt, lang) : t('console.userDetail.never')}</span> },
    {
      id: 'actions',
      header: <span className="sr-only">{t('console.table.actions')}</span>,
      align: 'end',
      card: 'hide',
      cell: (m) =>
        m.id === myId ? null : (
          <Menu
            trigger={
              <Button size="sm" variant="ghost" className="!px-2" aria-label={t('console.team.actionsFor', { name: m.name })}>
                <MoreHorizontal className="size-5" aria-hidden />
              </Button>
            }
            items={[
              { label: t('console.team.resetMfa'), icon: <KeyRound />, onSelect: () => void resetMfa(m), disabled: !m.mfaEnabled },
              { label: t('console.team.remove'), icon: <UserMinus />, onSelect: () => void remove(m), danger: true, separatorBefore: true },
            ]}
          />
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex justify-end">
        <Button variant="primary" icon={<MailPlus className="size-4" aria-hidden />} onClick={() => setInviting(true)}>
          {t('console.team.invite')}
        </Button>
      </div>
      <DataTable caption={t('console.team.tab.members')} columns={columns} rows={members} rowKey={(m) => m.id} empty={<EmptyState title={t('console.team.empty')} />} />

      <Section title={t('console.team.pending')} description={t('console.team.pendingHint')}>
        {invites.length === 0 ? (
          <p className="text-[14px] text-ink-3">{t('console.team.noInvites')}</p>
        ) : (
          <ul className="divide-y divide-line">
            {invites.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[14.5px] font-bold text-ink">{i.name}</span>
                    <RoleBadge role={i.role} />
                    {i.expired && <Badge tone="warn">{t('console.team.expired')}</Badge>}
                  </div>
                  <p dir="ltr" className="text-start text-[12.5px] text-ink-3 rtl:text-right">{i.email}</p>
                  <p className="text-[12.5px] text-ink-3">
                    {i.expired ? t('console.team.expiredOn', { date: formatDay(i.expiresAt, lang) }) : t('console.team.expiresOn', { date: formatDay(i.expiresAt, lang) })}
                    {i.invitedBy ? ` · ${t('console.team.invitedBy', { name: i.invitedBy.name })}` : ''}
                  </p>
                </div>
                <Button size="sm" variant="secondary" className="text-danger" icon={<X className="size-4" aria-hidden />} onClick={() => void revoke(i)}>
                  {t('console.team.revoke')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <InviteDialog
        open={inviting}
        onClose={() => setInviting(false)}
        onInvited={(inv) => patchTeam((ms, is) => [ms, [inv, ...is.filter((x) => x.email !== inv.email)]])}
      />
    </div>
  );
}

function InviteDialog({ open, onClose, onInvited }: { open: boolean; onClose: () => void; onInvited: (i: StaffInviteDto) => void }) {
  const { t } = useTranslation();
  const autoFocus = useAutoFocus();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<StaffRole>('viewer');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setEmail('');
      setName('');
      setRole('viewer');
      setErrors({});
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const submit = async () => {
    setBusy(true);
    setErrors({});
    setError(null);
    try {
      const inv = await adminApi.team.invite({ email: email.trim(), name: name.trim(), role });
      onInvited(inv);
      toast(t('console.team.invited', { email: inv.email }), { tone: 'ok' });
      onClose();
    } catch (e) {
      setErrors(fieldErrorsOf(e));
      setError(saveErrorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && !o && onClose()}
      title={t('console.team.inviteTitle')}
      description={t('console.team.inviteBody')}
      size="sm"
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!email.trim() || name.trim().length < 2} onClick={() => void submit()}>
            {t('console.team.sendInvite')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim() && name.trim().length >= 2) void submit();
        }}
      >
        <Field label={t('console.team.inviteName')} htmlFor="inv-name">
          <Input id="inv-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus={autoFocus} className={errors.name ? '!border-danger' : undefined} aria-invalid={!!errors.name || undefined} />
          {errors.name && <p role="alert" className="text-[12.5px] font-medium text-danger">{fieldErrorText(t, errors.name)}</p>}
        </Field>
        <Field label={t('console.team.inviteEmail')} htmlFor="inv-email">
          <Input id="inv-email" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} className={cx('rtl:text-right', errors.email && '!border-danger')} aria-invalid={!!errors.email || undefined} autoComplete="off" />
          {errors.email && <p role="alert" className="text-[12.5px] font-medium text-danger">{fieldErrorText(t, errors.email)}</p>}
        </Field>
        <Field label={t('console.team.colRole')} htmlFor="inv-role" hint={t(`console.roleHelp.${role}`)}>
          <select id="inv-role" value={role} onChange={(e) => setRole(e.target.value as StaffRole)} className={cx(inputCls, 'h-11 appearance-auto py-0')}>
            {STAFF_ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`console.roles.${r}`)}
              </option>
            ))}
          </select>
        </Field>
        <div role="alert">{error && <Callout tone="danger">{error}</Callout>}</div>
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden>
          {t('console.team.sendInvite')}
        </button>
      </form>
    </Dialog>
  );
}

/* ------------------------------ roles ------------------------------ */

function RolesTab() {
  const { t } = useTranslation();
  const roles = useLoader(() => adminApi.team.roles(), []);
  if (roles.error && !roles.data) return <ErrorState error={roles.error} onRetry={() => void roles.reload()} />;
  if (!roles.data) return <LoadingBlock rows={2} />;
  return <RoleMatrixEditor data={roles.data} onSaved={roles.setData} key={JSON.stringify(roles.data.roles)} label={t('console.team.tab.roles')} />;
}

const toMatrix = (r: Record<StaffRole, Permission[]>): RoleMatrix => Object.fromEntries(EDITABLE_ROLES.map((role) => [role, sortPermissions(r[role] ?? [])])) as RoleMatrix;

function RoleMatrixEditor({ data, onSaved, label }: { data: RolesResponse; onSaved: (d: RolesResponse) => void; label: string }) {
  const { t } = useTranslation();
  const myRole = useAdmin((s) => s.me?.role);
  const canEdit = myRole === 'owner';
  const saved = useMemo(() => toMatrix(data.roles), [data.roles]);
  const defaults = useMemo(() => toMatrix(data.defaults), [data.defaults]);
  const form = useGroupForm<RoleMatrix>(
    saved,
    async (draft) => {
      const res = await adminApi.team.saveRoles(changedRoles(draft, saved));
      onSaved(res);
      return toMatrix(res.roles);
    },
    t('console.team.rolesSaved'),
  );
  const { draft, setDraft } = form;

  return (
    <div className="flex flex-col gap-5">
      {!canEdit && <Callout>{t('console.team.rolesOwnerOnly')}</Callout>}
      <Callout>{t('console.team.rolesHint')}</Callout>
      <Card className="overflow-hidden">
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-[13.5px]">
            <caption className="sr-only">{label}</caption>
            <thead className="border-b border-line bg-surface-2/70">
              <tr>
                <th scope="col" className="sticky start-0 bg-surface-2 px-4 py-3 text-start text-[12px] font-bold uppercase tracking-[0.05em] text-ink-3">{t('console.team.permission')}</th>
                <th scope="col" className="px-2 py-3 text-center">
                  <RoleBadge role="owner" />
                </th>
                {EDITABLE_ROLES.map((r) => (
                  <th key={r} scope="col" className="px-2 py-3 text-center">
                    <div className="flex flex-col items-center gap-1">
                      <RoleBadge role={r} />
                      {canEdit && (
                        <button
                          type="button"
                          disabled={isDefaultRole(draft, defaults, r)}
                          onClick={() => setDraft((d) => resetRole(d, defaults, r))}
                          className="inline-flex min-h-7 items-center gap-1 text-[11.5px] font-semibold text-accent-text hover:underline disabled:pointer-events-none disabled:text-ink-3 disabled:no-underline disabled:opacity-60"
                        >
                          <RotateCcw className="size-3" aria-hidden />
                          {t('console.team.resetDefaults')}
                        </button>
                      )}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PERMISSIONS.map((p, idx) => (
                  <tr key={p} className={cx('border-line', idx > 0 && p.split('.')[0] !== PERMISSIONS[idx - 1].split('.')[0] && 'border-t')}>
                    <th scope="row" className="sticky start-0 bg-surface px-4 py-2.5 text-start font-medium text-ink">
                      <span className="block">{t(`console.perm.${permKey(p)}`)}</span>
                      <span dir="ltr" className="block text-start text-[11.5px] text-ink-3 rtl:text-right">
                        {p}
                        {isOwnerOnly(p) && <span className="ms-1.5 rounded bg-surface-2 px-1 py-0.5 font-sans text-[10.5px] font-semibold">{t('console.team.ownerOnly')}</span>}
                      </span>
                    </th>
                    <td className="px-2 py-2.5 text-center">
                      <span className="inline-grid size-6 place-items-center rounded bg-accent text-on-accent" aria-label={t('console.team.alwaysAllowed')}>
                        <Lock className="size-3" aria-hidden />
                      </span>
                    </td>
                    {EDITABLE_ROLES.map((r) => {
                      const on = draft[r].includes(p);
                      const locked = !canEdit || isOwnerOnly(p);
                      return (
                        <td key={r} className="px-2 py-2.5 text-center">
                          <TapCheckbox
                            type="checkbox"
                            checked={on}
                            disabled={locked}
                            aria-label={t('console.team.cellLabel', { role: t(`console.roles.${r}`), permission: t(`console.perm.${permKey(p)}`) })}
                            onChange={() => setDraft((d) => togglePermission(d, r, p))}
                            className="size-[18px] accent-[var(--accent)] disabled:opacity-40"
                          />
                        </td>
                      );
                    })}
                  </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <SaveBar form={form} disabled={!canEdit} />
    </div>
  );
}
