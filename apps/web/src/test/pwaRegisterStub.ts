/** Stands in for "virtual:pwa-register" in tests (the real one is made up by vite-plugin-pwa during a build). */
export function registerSW(): () => Promise<void> {
  return async () => undefined;
}
