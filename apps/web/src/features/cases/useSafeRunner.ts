import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@/ui/overlays';

/**
 * Run an action so that it (1) cannot run twice at once (a double tap), and (2) never fails silently: an error is
 * logged and shown as a toast. Resolves to true when the action finished without an error.
 */
export function useSafeRunner() {
  const { t } = useTranslation();
  const busy = useRef(new Set<string>());
  return useCallback(
    async (key: string, run: () => Promise<unknown> | unknown): Promise<boolean> => {
      if (busy.current.has(key)) return false;
      busy.current.add(key);
      try {
        await run();
        return true;
      } catch (e) {
        console.error('Action failed', key, e);
        toast(t('common.somethingFailed'), { tone: 'error' });
        return false;
      } finally {
        busy.current.delete(key);
      }
    },
    [t],
  );
}
