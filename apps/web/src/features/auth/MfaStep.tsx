import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAutoFocus } from '@/lib/hooks';
import { ArrowLeft, KeyRound, ShieldCheck } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { AuthHeading } from './AuthLayout';
import { TextField, focusFirstInvalid } from './fields';
import { isApiError } from './api';
import { CODE_LENGTH, MFA_RESTART_CODES, normaliseCode, proofFor, type MfaMode } from './mfaLogic';
import { useSession } from './session';

/**
 * Second step of a staff sign-in: the 6-digit code from the authenticator app, or (link below) one of the saved
 * recovery codes. If the first step has expired the person is sent back to the password.
 */
export function MfaStep({ mfaToken, remember, onBack }: { mfaToken: string; remember?: boolean; onBack: () => void }) {
  const { t } = useTranslation();
  const autoFocus = useAutoFocus();
  const completeMfa = useSession((s) => s.completeMfa);
  const [mode, setMode] = useState<MfaMode>('code');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    setValue('');
    setError(null);
  }, [mode]);

  const submit = async (e?: FormEvent, override?: string) => {
    e?.preventDefault();
    if (busy) return;
    const proof = proofFor(mode, override ?? value);
    if (!proof) {
      setError(t(mode === 'code' ? 'console.mfa.codeInvalid' : 'console.mfa.recoveryInvalid'));
      focusFirstInvalid(formRef.current);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await completeMfa(mfaToken, proof, remember);
    } catch (err) {
      const code = isApiError(err) ? err.code : 'unknown';
      if (MFA_RESTART_CODES.includes(code)) {
        onBack();
        return;
      }
      setError(t(code === 'invalid_mfa_code' ? 'console.errors.invalid_mfa_code' : code === 'rate_limited' ? 'console.errors.rate_limited' : code === 'offline' ? 'console.errors.offline' : 'console.errors.unknown'));
      focusFirstInvalid(formRef.current);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <AuthHeading title={t('console.mfa.loginTitle')} subtitle={t(mode === 'code' ? 'console.mfa.loginSubtitle' : 'console.mfa.recoverySubtitle')} />
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
        <span className="sr-only" role="alert">
          {error}
        </span>
        {mode === 'code' ? (
          <TextField
            label={t('console.mfa.codeLabel')}
            value={value}
            onChange={(e) => {
              const v = normaliseCode(e.target.value);
              setValue(v);
              // A full code is sent as soon as it is typed or pasted.
              if (v.length === CODE_LENGTH && e.target.value.length >= CODE_LENGTH) void submit(undefined, v);
            }}
            error={error ?? undefined}
            inputMode="numeric"
            autoComplete="one-time-code"
            name="otp"
            autoFocus={autoFocus}
            dir="ltr"
            className="rtl:text-right text-center text-[22px] font-semibold tracking-[0.5em] tnum"
            aria-required
          />
        ) : (
          <TextField
            label={t('console.mfa.recoveryLabel')}
            hint={t('console.mfa.recoveryHint')}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            error={error ?? undefined}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            name="recovery"
            autoFocus={autoFocus}
            dir="ltr"
            className="rtl:text-right font-mono tracking-wider"
            aria-required
          />
        )}
        <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full" icon={<ShieldCheck className="size-5" aria-hidden />}>
          {busy ? t('console.mfa.verifying') : t('console.mfa.verify')}
        </Button>
      </form>
      <div className="mt-4 flex flex-col items-center gap-1">
        <button type="button" onClick={() => setMode(mode === 'code' ? 'recovery' : 'code')} className="inline-flex h-11 items-center gap-1.5 text-[14px] font-semibold text-accent-text hover:underline">
          <KeyRound className="size-4" aria-hidden />
          {t(mode === 'code' ? 'console.mfa.useRecovery' : 'console.mfa.useApp')}
        </button>
        <button type="button" onClick={onBack} className="inline-flex h-11 items-center gap-1.5 text-[14px] font-medium text-ink-3 hover:text-ink">
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
          {t('console.mfa.back')}
        </button>
      </div>
    </>
  );
}
