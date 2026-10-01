import { create } from 'zustand';

/**
 * "Install the app": CaseCapture can be added to the phone / desktop like a real app (it then opens full-screen and
 * works offline). Chrome, Edge and Android offer a one-tap install (`beforeinstallprompt`); iPhone/iPad and other
 * browsers have no such button, so we show short steps instead.
 */

/** The browser event that carries the one-tap install prompt (not in the standard TypeScript DOM types). */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallHow = 'prompt' | 'ios' | 'manual';

interface InstallState {
  /** True when the app already runs as an installed app (nothing to offer). */
  installed: boolean;
  /** How this device installs: a one-tap prompt, the iPhone steps, or the browser-menu steps. */
  how: InstallHow;
  /** One-tap install. Resolves true if the dentist accepted. Only valid when `how === 'prompt'`. */
  install: () => Promise<boolean>;
}

export function isStandalone(win: Pick<Window, 'matchMedia' | 'navigator'> = window): boolean {
  const iosStandalone = (win.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || !!win.matchMedia?.('(display-mode: standalone)').matches;
}

export function isIos(ua: string, maxTouchPoints = 0): boolean {
  // iPadOS reports itself as a Mac; a Mac with a touch screen is an iPad.
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
}

let deferred: InstallPromptEvent | null = null;

export const useInstall = create<InstallState>((set) => ({
  installed: false,
  how: 'manual',
  async install() {
    const event = deferred;
    if (!event) return false;
    await event.prompt();
    const { outcome } = await event.userChoice;
    // A prompt can be used once; the browser fires a new event if it can be offered again.
    deferred = null;
    set({ how: 'manual' });
    if (outcome === 'accepted') set({ installed: true });
    return outcome === 'accepted';
  },
}));

/** Call once at app start. Safe to call twice. */
let started = false;
export function startInstall(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  useInstall.setState({
    installed: isStandalone(),
    how: isIos(navigator.userAgent, navigator.maxTouchPoints) ? 'ios' : 'manual',
  });
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep it for our own button instead of the browser's mini-bar
    deferred = e as InstallPromptEvent;
    useInstall.setState({ how: 'prompt' });
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    useInstall.setState({ installed: true });
  });
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', (e) => {
    if (e.matches) useInstall.setState({ installed: true });
  });
}
