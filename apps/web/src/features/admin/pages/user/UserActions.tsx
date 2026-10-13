import { FieldBlock, FormFields } from '@/ui/formField';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { AdminUserDetailResponse, BillingCycle, PlanDto } from '@casecapture/shared';
import { BILLING_CYCLES } from '@casecapture/shared';
import { Checkbox, Field, Input, inputCls } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { billingApi } from '@/features/billing/api';
import { adminApi } from '../../api';
import { fieldErrorText } from '../../errors';
import { pickText } from '../../labels';
import { looksLikeEmail } from '../../teamLogic';
import { ConfirmWithReason } from '../../ui/ConfirmWithReason';
import { useLoader } from '../../ui/hooks';

export type UserAction = 'suspend' | 'reactivate' | 'logoutAll' | 'resetLink' | 'correctEmail' | 'trialLimit' | 'bonus' | 'grantPlan' | 'extend' | 'delete';

/** Whole-number field with its own error line (used for days, cases and limits in the dialogs). */
function NumberField({ label, value, onChange, error, hint, min = 1, max, id }: { label: string; value: string; onChange: (v: string) => void; error?: string; hint?: string; min?: number; max?: number; id: string }) {
  return (
    <Field label={label} htmlFor={id} hint={error ? undefined : hint}>
      <Input id={id} type="number" inputMode="numeric" min={min} max={max} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error || undefined} className={error ? '!border-danger' : undefined} dir="ltr" />
      {error && (
        <p role="alert" className="text-[12.5px] font-medium text-danger">
          {error}
        </p>
      )}
    </Field>
  );
}

const asInt = (v: string): number | null => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : null);

/**
 * Every action on a dentist's account, each in its own confirm dialog (with a reason where the audit log needs one).
 * `onChanged` receives what to update on screen; the server has already saved it when it is called.
 */
