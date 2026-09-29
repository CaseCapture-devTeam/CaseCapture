import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, Circle } from 'lucide-react';
import { registerSchema } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { AuthHeading, AuthLayout } from './AuthLayout';
import { FormAlert, PasswordField, TextField, focusFirstInvalid } from './fields';
import { errorText, fieldErrorsFor, messageFor, zodFieldErrors } from './errors';
import { useSession } from './session';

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
  const { t } = useTranslation();
  const register = useSession((s) => s.register);
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState({ name: '', phone: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const err = (key: string) => (errors[key] ? errorText(t, errors[key]) : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = registerSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      setFormError(t('auth.fixTheseFields'));
      focusFirstInvalid(formRef.current);
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      await register(parsed.data);
    } catch (e2) {
      const fields = fieldErrorsFor(e2);
      setErrors(fields);
      setFormError(Object.keys(fields).length ? t('auth.fixTheseFields') : messageFor(t, e2));
      focusFirstInvalid(formRef.current);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout>
      <AuthHeading title={t('auth.register.title')} subtitle={t('auth.register.subtitle')} />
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
