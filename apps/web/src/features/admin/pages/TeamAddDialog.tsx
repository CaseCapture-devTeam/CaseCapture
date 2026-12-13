import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, RefreshCw, Search, UserCheck } from 'lucide-react';
import type { AdminUserRowDto, PlanDto, StaffInviteDto, StaffRole, StaffMemberDto } from '@casecapture/shared';
import { useAutoFocus } from '@/lib/hooks';
import { billingApi } from '@/features/billing/api';
import { Button, Field, Input, Segmented, cx, inputCls } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { useAdmin } from '../access';
import { errorCodeOf, errorText, fieldErrorText, fieldErrorsOf, saveErrorText } from '../errors';
import { formatDay } from '../format';
import { DEFAULT_NEW_ROLE, canSearch, accountWithEmail, candidateQuery, looksLikeEmail, roleOptions, type AddWay } from '../teamLogic';
import { PlanBadge } from '../ui/badges';
import { Callout } from '../ui/States';
import { useDebounced } from '../ui/hooks';

type Plans = Pick<PlanDto, 'code' | 'name'>[];
type SearchState = { kind: 'idle' } | { kind: 'loading' } | { kind: 'error' } | { kind: 'done'; items: AdminUserRowDto[] };

/**
 * Team → "Invite someone". Two ways to add a person: give a console role to a dentist who already has an account (search, pick, choose the
 * role, confirm: it works at once), or invite someone new by email (the invitation flow). Typing an email in the invite form that already
 * belongs to an active dentist offers a one-click switch to the first way.
 */
