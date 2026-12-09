import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Download, Loader2, LogOut, ShieldCheck } from 'lucide-react';
import type { MfaSetupResponse } from '@casecapture/shared';
import { Button, Checkbox, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { AuthHeading, AuthLayout } from '@/features/auth/AuthLayout';
import { FormAlert, TextField } from '@/features/auth/fields';
import { api } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { useLogout } from '@/features/auth/useLogout';
import { copyText } from '@/features/billing/parts';
import { CODE_LENGTH, isCompleteCode, nextEnrolStep, normaliseCode, recoveryFileText, type EnrolStep } from '@/features/auth/mfaLogic';
import { errorText } from './errors';
import { saveBlob } from './api';
import { useAdmin } from './access';

/** A QR code drawn on this device from the otpauth address (nothing is sent anywhere). */
function TotpQr({ value }: { value: string }) {
  const { t } = useTranslation();
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void import('qrcode')
      .then((m) => m.toDataURL(value, { margin: 1, width: 400, errorCorrectionLevel: 'M', color: { dark: '#0b1220', light: '#ffffff' } }))
      .then((u) => alive && setSrc(u))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [value]);
  return (
    <div className="grid size-[200px] shrink-0 place-items-center rounded-2xl bg-white p-2 ring-1 ring-line">
      {src ? <img src={src} alt={t('console.mfa.qrAlt')} width={184} height={184} /> : <Loader2 className="size-5 animate-spin text-ink-3 motion-reduce:animate-none" aria-label={t('common.loading')} />}
    </div>
  );
}

/** "ABCD EFGH IJKL" - the secret in groups of 4 so it is easy to type by hand. */
const groupSecret = (s: string) => s.replace(/\s/g, '').replace(/(.{4})/g, '$1 ').trim();

/**
 * Mandatory two-step login set-up for staff. Nothing else in the console opens until this is done:
 *  1. scan the QR code (or type the key) in an authenticator app and enter the first 6-digit code
 *  2. keep the 10 one-time recovery codes (shown once) and tick "I saved them"
 */
