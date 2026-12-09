import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { CircleCheck } from 'lucide-react';
import { emailChangeSchema } from '@casecapture/shared';
import { Button } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { api, isApiError } from './api';
import { EmailSuggestion } from './EmailSuggestion';
import { suggestEmailDomain } from './emailHint';
import { errorText, messageFor, zodFieldErrors } from './errors';
import { PasswordField, TextField, focusFirstInvalid } from './fields';
import { useSession } from './session';

/** Codes with their own sentence under `emailChange.errors.*`; every other code goes through the shared auth sentences. */
const OWN_ERRORS = new Set(['wrong_password', 'email_unchanged']);

/**
 * Settings → Account → "Change". The new address and the current password go to the server, which mails a confirmation link to the NEW address.
 * Nothing changes until that link is opened, so the dialog ends on "check your new inbox" and the old address keeps working meanwhile.
 */
export function ChangeEmailDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const currentEmail = useSession((s) => s.user?.email ?? '');
  const online = useSession((s) => s.online);
  const formRef = useRef<HTMLFormElement>(null);
  const [newEmail, setNewEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setNewEmail('');
    setPassword('');
    setErrors({});
    setFormError(null);
    setBusy(false);
    setSentTo(null);
  }, [open]);

  const suggestion = suggestEmailDomain(newEmail);
  const err = (key: string) => {
    const code = errors[key];
    if (!code) return undefined;
    return OWN_ERRORS.has(code) ? t(`emailChange.errors.${code}`) : errorText(t, code);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setFormError(null);
    const parsed = emailChangeSchema.safeParse({ newEmail, password });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      focusFirstInvalid(formRef.current);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await api.requestEmailChange(parsed.data.newEmail, parsed.data.password);
      setPassword('');
      setSentTo(parsed.data.newEmail);
    } catch (problem) {
      if (isApiError(problem) && problem.code === 'invalid_credentials') setErrors({ password: 'wrong_password' });
      else if (isApiError(problem) && problem.code === 'email_unchanged') setErrors({ newEmail: 'email_unchanged' });
      else if (isApiError(problem) && problem.code === 'validation_failed' && Object.keys(problem.fields).length > 0) setErrors(problem.fields);
      else setFormError(messageFor(t, problem));
      focusFirstInvalid(formRef.current);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="sm" title={sentTo ? t('emailChange.sentTitle') : t('emailChange.title')} description={sentTo ? undefined : t('emailChange.intro')}>
      {sentTo ? (
        <div className="flex flex-col gap-4 px-5 pb-5 sm:px-6 sm:pb-6" aria-live="polite">
          <span className="grid size-12 place-items-center rounded-2xl bg-ok-soft text-ok">
            <CircleCheck className="size-6" aria-hidden />
          </span>
          <p className="text-[15px] leading-relaxed text-ink">
            <Trans i18nKey="emailChange.sent" values={{ email: sentTo }} components={{ b: <b dir="ltr" className="break-all font-bold" /> }} />
          </p>
          <p className="text-[14px] leading-relaxed text-ink-3">
            <Trans i18nKey="emailChange.sentOld" values={{ old: currentEmail }} components={{ b: <b dir="ltr" className="break-all font-semibold text-ink-2" /> }} />
          </p>
          <p className="text-[13px] text-ink-3">{t('emailChange.sentSpam')}</p>
          <Button variant="primary" size="lg" className="w-full" onClick={() => onOpenChange(false)}>
            {t('common.done')}
          </Button>
        </div>
      ) : (
        <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4 overflow-y-auto px-5 pb-5 sm:px-6 sm:pb-6">
          <TextField
            label={t('emailChange.newEmail')}
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            error={err('newEmail')}
            hint={suggestion ? <EmailSuggestion suggestion={suggestion} onApply={setNewEmail} /> : undefined}
            type="email"
            name="new-email"
            autoComplete="off"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            dir="ltr"
            className="rtl:text-right"
            aria-required
          />
          <PasswordField
            label={t('emailChange.password')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={err('password')}
            hint={t('emailChange.passwordHint')}
            name="current-password"
            autoComplete="current-password"
            aria-required
          />
          {formError && (
            <p role="alert" className="rounded-[10px] bg-danger-soft px-3.5 py-2.5 text-[13.5px] font-medium text-danger">
              {formError}
            </p>
          )}
          {!online && <p className="text-[13px] text-ink-3">{t('auth.errors.offline')}</p>}
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} disabled={!online}>
            {busy ? t('emailChange.sending') : t('emailChange.send')}
          </Button>
        </form>
      )}
    </Dialog>
  );
}
