// Deploy CaseCapture:  node scripts/deploy.mjs preview|prod [--worker-only] [--dry-run]
//
// It runs exactly what `npm run deploy:preview` / `deploy:prod` ran before (build the web app, deploy the Worker, deploy the Pages project), with ONE
// extra: a build id, "<git short sha>-<time in base 36>", that is put into BOTH halves so they always agree:
//   - the web app is built with VITE_BUILD_ID=<id>   (what the app was built from)
//   - the Worker is deployed with --var BUILD_ID:<id> (what the pulse tells every open app the server is running)
// An open app that sees a different id from the server knows a newer version is out and offers to reload.
//
// --dry-run only prints the id and the commands. Nothing is run. Stops at the first command that fails.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODES = ['preview', 'prod'];

/** "<git short sha>-<time in base 36>". Two deploys of the same commit still get different ids. */
export function makeBuildId(sha, time = Date.now()) {
  return `${sha}-${time.toString(36)}`;
}

/** The short sha of the commit being deployed ('nogit' when git cannot say). */
function gitShortSha() {
  const out = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' });
  const sha = out.status === 0 ? out.stdout.trim() : '';
  return /^[0-9a-f]{4,40}$/.test(sha) ? sha : 'nogit';
}

/**
 * The commands of one deploy, in order. The same three steps as before:
 *   preview: web build `--mode preview`,    `wrangler deploy --env preview`, `wrangler pages deploy --branch staging --commit-dirty=true`
 *   prod:    web build `--mode production`, `wrangler deploy`,               `wrangler pages deploy --branch main`
 */
export function planDeploy(mode, id, workerOnly = false) {
  if (!MODES.includes(mode)) throw new Error(`Unknown mode "${mode}". Use: preview or prod.`);
  const preview = mode === 'preview';
  const steps = [
    {
      label: 'Build the web app',
      cwd: ROOT,
      env: { VITE_BUILD_ID: id },
      command: ['npm', 'run', 'build', '-w', '@casecapture/web', '--', '--mode', preview ? 'preview' : 'production'],
    },
    {
      label: 'Deploy the Worker (API + web app)',
      cwd: path.join(ROOT, 'apps', 'api'),
      env: {},
      command: ['npx', 'wrangler', 'deploy', ...(preview ? ['--env', 'preview'] : []), '--var', `BUILD_ID:${id}`],
    },
    {
      label: 'Deploy the Pages project',
      // wrangler is a dependency of the API workspace (not hoisted); the Pages command refuses
      // --config, so its own wrangler.toml must sit in the working directory.
      cwd: path.join(ROOT, 'apps', 'pages'),
      env: {},
      command: ['node', '../api/node_modules/wrangler/bin/wrangler.js', 'pages', 'deploy', '--branch', preview ? 'staging' : 'main', ...(preview ? ['--commit-dirty=true'] : [])],
    },
  ];
  return workerOnly ? steps.slice(0, 2) : steps;
}

/** One command as a line of text (what is printed, and what a shell runs). Every word is plain: no quoting is ever needed. */
export function commandLine(step) {
  for (const word of step.command) {
    if (!/^[\w@./:=,+-]+$/.test(word)) throw new Error(`Refusing an unexpected character in "${word}".`);
  }
  const env = Object.entries(step.env).map(([k, v]) => `${k}=${v}`);
  return [...env, ...step.command].join(' ');
}

function run(step) {
  commandLine(step); // refuses an unexpected character before anything runs
  const options = { cwd: step.cwd, env: { ...process.env, ...step.env }, stdio: 'inherit' };
  // Windows: npm and npx are .cmd files, which cannot be started without a shell. Every word was checked by commandLine(), so one joined line is safe.
  const result =
    process.platform === 'win32'
      ? spawnSync(step.command.join(' '), { ...options, shell: true })
      : spawnSync(step.command[0], step.command.slice(1), options);
  return result.error ? 1 : (result.status ?? 1);
}

function main(argv) {
  const args = argv.filter((a) => a !== '--dry-run' && a !== '--worker-only');
  const dry = argv.includes('--dry-run');
  const workerOnly = argv.includes('--worker-only');
  const mode = args[0];
  if (args.length !== 1 || !MODES.includes(mode)) {
    process.stderr.write('Usage: node scripts/deploy.mjs preview|prod [--worker-only] [--dry-run]\n');
    return 2;
  }
  const id = makeBuildId(gitShortSha());
  const steps = planDeploy(mode, id, workerOnly);
  const out = (text) => process.stdout.write(`${text}\n`);
  out(`Deploy ${mode}${dry ? ' (dry run: nothing is executed)' : ''}`);
  out(`Build id: ${id}`);
  for (const [i, step] of steps.entries()) {
    out(`\n[${i + 1}/${steps.length}] ${step.label}`);
    out(`  in ${path.relative(ROOT, step.cwd).split(path.sep).join('/') || '.'}: ${commandLine(step)}`);
    if (dry) continue;
    const code = run(step);
    if (code !== 0) {
      process.stderr.write(`\nStopped: step ${i + 1} failed (exit code ${code}). Nothing after it was run.\n`);
      return code;
    }
  }
  if (!dry) {
    out(`\nDone. Build id ${id} is live in both the web app and the Worker.`);
    // There is no "tell every open app" call: each account has its own live line, and the platform restarts every line when the Worker is deployed. A
    // reconnecting app hears the new build id in the line's first message and switches over at once; an app whose line stayed up hears it at the
    // next check (every 2 minutes while it is in front) at the latest. An app that is opened later asks /version.json first thing. See
    // apps/api/src/live/accountLine.ts, apps/web/src/app/appUpdate.ts and apps/web/src/app/openUpdate.ts.
    out('Open apps hear about it as soon as their live line reconnects (the deploy restarts the lines), and within 2 minutes at the latest. They update at once, even in the middle of work; an app that is opened later updates before it shows anything.');
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
