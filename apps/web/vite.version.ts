/**
 * Writes `version.json` ({"build": "<id>"}) next to the app's files. It is the cheapest way for a page to ask "which build is live right now?":
 * a few bytes, never saved by the offline worker (its file types are not in the precache list) and never kept by the browser (`/version.json` is
 * `no-store` in public/_headers). The id is the same one that `index.html` carries in the `cc-build` tag (VITE_BUILD_ID, set by scripts/deploy.mjs);
 * a build made without one writes "dev", which the app treats as "no id" (it never forces an update from it).
 */
import { loadEnv, type Plugin } from 'vite';

export const VERSION_FILE = 'version.json';

export function versionFilePlugin(): Plugin {
  let id = 'dev';
  return {
    name: 'casecapture-version-file',
    apply: 'build',
    configResolved(config) {
      const env = loadEnv(config.mode, config.envDir || config.root, 'VITE_');
      const raw = (process.env.VITE_BUILD_ID ?? env.VITE_BUILD_ID ?? '').trim();
      id = raw && /^[A-Za-z0-9._-]{1,64}$/.test(raw) ? raw : 'dev';
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: VERSION_FILE, source: `${JSON.stringify({ build: id })}\n` });
    },
  };
}
