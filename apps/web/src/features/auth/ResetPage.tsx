import { useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { resetSchema } from '@casecapture/shared';
import { Button } from '@/ui/primitives';
import { AuthHeading, AuthLayout } from './AuthLayout';
import { FormAlert, PasswordField, focusFirstInvalid } from './fields';
import { errorText, fieldErrorsFor, messageFor, zodFieldErrors } from './errors';
import { api, isApiError } from './api';

export default function ResetPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const formRef = useRef<HTMLFormElement>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [tokenBad, setTokenBad] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = resetSchema.safeParse({ token, password });
    const found = parsed.success ? {} : zodFieldErrors(parsed.error.issues);
    if (parsed.success && password !== confirm) found.confirm = 'passwords_mismatch';
    if (Object.keys(found).length) {
      setErrors(found);
      setFormError(null);
      focusFirstInvalid(formRef.current);
      return;
    }
    if (!parsed.success) return;
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      await api.reset(token, parsed.data.password);
      setDone(true);
    } catch (err) {
      const fields = fieldErrorsFor(err);
      setErrors(fields);
      // A used or expired link is not a field problem: say so plainly and offer a new link.
      setTokenBad(isApiError(err) && err.code === 'invalid_token');
      setFormError(Object.keys(fields).length ? t('auth.fixTheseFields') : messageFor(t, err));
      focusFirstInvalid(formRef.current);
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <AuthLayout>
        <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-danger-soft text-danger">
          <CircleAlert className="size-6" aria-hidden />
        </span>
        <AuthHeading title={t('auth.reset.missingTitle')} subtitle={t('auth.reset.missing')} />
        <Link to="/forgot-password">
          <Button variant="primary" size="lg" className="w-full">
            {t('auth.reset.requestNew')}
          </Button>
        </Link>
      </AuthLayout>
    );
  }

  if (done) {
    return (
      <AuthLayout>
        <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-ok-soft text-ok">
          <CircleCheck className="size-6" aria-hidden />
        </span>
        <AuthHeading title={t('auth.reset.doneTitle')} subtitle={t('auth.reset.done')} />
        <Link to="/login" replace>
          <Button variant="primary" size="lg" className="w-full">
            {t('auth.reset.toLogin')}
          </Button>
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <AuthHeading title={t('auth.reset.title')} subtitle={t('auth.reset.subtitle')} />
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <PasswordField
          label={t('auth.reset.password')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password ? errorText(t, errors.password) : undefined}
          hint={t('auth.register.ruleLength') + ' · ' + t('auth.register.ruleLetters')}
          name="password"
          autoComplete="new-password"
          aria-required
        />
        <PasswordField
          label={t('auth.reset.confirm')}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={errors.confirm ? errorText(t, errors.confirm) : undefined}
          name="confirm-password"
          autoComplete="new-password"
          aria-required
        />
        {tokenBad && (
          <Link to="/forgot-password" className="inline-flex h-11 items-center text-[13.5px] font-semibold text-accent-text hover:underline">
            {t('auth.reset.requestNew')}
          </Link>
        )}
        <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
          {busy ? t('auth.reset.submitting') : t('auth.reset.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}
