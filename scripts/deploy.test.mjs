// Run with: npm run test:scripts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { commandLine, makeBuildId, planDeploy } from './deploy.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

test('the build id is "<sha>-<time in base 36>"', () => {
  assert.equal(makeBuildId('abc1234', 0), 'abc1234-0');
  assert.equal(makeBuildId('abc1234', 36), 'abc1234-10');
  assert.match(makeBuildId('abc1234'), /^abc1234-[0-9a-z]+$/);
});

test('preview runs the same three steps as before, with the id in the web build and in the Worker', () => {
  const steps = planDeploy('preview', 'abc1234-xyz');
  assert.deepEqual(steps.map(commandLine), [
    'VITE_BUILD_ID=abc1234-xyz npm run build -w @casecapture/web -- --mode preview',
    'npx wrangler deploy --env preview --var BUILD_ID:abc1234-xyz',
    'node ../api/node_modules/wrangler/bin/wrangler.js pages deploy --branch staging --commit-dirty=true',
  ]);
  assert.deepEqual(steps.map((s) => path.basename(s.cwd)), [path.basename(path.resolve(here, '..')), 'api', 'pages']);
});

test('the API-only deploy shares its build id with the web build and Worker', () => {
  const steps = planDeploy('preview', 'abc1234-xyz', true);
  assert.deepEqual(steps.map(commandLine), [
    'VITE_BUILD_ID=abc1234-xyz npm run build -w @casecapture/web -- --mode preview',
    'npx wrangler deploy --env preview --var BUILD_ID:abc1234-xyz',
  ]);
});

test('prod builds in production mode and does not use the preview environment or commit-dirty', () => {
  assert.deepEqual(planDeploy('prod', 'abc1234-xyz').map(commandLine), [
    'VITE_BUILD_ID=abc1234-xyz npm run build -w @casecapture/web -- --mode production',
    'npx wrangler deploy --var BUILD_ID:abc1234-xyz',
    'node ../api/node_modules/wrangler/bin/wrangler.js pages deploy --branch main',
  ]);
});

test('an unknown mode is refused, and so is a word with a character a shell could act on', () => {
  assert.throws(() => planDeploy('staging', 'x'), /Unknown mode/);
  assert.throws(() => commandLine({ env: {}, command: ['npx', 'wrangler; rm -rf x'] }), /unexpected character/);
  assert.throws(() => commandLine({ env: {}, command: ['npx', '$(whoami)'] }), /unexpected character/);
});

test('--dry-run prints the id and the commands and runs nothing; a missing mode exits with 2', () => {
  const dry = spawnSync(process.execPath, [path.join(here, 'deploy.mjs'), 'prod', '--dry-run'], { encoding: 'utf8' });
  assert.equal(dry.status, 0);
  assert.match(dry.stdout, /dry run/);
  assert.match(dry.stdout, /Build id: \S+-\S+/);
  assert.match(dry.stdout, /wrangler deploy --var BUILD_ID:/);
  const bad = spawnSync(process.execPath, [path.join(here, 'deploy.mjs')], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
});
