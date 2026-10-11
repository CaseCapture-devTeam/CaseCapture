import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import { PasswordField } from '@/features/auth/fields';
import { Button } from '@/ui/primitives';
import { accountState, unlockWithPassword, type AccountState, type UnlockResult } from './accountLock';
import { useTeamNudge } from './cache';

/**
 * Under the "Almost ready" sentence of a colleague's waiting case: a device that is already signed in has no password in memory, so the dentist can type it
 * here ("Open it now with your password") and the case opens without waiting for another device. Shown only while this device does not hold the account lock
 * yet; once it does, only the waiting sentence stays (and, right after the password was accepted, the sentence saying the case opens by itself in a moment).
 * The password lives in this field only (kept while it is wrong, so a typing slip can be mended); it is cleared once accepted and never stored.
 */
export function OpenWithPassword({ leadName, onOpened, acceptedText }: { leadName: string; onOpened?: () => void; acceptedText?: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<AccountState | 'loading'>('loading');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const nudge = useTeamNudge((s) => s.n);

  useEffect(() => {
    let live = true;
    void accountState().then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, [nudge]);

  const wording: Record<Exclude<UnlockResult, 'opened'>, string> = {
    wrong: t('team.list.openNowWrong'),
    too_many: t('team.list.openNowTooMany'),
    offline: t('team.list.openNowFailed'),
    failed: t('team.list.openNowFailed'),
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError(null);
    try {
      const result = await unlockWithPassword(password);
      if (result === 'opened') {
        setPassword('');
        setDone(true);
        onOpened?.();
      } else {
        setError(wording[result]);
        requestAnimationFrame(() => field.current?.focus());
      }
    } finally {
      setBusy(false);
    }
  };

  // Right after the password was accepted: the case itself opens when somebody has locked it for the account (the screens list again by themselves).
  if (done)
    return (
      <p role="status" className="flex items-start gap-2 text-[13px] leading-snug text-ink-2" data-open-now-accepted>
        <Info className="mt-px size-4 shrink-0 text-ink-3" aria-hidden />
        {acceptedText ?? t('team.list.openNowAccepted', { name: leadName })}
      </p>
    );
  if (state !== 'password' && state !== 'none') return null;
  return (
    <form onSubmit={submit} className="flex flex-col gap-2" data-open-now>
      <div className="min-w-0">
        <PasswordField
          ref={field}
          label={t('team.list.openNowLabel')}
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          {...(error ? { error } : {})}
        />
      </div>
      <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!password} className="self-start">
        {t('team.list.openNowButton')}
      </Button>
    </form>
  );
}
