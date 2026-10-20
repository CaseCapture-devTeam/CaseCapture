/**
 * Puts the photo sorter's engine files under /sorter/wasm/ of the app (the face finder and the picture fingerprint run on MediaPipe's WebAssembly engine),
 * so nothing is fetched from a third-party host. Copied from node_modules at build time, served from node_modules in the dev server: no binary of it is
 * committed to git. The two small models are plain files in public/sorter/. Left out of the service worker's precache (vite.config.ts), like the text reader's.
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';
import { SORTER_WASM_FILES } from './src/features/photos/sorter/assets';

export interface SorterAsset {
  /** File name under /sorter/wasm/. */
  name: string;
  /** Absolute path of the source file. */
  from: string;
}

const resolver = createRequire(import.meta.url);

/** The files to serve. Throws a clear error when one is missing. */
export function sorterAssets(): SorterAsset[] {
  // (the package's own package.json is not an exported path: its main file sits in the package folder)
  const pkg = dirname(resolver.resolve('@mediapipe/tasks-vision'));
  const list = SORTER_WASM_FILES.map((name) => ({ name: name as string, from: join(pkg, 'wasm', name) }));
  for (const a of list) if (!existsSync(a.from)) throw new Error(`The photo sorter's file ${a.name} is missing (${a.from}). Run npm install.`);
  return list;
}

export function sorterContentType(name: string): string {
  return name.endsWith('.js') ? 'text/javascript; charset=utf-8' : name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
}

export function sorterAssetsPlugin(): Plugin {
  return {
    name: 'sorter-assets',
    configureServer(server) {
      const byName = new Map(sorterAssets().map((a) => [a.name, a]));
      server.middlewares.use('/sorter/wasm', (req, res, next) => {
        const name = decodeURIComponent((req.url ?? '').split('?')[0].replace(/^\//, ''));
        const asset = byName.get(name);
        if (!asset) return next();
        res.setHeader('Content-Type', sorterContentType(name));
        res.setHeader('Content-Length', statSync(asset.from).size);
        res.setHeader('Cache-Control', 'no-cache');
        createReadStream(asset.from).pipe(res);
      });
    },
    generateBundle() {
      for (const a of sorterAssets()) this.emitFile({ type: 'asset', fileName: `sorter/wasm/${a.name}`, source: readFileSync(a.from) });
    },
  };
}
