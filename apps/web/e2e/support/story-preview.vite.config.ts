import { existsSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vite';
import base from '../../vite.config';

/**
 * The app served by Vite's development server, for the pictures and the film of the whole story (e2e/story-preview.spec.ts), where the page imports the app's own modules by
 * their source address. It is the app's own configuration with one addition: the files of every `node_modules` folder above this one may be read (a work tree has the
 * packages in the main folder, which the development server refuses to serve by default).
 */
const here = dirname(fileURLToPath(import.meta.url));
const allow: string[] = [];
for (let dir = resolve(here, '../..'); ; dir = dirname(dir)) {
  if (existsSync(resolve(dir, 'node_modules'))) allow.push(realpathSync(dir));
  if (dirname(dir) === dir) break;
}

export default mergeConfig(base, defineConfig({ server: { fs: { allow } } }));
