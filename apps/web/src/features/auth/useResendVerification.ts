import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@/ui/overlays';
import { api } from './api';
import { messageFor } from './errors';

/** "Resend the verification email" with loading state and a toast for success or failure. */
export function useResendVerification() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const resend = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.resendVerification();
      toast(t('account.resent'), { tone: 'ok' });
    } catch (err) {
      toast(messageFor(t, err), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return { resend, busy };
}