export function UserActionDialogs({
  action,
  detail,
  onClose,
  onPatched,
  onReload,
}: {
  action: UserAction | null;
  detail: AdminUserDetailResponse;
  onClose: () => void;
  onPatched: (patch: (d: AdminUserDetailResponse) => AdminUserDetailResponse) => void;
  onReload: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const nav = useNavigate();
  const { profile } = detail;
  const id = profile.id;
  const open = (a: UserAction) => action === a;
  const close = (o: boolean) => !o && onClose();

  /* trial limit */
  const [limitText, setLimitText] = useState('');
  const [useDefaultLimit, setUseDefaultLimit] = useState(false);
  /* correct e-mail */
  const [emailText, setEmailText] = useState('');
  /* bonus */
  const [bonusText, setBonusText] = useState('10');
  /* extend */
  const [extendText, setExtendText] = useState('30');
  /* grant plan */
  const plans = useLoader(async () => (await billingApi.plans()).plans, []);
  const [planCode, setPlanCode] = useState('');
  const [billing, setBilling] = useState<BillingCycle>('monthly');
  const [daysText, setDaysText] = useState('30');
  const [queue, setQueue] = useState(false);

  useEffect(() => {
    if (action === 'trialLimit') {
      setLimitText(String(detail.quota.trial.limit));
      setUseDefaultLimit(false);
    }
    if (action === 'correctEmail') setEmailText('');
    if (action === 'bonus') setBonusText('10');
    if (action === 'extend') setExtendText('30');
    if (action === 'grantPlan') {
      setBilling('monthly');
      setDaysText('30');
      setQueue(false);
    }
  }, [action, detail.quota.trial.limit]);
  useEffect(() => {
    if (!planCode && plans.data?.length) setPlanCode(plans.data[0].code);
  }, [plans.data, planCode]);

  const hasCurrentPlan = !!detail.subscriptions.current;
  const planOptions: PlanDto[] = useMemo(() => plans.data ?? [], [plans.data]);
  const done = (key: string) => toast(t(`console.userActions.done.${key}`, { name: profile.name }), { tone: 'ok' });

  return (
    <>
      <ConfirmWithReason
        open={open('suspend')}
        onOpenChange={close}
        title={t('console.userActions.suspendTitle', { name: profile.name })}
        description={t('console.userActions.suspendBody')}
        confirmLabel={t('console.userActions.suspend')}
        danger
        onConfirm={async (reason) => {
          await adminApi.users.suspend(id, reason);
          onPatched((d) => ({ ...d, profile: { ...d.profile, status: 'suspended', suspendedReason: reason } }));
          done('suspend');
        }}
      />

      <ConfirmWithReason
        open={open('reactivate')}
        onOpenChange={close}
        title={t('console.userActions.reactivateTitle', { name: profile.name })}
        description={t('console.userActions.reactivateBody')}
        confirmLabel={t('console.userActions.reactivate')}
        reason="none"
        onConfirm={async () => {
          await adminApi.users.reactivate(id);
          onPatched((d) => ({ ...d, profile: { ...d.profile, status: 'active', suspendedReason: null } }));
          done('reactivate');
        }}
      />

      <ConfirmWithReason
        open={open('logoutAll')}
        onOpenChange={close}
        title={t('console.userActions.logoutAllTitle', { name: profile.name })}
        description={t('console.userActions.logoutAllBody')}
        confirmLabel={t('console.userActions.logoutAll')}
        reason="none"
        danger
        onConfirm={async () => {
          await adminApi.users.logoutAll(id);
          onPatched((d) => ({ ...d, sessions: [] }));
          done('logoutAll');
        }}
      />

      <ConfirmWithReason
        open={open('resetLink')}
        onOpenChange={close}
        title={t('console.userActions.resetLinkTitle', { name: profile.name })}
        description={t('console.userActions.resetLinkBody', { email: profile.email })}
        confirmLabel={t('console.userActions.resetLink')}
        reason="none"
        onConfirm={async () => {
          await adminApi.users.resetLink(id);
          done('resetLink');
        }}
      />

      <ConfirmWithReason
        open={open('correctEmail')}
        onOpenChange={close}
        title={t('console.userActions.correctEmailTitle', { name: profile.name })}
        description={t('console.userActions.correctEmailBody')}
        confirmLabel={t('console.userActions.correctEmailSave')}
        reason="none"
        canSubmit={looksLikeEmail(emailText.trim())}
        onConfirm={async () => {
          const res = await adminApi.users.correctEmail(id, emailText.trim());
          onPatched((d) => ({ ...d, profile: { ...d.profile, email: res.email, emailVerified: false } }));
          done('correctEmail');
        }}
      >
        {({ errors }) => (
          <Field label={t('console.userActions.correctEmailLabel')} htmlFor="correct-email" hint={errors.email ? undefined : t('console.userActions.correctEmailNow', { email: profile.email })}>
            <Input
              id="correct-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={emailText}
              onChange={(e) => setEmailText(e.target.value)}
              aria-invalid={!!errors.email || undefined}
              className={errors.email ? '!border-danger' : undefined}
              dir="ltr"
            />
            {errors.email && (
              <p role="alert" className="text-[12.5px] font-medium text-danger">
                {fieldErrorText(t, errors.email)}
              </p>
            )}
          </Field>
        )}
      </ConfirmWithReason>

      <ConfirmWithReason
        open={open('trialLimit')}
        onOpenChange={close}
        title={t('console.userActions.trialLimitTitle', { name: profile.name })}
        description={t('console.userActions.trialLimitBody')}
        confirmLabel={t('common.save')}
        reason="none"
        canSubmit={useDefaultLimit || asInt(limitText) !== null}
        onConfirm={async () => {
          const limit = useDefaultLimit ? null : asInt(limitText);
          await adminApi.users.trialLimit(id, limit);
          onReload();
          done('trialLimit');
        }}
      >
        {({ errors }) => (
          <>
            <NumberField id="trial-limit" label={t('console.userActions.trialLimitLabel')} value={limitText} onChange={setLimitText} max={1000} error={errors.limit ? fieldErrorText(t, errors.limit) : undefined} hint={t('console.userActions.trialLimitHint', { used: detail.quota.trial.used })} />
            <Checkbox checked={useDefaultLimit} onChange={setUseDefaultLimit}>
              {t('console.userActions.useDefaultLimit')}
            </Checkbox>
          </>
        )}
      </ConfirmWithReason>

      <ConfirmWithReason
        open={open('bonus')}
        onOpenChange={close}
        title={t('console.userActions.bonusTitle', { name: profile.name })}
        description={t('console.userActions.bonusBody')}
        confirmLabel={t('console.userActions.bonus')}
        canSubmit={asInt(bonusText) !== null && (asInt(bonusText) ?? 0) >= 1}
        onConfirm={async (reason) => {
          const cases = asInt(bonusText) ?? 0;
          await adminApi.users.bonus(id, cases, reason);
          onPatched((d) => ({ ...d, quota: { ...d.quota, bonusRemaining: d.quota.bonusRemaining + cases, bonusGranted: d.quota.bonusGranted + cases } }));
          done('bonus');
        }}
      >
        {({ errors }) => <NumberField id="bonus-cases" label={t('console.userActions.bonusCases')} value={bonusText} onChange={setBonusText} max={1000} error={errors.cases ? fieldErrorText(t, errors.cases) : undefined} />}
      </ConfirmWithReason>

      <ConfirmWithReason
        open={open('grantPlan')}
        onOpenChange={close}
        title={t('console.userActions.grantTitle', { name: profile.name })}
        description={t('console.userActions.grantBody')}
        confirmLabel={t('console.userActions.grant')}
        size="md"
        canSubmit={!!planCode && (asInt(daysText) ?? 0) >= 1}
        onConfirm={async (reason) => {
          await adminApi.users.grantPlan(id, { planCode, billing, days: asInt(daysText) ?? 0, reason, ...(hasCurrentPlan ? { queue } : {}) });
          onReload();
          done('grant');
        }}
      >
        {({ errors }) => (
          <>
            <FormFields max={2}>
              <FieldBlock label={t('console.userActions.plan')} htmlFor="grant-plan">
                <select id="grant-plan" value={planCode} onChange={(e) => setPlanCode(e.target.value)} className={`${inputCls} h-11`}>
                  {planOptions.map((p) => (
                    <option key={p.code} value={p.code}>
                      {pickText(p.name, lang)}
                    </option>
                  ))}
                </select>
                {errors.planCode && <p role="alert" className="text-[12.5px] font-medium text-danger">{fieldErrorText(t, errors.planCode)}</p>}
              </FieldBlock>
              <FieldBlock label={t('console.userActions.billing')} htmlFor="grant-billing">
                <select
                  id="grant-billing"
                  value={billing}
                  onChange={(e) => {
                    const b = e.target.value as BillingCycle;
                    setBilling(b);
                    setDaysText(b === 'yearly' ? '365' : '30');
                  }}
                  className={`${inputCls} h-11`}
                >
                  {BILLING_CYCLES.map((b) => (
                    <option key={b} value={b}>
                      {t(`subscription.${b}`)}
                    </option>
                  ))}
                </select>
              </FieldBlock>
            </FormFields>
            <NumberField id="grant-days" label={t('console.userActions.days')} value={daysText} onChange={setDaysText} max={3650} error={errors.days ? fieldErrorText(t, errors.days) : undefined} hint={t('console.userActions.daysHint')} />
            {hasCurrentPlan && (
              <div className="rounded-xl bg-surface-2 p-3">
                <Checkbox checked={queue} onChange={setQueue}>
                  {t('console.userActions.queue')}
                </Checkbox>
                <p className="mt-1 ps-7 text-[12.5px] text-ink-3">{t('console.userActions.queueHint')}</p>
              </div>
            )}
          </>
        )}
      </ConfirmWithReason>

      <ConfirmWithReason
        open={open('extend')}
        onOpenChange={close}
        title={t('console.userActions.extendTitle', { name: profile.name })}
        description={t('console.userActions.extendBody')}
        confirmLabel={t('console.userActions.extend')}
        reason="optional"
        reasonLabel={t('console.userActions.reasonOptional')}
        canSubmit={(asInt(extendText) ?? 0) >= 1}
        onConfirm={async (reason) => {
          await adminApi.users.extend(id, asInt(extendText) ?? 0, reason || undefined);
          onReload();
          done('extend');
        }}
      >
        {({ errors }) => <NumberField id="extend-days" label={t('console.userActions.days')} value={extendText} onChange={setExtendText} max={3650} error={errors.days ? fieldErrorText(t, errors.days) : undefined} />}
      </ConfirmWithReason>

      <ConfirmWithReason
        open={open('delete')}
        onOpenChange={close}
        title={t('console.userActions.deleteTitle', { name: profile.name })}
        description={t('console.userActions.deleteBody')}
        confirmLabel={t('console.userActions.delete')}
        reason="none"
        danger
        typeToConfirm={profile.email}
        typeLabel={t('console.userActions.typeEmail', { email: profile.email })}
        onConfirm={async () => {
          await adminApi.users.remove(id, profile.email);
          done('delete');
          nav('/admin/users', { replace: true });
        }}
      />
    </>
  );
}
