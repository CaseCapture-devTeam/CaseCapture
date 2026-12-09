import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Makes the two builds (A and B) before the update tests run. */
export default function globalSetup(): void {
  const script = fileURLToPath(new URL('./build.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script], { stdio: 'inherit', env: process.env });
  if (r.status !== 0) throw new Error('Building the two versions for the update test failed.');
}
