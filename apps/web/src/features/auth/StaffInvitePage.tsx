import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CircleCheck, MailQuestion } from 'lucide-react';
import { acceptInviteSchema } from '@casecapture/shared';
import { Button } from '@/ui/primitives';
import { AuthHeading, AuthLayout } from './AuthLayout';
import { FormAlert, PasswordField, TextField, focusFirstInvalid } from './fields';
import { errorText, fieldErrorsFor, messageFor, zodFieldErrors } from './errors';
import { api } from './api';

/** Where a staff invitation lands (`/staff-invite?token=…`): the invited person chooses their name, phone and password. */
export default function StaffInvitePage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const token = params.get('token') ?? '';
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState({ name: '', phone: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const err = (key: string) => (errors[key] ? errorText(t, errors[key]) : undefined);

  if (!token) {
    return (
      <AuthLayout>
        <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-warn-soft text-warn">
          <MailQuestion className="size-6" aria-hidden />
        </span>
        <AuthHeading title={t('console.invite.missingTitle')} subtitle={t('console.invite.missing')} />
        <Link to="/login" className="inline-flex h-11 items-center font-semibold text-accent-text hover:underline">
          {t('auth.reset.toLogin')}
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
        <AuthHeading title={t('console.invite.doneTitle')} subtitle={t('console.invite.done')} />
        <Button variant="primary" size="lg" className="w-full" onClick={() => nav('/login', { replace: true })}>
          {t('auth.reset.toLogin')}
        </Button>
      </AuthLayout>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = acceptInviteSchema.safeParse({ token, ...form });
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
      await api.acceptInvite(parsed.data);
      setDone(true);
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
      <AuthHeading title={t('console.invite.title')} subtitle={t('console.invite.subtitle')} />
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <TextField label={t('auth.register.name')} value={form.name} onChange={set('name')} error={err('name')} name="name" autoComplete="name" aria-required />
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
        <PasswordField label={t('console.invite.password')} value={form.password} onChange={set('password')} error={err('password')} hint={t('console.invite.passwordHint')} name="password" autoComplete="new-password" aria-required />
        <Button type="submit" variant="primary" size="lg" loading={busy} className="mt-1 w-full">
          {busy ? t('console.invite.submitting') : t('console.invite.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}
