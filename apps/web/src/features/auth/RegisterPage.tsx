import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, Circle, Gift, Lock, Mail, MessageCircle } from 'lucide-react';
import { registerSchema } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { AuthHeading, AuthLayout } from './AuthLayout';
import { FormAlert, PasswordField, TextField, focusFirstInvalid } from './fields';
import { errorText, fieldErrorsFor, messageFor, zodFieldErrors } from './errors';
import { useSession } from './session';
import { EmailSuggestion } from './EmailSuggestion';
import { suggestEmailDomain } from './emailHint';
import { useAppConfig } from '@/features/appconfig/store';
import { whatsappLink } from '@/features/admin/format';
import { captureReferralCode, clearStoredReferralCode } from '@/features/referral/refCode';
import { captureShareFrom, captureSignupSource, clearStoredSignupSource } from './signupSource';
import { captureSignupSpecialty } from './signupSpecialty';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { readVisitorId } from '@/features/share/visit';
import { recordAgreement } from '@/features/agreement/agreement';

/** Live password rules — the same two rules the server enforces (8+ characters, not only digits). */
function PasswordRules({ password }: { password: string }) {
  const { t } = useTranslation();
  const rules = [
    { ok: password.length >= 8, label: t('auth.register.ruleLength') },
    { ok: password.length > 0 && !/^\d+$/.test(password), label: t('auth.register.ruleLetters') },
  ];
  return (
    <div>
      <p className="mb-1 font-medium text-ink-2">{t('auth.register.passwordHint')}</p>
      <ul className="flex flex-col gap-0.5">
        {rules.map((r) => (
          <li key={r.label} className={cx('flex items-center gap-1.5', r.ok ? 'text-ok' : 'text-ink-3')}>
            {r.ok ? <Check className="size-3.5 shrink-0" aria-hidden /> : <Circle className="size-3.5 shrink-0" aria-hidden />}
            <span>{r.label}</span>
            {r.ok && <span className="sr-only">({t('auth.register.ruleMet')})</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function RegisterPage() {
  const { t, i18n } = useTranslation();
  const register = useSession((s) => s.register);
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState({ name: '', phone: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState(false);
  const [agreeError, setAgreeError] = useState(false);
  // The one-time promise about patients' photos (it replaces every per-case "my patient agreed" tick); the time is kept as an account preference.
  const [promise, setPromise] = useState(false);
  const [promiseError, setPromiseError] = useState(false);
  const config = useAppConfig((s) => s.config);
  const loc = useLocation();
  // An invite link (/register?ref=CODE) is remembered for this tab until the account is created.
  const ref = useMemo(() => captureReferralCode(loc.search), [loc.search]);
  // A sign-up that started from the line at the end of a shared page or an exported file (/register?src=share|file) is remembered the same way.
  const src = useMemo(() => captureSignupSource(loc.search), [loc.search]);
  // ... and which shared link the tapped button belonged to (a public id; with the visit id below it lets us thank the dentist who shared that case with a count).
  const shareFrom = useMemo(() => captureShareFrom(loc.search), [loc.search]);
  // ... and the specialty picked under the home page film (`sp=`): it only decides which sample case Home offers first, so the page just says so.
  const pickedSpecialty = useMemo(() => captureSignupSpecialty(loc.search), [loc.search]);
  const pickedName = pickedSpecialty ? (i18n.language === 'ar' ? BUILT_IN_SPECIALTIES[pickedSpecialty]?.nameAr : BUILT_IN_SPECIALTIES[pickedSpecialty]?.name) : null;
  const referrals = config?.engagement?.referrals;
  const showInvite = !!ref && referrals?.enabled !== false && (referrals?.inviteeCredits ?? 0) > 0;
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  // A gentle "Did you mean gmail.com?" for a slip in the domain. It only offers; the form is never held back by it.
  const emailSuggestion = suggestEmailDomain(form.email);
  const err = (key: string) => (errors[key] ? errorText(t, errors[key]) : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = registerSchema.safeParse(form);
    if (!parsed.success || !agree || !promise) {
      setErrors(parsed.success ? {} : zodFieldErrors(parsed.error.issues));
      setAgreeError(!agree);
      setPromiseError(!promise);
      setFormError(t('auth.fixTheseFields'));
      focusFirstInvalid(formRef.current);
      return;
    }
    setAgreeError(false);
    setPromiseError(false);
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      // The anonymous visit id a shared-case page left in this browser (if any) lets the owner count sign-ups that began on a shared page. Sent here and nowhere else.
      const visitor = readVisitorId();
      await register({ ...parsed.data, ...(ref ? { ref } : {}), ...(src ? { src } : {}), ...(visitor ? { visitor } : {}), ...(visitor && shareFrom ? { shareFrom } : {}) });
      clearStoredReferralCode();
      clearStoredSignupSource();
      // the account exists and is signed in: the promise and its time are kept on the account
      await recordAgreement().catch(() => undefined);
    } catch (e2) {
      const fields = fieldErrorsFor(e2);
      setErrors(fields);
      setFormError(Object.keys(fields).length ? t('auth.fixTheseFields') : messageFor(t, e2));
      focusFirstInvalid(formRef.current);
    } finally {
      setBusy(false);
    }
  };

  // The owner can close sign-ups: then there is nothing to fill in, only a friendly note and a way to get in touch.
  if (config && !config.registrationOpen) {
    const wa = config.support.whatsapp;
    const mail = config.support.email;
    return (
      <AuthLayout>
        <AuthHeading title={t('auth.register.closedTitle')} subtitle={t('auth.register.closedBody')} />
        <span className="mb-5 grid size-12 place-items-center rounded-2xl bg-warn-soft text-warn">
          <Lock className="size-6" aria-hidden />
        </span>
        <div className="flex flex-col gap-2">
          {wa && (
            <a href={whatsappLink(wa)} target="_blank" rel="noopener noreferrer" className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-line bg-surface text-[14.5px] font-semibold text-ink hover:bg-surface-2">
              <MessageCircle className="size-5 text-ok" aria-hidden />
              {t('auth.register.contactWhatsapp')}
            </a>
          )}
          {mail && (
            <a href={`mailto:${mail}`} className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-line bg-surface text-[14.5px] font-semibold text-ink hover:bg-surface-2">
              <Mail className="size-5 text-ink-3" aria-hidden />
              {t('auth.register.contactEmail')}
            </a>
          )}
        </div>
        <p className="mt-6 text-center text-[14px] text-ink-3">
          {t('auth.register.haveAccount')}{' '}
          <Link to="/login" className="inline-flex h-11 items-center font-semibold text-accent-text hover:underline">
            {t('auth.register.toLogin')}
          </Link>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout story>
      <AuthHeading title={t('auth.register.title')} subtitle={t('auth.register.subtitle')} />
      {showInvite && (
        <div role="note" className="mb-5 flex items-start gap-3 rounded-xl bg-reward-soft p-3.5 text-[14px] leading-snug text-ink">
          <Gift className="mt-0.5 size-5 shrink-0 text-reward-text" aria-hidden />
          <p>{t('invite.registerLine', { count: referrals?.inviteeCredits ?? 0, after: t(`invite.after_${referrals?.trigger ?? 'first_export'}`) })}</p>
        </div>
      )}
      {pickedName && (
        <p role="note" data-testid="register-specialty" className="mb-5 rounded-xl bg-accent-soft p-3.5 text-[14px] leading-snug text-accent-text">
          {t('auth.register.pickedSpecialty', { name: pickedName })}
        </p>
      )}
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <TextField
          label={t('auth.register.name')}
          value={form.name}
          onChange={set('name')}
          error={err('name')}
          name="name"
          autoComplete="name"
          aria-required
        />
        <TextField
          label={t('auth.register.phone')}
          value={form.phone}
          onChange={set('phone')}
          error={err('phone')}
          hint={t('auth.register.phoneHint')}
          type="tel"
          name="phone"
          autoComplete="tel"
          inputMode="tel"
          dir="ltr"
          className="rtl:text-right"
          aria-required
        />
        <TextField
          label={t('auth.register.email')}
          value={form.email}
          onChange={set('email')}
          error={err('email')}
          hint={emailSuggestion ? <EmailSuggestion suggestion={emailSuggestion} onApply={(email) => setForm((f) => ({ ...f, email }))} /> : undefined}
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          dir="ltr"
          className="rtl:text-right"
          aria-required
        />
        <PasswordField
          label={t('auth.register.password')}
          value={form.password}
          onChange={set('password')}
          error={err('password')}
          hint={<PasswordRules password={form.password} />}
          name="password"
          autoComplete="new-password"
          aria-required
        />
        <div>
          <label className="flex cursor-pointer items-start gap-3 text-[13.5px] leading-snug text-ink-2">
            <input
              type="checkbox"
              checked={agree}
              onChange={(e) => {
                setAgree(e.target.checked);
                if (e.target.checked) setAgreeError(false);
              }}
              aria-invalid={agreeError || undefined}
              aria-describedby={agreeError ? 'agree-err' : undefined}
              className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]"
            />
            <span>
              {t('auth.register.agreePrefix')}{' '}
              <Link to="/legal/terms" target="_blank" className="font-semibold text-accent-text underline underline-offset-2">
                {t('legal.termsShort')}
              </Link>{' '}
              {t('auth.register.agreeAnd')}{' '}
              <Link to="/legal/privacy" target="_blank" className="font-semibold text-accent-text underline underline-offset-2">
                {t('legal.privacyShort')}
              </Link>
            </span>
          </label>
          {agreeError && (
            <p id="agree-err" role="alert" className="mt-1.5 ps-8 text-[12.5px] font-medium text-danger">
              {t('auth.register.agreeRequired')}
            </p>
          )}
        </div>
        <div>
          <label className="flex cursor-pointer items-start gap-3 text-[13.5px] leading-snug text-ink-2">
            <input
              type="checkbox"
              checked={promise}
              onChange={(e) => {
                setPromise(e.target.checked);
                if (e.target.checked) setPromiseError(false);
              }}
              aria-invalid={promiseError || undefined}
              aria-describedby={promiseError ? 'promise-err' : undefined}
              data-testid="register-patient-promise"
              className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]"
            />
            <span>{t('agreement.signup')}</span>
          </label>
          {promiseError && (
            <p id="promise-err" role="alert" className="mt-1.5 ps-8 text-[12.5px] font-medium text-danger">
              {t('agreement.signupNeeded')}
            </p>
          )}
        </div>
        <Button type="submit" variant="primary" size="lg" loading={busy} className="mt-1 w-full">
          {busy ? t('auth.register.submitting') : t('auth.register.submit')}
        </Button>
      </form>
      <p className="mt-6 text-center text-[14px] text-ink-3">
        {t('auth.register.haveAccount')}{' '}
        <Link to="/login" className="inline-flex h-11 items-center font-semibold text-accent-text hover:underline">
          {t('auth.register.toLogin')}
        </Link>
      </p>
    </AuthLayout>
  );
}
