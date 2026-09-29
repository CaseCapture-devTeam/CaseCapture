import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Mail } from 'lucide-react';
import { forgotSchema } from '@casecapture/shared';
import { Button } from '@/ui/primitives';
import { AuthHeading, AuthLayout } from './AuthLayout';
import { FormAlert, TextField, focusFirstInvalid } from './fields';
import { errorText, messageFor, zodFieldErrors } from './errors';
import { api, isApiError } from './api';

export default function ForgotPage() {
  const { t } = useTranslation();
  const formRef = useRef<HTMLFormElement>(null);
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = forgotSchema.safeParse({ email });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      focusFirstInvalid(formRef.current);
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      await api.forgot(parsed.data.email);
      setSentTo(parsed.data.email);
    } catch (err) {
      // The server always answers the same, so a "not found" can't happen; only offline / rate limit reach here.
      setFormError(messageFor(t, err));
      if (isApiError(err) && err.code === 'validation_failed') focusFirstInvalid(formRef.current);
    } finally {
      setBusy(false);
    }
  };

  if (sentTo) {
    return (
      <AuthLayout>
        <div className="flex flex-col items-start">
          <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-accent-soft text-accent-text">
            <Mail className="size-6" aria-hidden />
          </span>
          <AuthHeading title={t('auth.forgot.sentTitle')} subtitle={t('auth.forgot.sent', { email: sentTo })} />
          <div className="flex w-full flex-col gap-2">
            <Link to="/login" className="w-full">
              <Button variant="primary" size="lg" className="w-full">
                {t('auth.forgot.back')}
              </Button>
            </Link>
            <Button variant="ghost" size="lg" className="w-full" onClick={() => setSentTo(null)}>
              {t('auth.forgot.another')}
            </Button>
          </div>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <AuthHeading title={t('auth.forgot.title')} subtitle={t('auth.forgot.subtitle')} />
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <TextField
          label={t('auth.forgot.email')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email ? errorText(t, errors.email) : undefined}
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
        <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
          {busy ? t('auth.forgot.submitting') : t('auth.forgot.submit')}
        </Button>
      </form>
      <p className="mt-6 text-center">
        <Link to="/login" className="inline-flex h-11 items-center text-[14px] font-semibold text-accent-text hover:underline">
          {t('auth.forgot.back')}
        </Link>
      </p>
    </AuthLayout>
  );
}
