import type { SupportContextMeta, SupportLang } from '@casecapture/shared';
import { useSession } from '@/features/auth/session';
import { buildContextMeta } from './screenshot';

/** The context that goes with a picture, read from the live page (no ids, no names; see `buildContextMeta`). */
export function readContext(lang: SupportLang, pathname = window.location.pathname): SupportContextMeta {
  return buildContextMeta(
    { pathname },
    {
      appVersion: (import.meta.env.VITE_APP_VERSION as string | undefined) ?? '0.0.0',
      lang,
      theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
      viewport: { width: window.innerWidth, height: window.innerHeight },
      online: navigator.onLine !== false,
      plan: useSession.getState().licence?.plan.id ?? 'unknown',
    },
  );
}
