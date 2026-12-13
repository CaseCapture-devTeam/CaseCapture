import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@/ui/overlays';
import { useNavMenu } from '@/app/navMenu';
import { useSession } from './session';

/** One-tap log out. Saves the last edits first, always keeps this device's cases, then confirms with a short toast. */
export function useLogout(): () => void {
  const { t } = useTranslation();
  const logout = useSession((s) => s.logout);
  return useCallback(() => {
    // The side menu is closed first: logging out from inside it must never leave it open for the next sign-in.
    useNavMenu.getState().hide();
    logout().then(
      () => toast(t('account.loggedOut')),
      (err) => {
        console.error(err);
        toast(t('account.loggedOutFailed'), { tone: 'error' });
      },
    );
  }, [logout, t]);
}
