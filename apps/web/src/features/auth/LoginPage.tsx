import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { loginSchema } from '@casecapture/shared';
import { Button } from '@/ui/primitives';
import { AuthHeading, AuthLayout } from './AuthLayout';
import { FormAlert, PasswordField, TextField, focusFirstInvalid } from './fields';
import { errorText, fieldErrorsFor, messageFor, zodFieldErrors } from './errors';
import { useSession } from './session';
import { MfaStep } from './MfaStep';
import { loadLastIdentifier } from './lastIdentifier';

export default function LoginPage() {
  const { t } = useTranslation();
  const login = useSession((s) => s.login);
  const notice = useSession((s) => s.notice);
  const clearNotice = useSession((s) => s.clearNotice);
  const formRef = useRef<HTMLFormElement>(null);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  /** "Remember me on this device": on unless the dentist is on someone else's computer. */
  const [remember, setRemember] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Set when the password was right but the account uses two-step login: the code comes next. */
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mfaRemember, setMfaRemember] = useState(true);

  useEffect(() => () => clearNotice(), [clearNotice]);

  // Pre-fill who signed in last on this device (never the password); whatever was already typed wins.
  useEffect(() => {
    let live = true;
    void loadLastIdentifier().then((last) => {
      if (live && last) setIdentifier((cur) => cur || last);
    });
    return () => {
      live = false;
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    clearNotice();
    const parsed = loginSchema.safeParse({ identifier, password });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      setFormError(null);
      focusFirstInvalid(formRef.current);
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      const outcome = await login(parsed.data.identifier, parsed.data.password, remember);
      if (outcome.kind === 'mfa') {
        setPassword('');
        setMfaToken(outcome.mfaToken);
        setMfaRemember(outcome.remember);
      }
      // Otherwise the session flips to signedIn and the route guard sends the dentist on to the app.
    } catch (err) {
      const fields = fieldErrorsFor(err);
      setErrors(fields);
      setFormError(Object.keys(fields).length ? t('auth.fixTheseFields') : messageFor(t, err));
      focusFirstInvalid(formRef.current);
    } finally {
      setBusy(false);
    }
  };

  if (mfaToken) {
    return (
      <AuthLayout>
        <MfaStep mfaToken={mfaToken} remember={mfaRemember} onBack={() => setMfaToken(null)} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout story>
      <AuthHeading title={t('auth.login.title')} subtitle={t('auth.login.subtitle')} />
      {notice && (
        <div className="mb-4">
          <FormAlert tone="info" message={t(`auth.notice.${notice}`)} />
        </div>
      )}
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <TextField
          label={t('auth.login.identifier')}
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          error={errors.identifier ? errorText(t, errors.identifier) : undefined}
          hint={t('auth.login.identifierHint')}
          type="text"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          dir="ltr"
          className="rtl:text-right"
        />
        <PasswordField
          label={t('auth.login.password')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password ? errorText(t, errors.password) : undefined}
          name="password"
          autoComplete="current-password"
          aria-required
        />
        <div className="-mt-1 flex flex-wrap items-center justify-between gap-x-4">
          <label className="inline-flex min-h-11 cursor-pointer select-none items-center gap-2.5 text-[14px] font-medium text-ink">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="size-5 shrink-0 rounded accent-[var(--accent)]" />
            {t('auth.login.remember')}
          </label>
          <Link to="/forgot-password" className="inline-flex h-11 items-center text-[13.5px] font-semibold text-accent-text hover:underline">
            {t('auth.login.forgot')}
          </Link>
        </div>
        <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
          {busy ? t('auth.login.submitting') : t('auth.login.submit')}
        </Button>
      </form>
      <p className="mt-6 text-center text-[14px] text-ink-3">
        {t('auth.login.noAccount')}{' '}
        <Link to="/register" className="inline-flex h-11 items-center font-semibold text-accent-text hover:underline">
          {t('auth.login.toRegister')}
        </Link>
      </p>
    </AuthLayout>
  );
}