export function MfaEnrol() {
  const { t, i18n } = useTranslation();
  const user = useSession((s) => s.user);
  const logout = useLogout();
  const [step, setStep] = useState<EnrolStep>('scan');
  const [setup, setSetup] = useState<MfaSetupResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const started = useRef(false);

  const begin = async () => {
    setLoadError(null);
    try {
      setSetup(await api.mfaSetup());
    } catch (e) {
      setLoadError(errorText(t, e));
    }
  };
  useEffect(() => {
    // Ask for the key only once: every request creates a new one and the old one stops working.
    if (started.current) return;
    started.current = true;
    void begin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enable = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!isCompleteCode(code)) {
      setError(t('console.mfa.codeInvalid'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.mfaEnable(code);
      setCodes(res.recoveryCodes);
      setStep((s) => nextEnrolStep(s, 'enabled'));
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    setBusy(true);
    setStep((s) => nextEnrolStep(s, 'saved'));
    // A fresh access pass without the "set up first" limit, then load the console.
    await useSession.getState().refresh();
    useAdmin.getState().setMfaEnabled();
    await useAdmin.getState().load();
    setBusy(false);
  };

  const download = () => {
    const text = recoveryFileText(codes, user?.email ?? '', new Date(), i18n.language === 'ar' ? 'ar' : 'en');
    saveBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), 'casecapture-recovery-codes.txt');
  };
  const copyAll = async () => toast((await copyText(codes.join('\n'))) ? t('common.copied') : t('checkout.copyFailed'), { tone: 'ok' });

  return (
    <AuthLayout>
      <AuthHeading
        title={step === 'scan' ? t('console.mfa.setupTitle') : t('console.mfa.codesTitle')}
        subtitle={step === 'scan' ? t('console.mfa.setupSubtitle') : t('console.mfa.codesSubtitle')}
      />

      {step === 'scan' && (
        <form onSubmit={(e) => void enable(e)} noValidate className="flex flex-col gap-5">
          <ol className="flex flex-col gap-1 text-[14px] leading-relaxed text-ink-2">
            <li>1. {t('console.mfa.step1')}</li>
            <li>2. {t('console.mfa.step2')}</li>
            <li>3. {t('console.mfa.step3')}</li>
          </ol>
          {loadError ? (
            <div className="flex flex-col items-start gap-3">
              <FormAlert message={loadError} />
              <Button variant="secondary" onClick={() => void begin()}>
                {t('common.retry')}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
              {setup ? <TotpQr value={setup.otpauthUrl} /> : <div className="grid size-[200px] place-items-center rounded-2xl bg-surface-2"><Loader2 className="size-5 animate-spin text-ink-3 motion-reduce:animate-none" aria-label={t('common.loading')} /></div>}
              <div className="min-w-0 flex-1 self-stretch">
                <p className="text-[12.5px] font-semibold text-ink-3">{t('console.mfa.manualKey')}</p>
                <p dir="ltr" className="mt-1 break-all rounded-xl bg-surface-2 px-3 py-2.5 text-start font-mono text-[14px] font-semibold tracking-wider text-ink rtl:text-right">
                  {setup ? groupSecret(setup.secret) : '…'}
                </p>
                {setup && (
                  <Button size="sm" variant="ghost" className="mt-1.5 -ms-2" icon={<Copy className="size-4" aria-hidden />} onClick={async () => toast((await copyText(setup.secret)) ? t('common.copied') : t('checkout.copyFailed'), { tone: 'ok' })}>
                    {t('console.mfa.copyKey')}
                  </Button>
                )}
              </div>
            </div>
          )}
          <TextField
            label={t('console.mfa.codeLabel')}
            hint={t('console.mfa.codeHint')}
            value={code}
            onChange={(e) => setCode(normaliseCode(e.target.value))}
            error={error ?? undefined}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={CODE_LENGTH + 2}
            dir="ltr"
            className="rtl:text-right tracking-[0.4em] tnum"
            aria-required
          />
          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!setup} className="w-full" icon={<ShieldCheck className="size-5" aria-hidden />}>
            {t('console.mfa.confirm')}
          </Button>
          {/* Only on this first step: on the recovery-codes step a log-out would lose the codes, which are shown once. */}
          <Button variant="ghost" icon={<LogOut className="size-4 rtl:-scale-x-100" aria-hidden />} onClick={logout} className="self-center">
            {t('account.logout')}
          </Button>
        </form>
      )}

      {step !== 'scan' && (
        <div className="flex flex-col gap-5">
          <FormAlert tone="info" message={t('console.mfa.codesWarning')} />
          <ul dir="ltr" className="grid grid-cols-2 gap-2 rounded-2xl bg-surface-2 p-3 font-mono text-[15px] font-semibold text-ink">
            {codes.map((c, i) => (
              <li key={c} className="flex items-center gap-2 rounded-lg bg-surface px-3 py-2">
                <span className="w-5 text-[11px] text-ink-3 tnum">{i + 1}</span>
                <span className="tracking-wider">{c}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={<Copy className="size-4" aria-hidden />} onClick={() => void copyAll()}>
              {t('console.mfa.copyAll')}
            </Button>
            <Button variant="secondary" icon={<Download className="size-4" aria-hidden />} onClick={download}>
              {t('console.mfa.download')}
            </Button>
          </div>
          <div className={cx('rounded-xl border border-line p-3', saved && 'border-accent bg-accent-soft/40')}>
            <Checkbox checked={saved} onChange={setSaved}>
              {t('console.mfa.savedCheck')}
            </Checkbox>
          </div>
          <Button variant="primary" size="lg" disabled={!saved} loading={busy} onClick={() => void finish()} className="w-full">
            {t('console.mfa.continue')}
          </Button>
        </div>
      )}
    </AuthLayout>
  );
}