export function AddMemberDialog({
  open,
  onClose,
  onInvited,
  onPromoted,
}: {
  open: boolean;
  onClose: () => void;
  onInvited: (i: StaffInviteDto) => void;
  onPromoted: (m: StaffMemberDto) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const autoFocus = useAutoFocus();
  const myRole = useAdmin((s) => s.me?.role);

  const [way, setWay] = useState<AddWay>('existing');
  const [role, setRole] = useState<StaffRole>(DEFAULT_NEW_ROLE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plans, setPlans] = useState<Plans | null>(null);

  // way 1: someone who already has an account
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<SearchState>({ kind: 'idle' });
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<AdminUserRowDto | null>(null);

  // way 2: someone new
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [matched, setMatched] = useState<AdminUserRowDto | null>(null);

  const seq = useRef(0);
  const debouncedQuery = useDebounced(query.trim(), 300);
  const debouncedEmail = useDebounced(email.trim(), 400);

  useEffect(() => {
    if (!open) return;
    setWay('existing');
    setRole(DEFAULT_NEW_ROLE);
    setBusy(false);
    setError(null);
    setQuery('');
    setSearch({ kind: 'idle' });
    setSelected(null);
    setEmail('');
    setName('');
    setErrors({});
    setMatched(null);
  }, [open]);

  // The plan names for the results (a missing list just shows the plan code).
  useEffect(() => {
    if (!open || plans) return;
    let live = true;
    billingApi
      .plans()
      .then((res) => live && setPlans(res.plans))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, plans]);

  // Way 1: search active dentist accounts (name, email or phone: the same matching as the top-bar dentist search).
  useEffect(() => {
    if (!open || way !== 'existing' || selected) return;
    if (!canSearch(debouncedQuery)) {
      seq.current++;
      setSearch({ kind: 'idle' });
      return;
    }
    const mine = ++seq.current;
    setSearch({ kind: 'loading' });
    adminApi.users
      .list(candidateQuery(debouncedQuery))
      .then((res) => mine === seq.current && setSearch({ kind: 'done', items: res.items }))
      .catch(() => mine === seq.current && setSearch({ kind: 'error' }));
  }, [open, way, selected, debouncedQuery, retry]);

  // Way 2: does the email that was typed already belong to an active dentist account?
  useEffect(() => {
    if (!open || way !== 'new' || !looksLikeEmail(debouncedEmail)) {
      setMatched(null);
      return;
    }
    let live = true;
    adminApi.users
      .list(candidateQuery(debouncedEmail))
      .then((res) => live && setMatched(accountWithEmail(res.items, debouncedEmail) ?? null))
      .catch(() => live && setMatched(null)); // the check is a nicety: the invitation itself still reports "already on the team"
    return () => {
      live = false;
    };
  }, [open, way, debouncedEmail]);

  const showMatch = way === 'new' && matched !== null && accountWithEmail([matched], email) !== undefined;
  const planName = (code: string) => plans?.find((p) => p.code === code)?.name[lang === 'ar' ? 'ar' : 'en'];

  const switchTo = (next: AddWay) => {
    setWay(next);
    setError(null);
    setErrors({});
  };

  const useMatchedAccount = () => {
    if (!matched) return;
    setQuery(matched.email);
    setSelected(matched);
    switchTo('existing');
  };

  const promote = async () => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const member = await adminApi.team.promote({ userId: selected.id, role });
      onPromoted(member);
      toast(t('console.team.promoted', { name: member.name, role: t(`console.roles.${member.role}`) }), { tone: 'ok' });
      onClose();
    } catch (e) {
      setError(errorText(t, e));
      const code = errorCodeOf(e);
      // Someone else already added them, or the account is gone/suspended: go back to the search so the owner can pick again.
      if (code === 'already_staff' || code === 'not_found') {
        setSelected(null);
        setRetry((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  };

  const invite = async () => {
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

  const canInvite = email.trim() !== '' && name.trim().length >= 2;
  const roleField = (
    <Field label={t('console.team.colRole')} htmlFor="add-role" hint={t(`console.roleHelp.${role}`)}>
      <select id="add-role" value={role} onChange={(e) => setRole(e.target.value as StaffRole)} className={cx(inputCls, 'h-11 appearance-auto py-0')}>
        {roleOptions(myRole).map((o) => (
          <option key={o.role} value={o.role} disabled={o.disabled} title={o.disabled ? t('console.team.ownerOnlyRole') : undefined}>
            {t(`console.roles.${o.role}`)}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && !o && onClose()}
      title={t('console.team.addTitle')}
      description={t('console.team.addBody')}
      size="sm"
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          {way === 'existing' ? (
            <Button variant="primary" loading={busy} disabled={!selected} icon={<UserCheck className="size-4" aria-hidden />} onClick={() => void promote()}>
              {t('console.team.confirmPromote')}
            </Button>
          ) : (
            <Button variant="primary" loading={busy} disabled={!canInvite} onClick={() => void invite()}>
              {t('console.team.sendInvite')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-2">
        <div role="group" aria-label={t('console.team.wayLabel')}>
          <Segmented
            size="lg"
            className="w-full [&>button]:flex-1"
            value={way}
            onChange={switchTo}
            options={[
              { value: 'existing', label: t('console.team.wayExisting') },
              { value: 'new', label: t('console.team.wayNew') },
            ]}
          />
        </div>

        {way === 'existing' ? (
          <div className="flex flex-col gap-4">
            {selected ? (
              <>
                <div className="flex items-start gap-3 rounded-xl border border-accent bg-accent-soft/40 p-3" aria-label={t('console.team.chosen')} role="group">
                  <div className="min-w-0 flex-1">
                    <AccountSummary account={selected} lang={lang} planName={planName(selected.planCode)} />
                  </div>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => setSelected(null)}>
                    {t('console.team.chooseOther')}
                  </Button>
                </div>
                {roleField}
                <Callout>{t('console.team.promoteNote')}</Callout>
              </>
            ) : (
              <>
                <Field label={t('console.team.searchLabel')} htmlFor="add-search" hint={t('console.team.searchHint')}>
                  <div className="relative">
                    <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-3" aria-hidden />
                    <Input
                      id="add-search"
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={t('console.team.searchPlaceholder')}
                      autoFocus={autoFocus}
                      autoComplete="off"
                      className="ps-9"
                    />
                    {search.kind === 'loading' && <Loader2 className="absolute inset-y-0 end-3 my-auto size-4 animate-spin text-ink-3 motion-reduce:animate-none" aria-label={t('common.loading')} />}
                  </div>
                </Field>
                <SearchResults state={search} query={debouncedQuery} lang={lang} planName={planName} onPick={setSelected} onRetry={() => setRetry((n) => n + 1)} />
              </>
            )}
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (canInvite && !busy) void invite();
            }}
          >
            <p className="text-[13px] text-ink-3">{t('console.team.inviteBody')}</p>
            <Field label={t('console.team.inviteName')} htmlFor="inv-name">
              <Input id="inv-name" value={name} onChange={(e) => setName(e.target.value)} className={errors.name ? '!border-danger' : undefined} aria-invalid={!!errors.name || undefined} />
              {errors.name && <p role="alert" className="text-[12.5px] font-medium text-danger">{fieldErrorText(t, errors.name)}</p>}
            </Field>
            <Field label={t('console.team.inviteEmail')} htmlFor="inv-email">
              <Input id="inv-email" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} className={cx('rtl:text-right', errors.email && '!border-danger')} aria-invalid={!!errors.email || undefined} autoComplete="off" />
              {errors.email && <p role="alert" className="text-[12.5px] font-medium text-danger">{fieldErrorText(t, errors.email)}</p>}
            </Field>
            {showMatch && matched && (
              <div role="note" className="flex flex-col gap-2 rounded-xl bg-accent-soft px-3.5 py-3 text-accent-text">
                <p className="text-[13.5px] font-semibold">{t('console.team.hasAccountTitle')}</p>
                <p className="text-[13px] leading-snug">{t('console.team.hasAccountBody', { name: matched.name })}</p>
                <div>
                  <Button size="sm" variant="secondary" icon={<UserCheck className="size-4" aria-hidden />} onClick={useMatchedAccount}>
                    {t('console.team.useAccount')}
                  </Button>
                </div>
              </div>
            )}
            {roleField}
            <button type="submit" className="sr-only" tabIndex={-1} aria-hidden>
              {t('console.team.sendInvite')}
            </button>
          </form>
        )}
        <div role="alert">{error && <Callout tone="danger">{error}</Callout>}</div>
      </div>
    </Dialog>
  );
}

function AccountSummary({ account, lang, planName }: { account: AdminUserRowDto; lang: string; planName?: string }) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="truncate text-[14.5px] font-bold text-ink">{account.name}</span>
        <PlanBadge planCode={account.planCode} name={planName} />
      </div>
      <div dir="ltr" className="truncate text-start text-[12.5px] text-ink-3 rtl:text-right">{account.email}</div>
      <div className="text-[12.5px] text-ink-3">{t('console.team.joinedOn', { date: formatDay(account.createdAt, lang) })}</div>
    </div>
  );
}

function SearchResults({
  state,
  query,
  lang,
  planName,
  onPick,
  onRetry,
}: {
  state: SearchState;
  query: string;
  lang: string;
  planName: (code: string) => string | undefined;
  onPick: (u: AdminUserRowDto) => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  if (state.kind === 'idle') return null;
  if (state.kind === 'loading') return <div role="status" aria-busy aria-label={t('common.loading')} className="h-16 animate-pulse rounded-xl bg-surface-2 motion-reduce:animate-none" />;
  if (state.kind === 'error') {
    return (
      <div className="flex flex-col items-start gap-2" role="alert">
        <Callout tone="danger" className="w-full">{t('console.team.searchFailed')}</Callout>
        <Button size="sm" variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={onRetry}>
          {t('common.retry')}
        </Button>
      </div>
    );
  }
  if (state.items.length === 0) {
    return (
      <div role="status" className="rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] text-ink-2">
        <p className="font-semibold">{t('console.team.searchNone', { q: query })}</p>
        <p className="text-ink-3">{t('console.team.searchNoneHint')}</p>
      </div>
    );
  }
  return (
    <div role="radiogroup" aria-label={t('console.team.searchResults')} className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
      {state.items.map((u) => (
        <button
          key={u.id}
          type="button"
          role="radio"
          aria-checked={false}
          onClick={() => onPick(u)}
          className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-line px-3 py-2 text-start transition-colors duration-150 hover:border-line-strong hover:bg-surface-2"
        >
          <span className="min-w-0 flex-1">
            <AccountSummary account={u} lang={lang} planName={planName(u.planCode)} />
          </span>
        </button>
      ))}
    </div>
  );
}
