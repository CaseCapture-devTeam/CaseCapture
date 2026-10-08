import { create } from 'zustand';
import type { AppConfigResponse, GlobalFeatures } from '@casecapture/shared';
import { api } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { combineFeatures } from './features';

/**
 * The owner's public switches (registration open, maintenance banner, support contact, legal version, global feature
 * kill switches). Anyone can read them, even before signing in. The last answer is remembered so the app still knows
 * them offline.
 */

const CACHE_KEY = 'cc.appConfig';
const REFRESH_MS = 5 * 60 * 1000;

interface AppConfigState {
  config: AppConfigResponse | null;
  /** True once the first answer (or a remembered one) is in. */
  loaded: boolean;
  load: () => Promise<void>;
}

function readCache(): AppConfigResponse | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as AppConfigResponse) : null;
  } catch {
    return null;
  }
}

export const useAppConfig = create<AppConfigState>((set) => ({
  config: null,
  loaded: false,
  async load() {
    try {
      const config = await api.appConfig();
      set({ config, loaded: true });
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(config));
      } catch {
        /* storage blocked */
      }
    } catch {
      // Offline or server down: keep whatever we know, and stop showing "loading".
      set((s) => ({ config: s.config ?? readCache(), loaded: true }));
    }
  },
}));

let started = false;
/** Called once at app start. Refreshes every 5 minutes and when the tab comes back. */
export function startAppConfig(): void {
  if (started) return;
  started = true;
  useAppConfig.setState({ config: readCache() });
  void useAppConfig.getState().load();
  window.setInterval(() => document.visibilityState === 'visible' && void useAppConfig.getState().load(), REFRESH_MS);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void useAppConfig.getState().load());
  window.addEventListener('online', () => void useAppConfig.getState().load());
}

/** What the owner switched on or off for everybody (OCR, web-page export, templates, backup, Drive backup). */
export function useGlobalFeatures(): GlobalFeatures {
  const fromLicence = useSession((s) => s.licence?.globalFeatures);
  const fromConfig = useAppConfig((s) => s.config?.globalFeatures);
  return combineFeatures(fromLicence, fromConfig);
}

/** The same answer as {@link useGlobalFeatures} for code that is not a component (it runs inside an editor update). */
export function currentGlobalFeatures(): GlobalFeatures {
  return combineFeatures(useSession.getState().licence?.globalFeatures, useAppConfig.getState().config?.globalFeatures);
}

export { combineFeatures, localized } from './features';
