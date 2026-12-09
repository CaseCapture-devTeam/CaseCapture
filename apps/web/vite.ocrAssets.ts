/**
 * Puts the text reader's engine files under /ocr/ of the app, so nothing is fetched from a third-party host (the privacy and offline
 * reasons are in src/features/reader/assets.ts). The files are copied from node_modules at build time and served from node_modules
 * in the dev server: no binary is committed to git.
 *
 *   worker.min.js                      tesseract.js worker script
 *   tesseract-core-simd-lstm.wasm.js   the engine (wasm included in the file), for browsers with SIMD
 *   tesseract-core-lstm.wasm.js        the same without SIMD
 *   eng.traineddata.gz, ara.traineddata.gz   language data (the "best, integer" LSTM models, as tesseract.js uses them)
 *
 * They are deliberately left out of the service worker's precache (vite.config.ts): see there.
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

export interface OcrAsset {
  /** File name under /ocr/. */
  name: string;
  /** Absolute path of the source file. */
  from: string;
}

const resolver = createRequire(import.meta.url);

function packageDir(pkg: string, from?: string): string {
  return dirname(resolver.resolve(`${pkg}/package.json`, from ? { paths: [from] } : undefined));
}

/** The files to serve, resolved from node_modules. Throws a clear error when one is missing. */
export function ocrAssets(): OcrAsset[] {
  const tess = packageDir('tesseract.js');
  const core = packageDir('tesseract.js-core', tess);
  const list: OcrAsset[] = [
    { name: 'worker.min.js', from: join(tess, 'dist', 'worker.min.js') },
    { name: 'tesseract-core-simd-lstm.wasm.js', from: join(core, 'tesseract-core-simd-lstm.wasm.js') },
    { name: 'tesseract-core-lstm.wasm.js', from: join(core, 'tesseract-core-lstm.wasm.js') },
    ...['eng', 'ara'].map((lang) => ({ name: `${lang}.traineddata.gz`, from: join(packageDir(`@tesseract.js-data/${lang}`), '4.0.0_best_int', `${lang}.traineddata.gz`) })),
  ];
  for (const a of list) if (!existsSync(a.from)) throw new Error(`The text reader's file ${a.name} is missing (${a.from}). Run npm install.`);
  return list;
}

export function contentTypeOf(name: string): string {
  return name.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
}

export function ocrAssetsPlugin(): Plugin {
  return {
    name: 'ocr-assets',
    configureServer(server) {
      const byName = new Map(ocrAssets().map((a) => [a.name, a]));
      server.middlewares.use('/ocr', (req, res, next) => {
        const name = decodeURIComponent((req.url ?? '').split('?')[0].replace(/^\//, ''));
        const asset = byName.get(name);
        if (!asset) return next();
        res.setHeader('Content-Type', contentTypeOf(name));
        res.setHeader('Content-Length', statSync(asset.from).size);
        res.setHeader('Cache-Control', 'no-cache');
        createReadStream(asset.from).pipe(res);
      });
    },
    generateBundle() {
      for (const a of ocrAssets()) this.emitFile({ type: 'asset', fileName: `ocr/${a.name}`, source: readFileSync(a.from) });
    },
  };
}
