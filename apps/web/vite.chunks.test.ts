// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENTRY_FILE_NAMES, HASHED_NAME_PATTERN, HEAVY_DIR, HEAVY_GLOB_IGNORES, HEAVY_LIST_FILE, TEXT_DIR, assetFileName, chunkFileName, heavyRuntimeMatch, isHeavyModule, onlyHeavyFolders, textChunkOf } from './vite.chunks';

const src = (p: string) => `D:/work/apps/web/src/${p}`;
const nm = (p: string) => `D:/work/node_modules/${p}`;

describe('text modules get a chunk of their own, named after the file', () => {
  it.each([
    ['i18n/en.ts', 'i18n-en'],
    ['i18n/ar.ts', 'i18n-ar'],
    ['i18n/support.ts', 'i18n-support'],
    ['i18n/console/common.ts', 'i18n-console-common'],
    ['features/drive/i18n.ts', 'i18n-features-drive'],
    ['features/cases/editor/patientRead.i18n.ts', 'i18n-features-cases-editor-patientRead'],
    ['features/portfolio/consoleI18n.ts', 'i18n-features-portfolio-consoleI18n'],
    ['ui/fold.i18n.ts', 'i18n-ui-fold'],
  ])('%s -> %s', (rel, name) => expect(textChunkOf(src(rel))).toBe(name));

  it('the i18n setup (it holds the library) and tests are not text files', () => {
    expect(textChunkOf(src('i18n/index.ts'))).toBeUndefined();
    expect(textChunkOf(src('i18n/i18n.test.ts'))).toBeUndefined();
    expect(textChunkOf(src('features/drive/store.ts'))).toBeUndefined();
    expect(textChunkOf(nm('i18next/dist/esm/i18next.js'))).toBeUndefined();
    expect(textChunkOf(nm('some-lib/i18n.ts'))).toBeUndefined();
  });

  it('works with Windows paths and query strings', () => {
    expect(textChunkOf('D:\\work\\apps\\web\\src\\features\\drive\\i18n.ts?x=1')).toBe('i18n-features-drive');
  });
});

describe('file names', () => {
  it('a text chunk has a fixed name (no hash), so nothing that imports it changes when a sentence changes', () => {
    const name = chunkFileName({ name: 'i18n-features-drive', facadeModuleId: null, moduleIds: [src('features/drive/i18n.ts')] });
    expect(name).toBe(`${TEXT_DIR}/[name].js`);
    expect(name).not.toContain('[hash]');
  });

  it('the engines are heavy and sit in the heavy folder, with a hash', () => {
    for (const id of [nm('pdfjs-dist/legacy/build/pdf.mjs'), nm('pdf-lib/es/index.js'), nm('pptxgenjs/dist/pptxgen.es.js'), nm('jszip/dist/jszip.min.js'), nm('react-dom/server.browser.js'), src('features/admin/pages/Finance.tsx'), src('features/howItWorks/HowItWorksPage.tsx')]) {
      expect(chunkFileName({ name: 'x', facadeModuleId: id, moduleIds: [id], isDynamicEntry: true }), id).toBe(`${HEAVY_DIR}/[name]-[hash].js`);
    }
  });

  it('a chunk holding a heavy-only module is heavy even when it is not built around it', () => {
    expect(chunkFileName({ name: 'generate', facadeModuleId: null, moduleIds: [src('features/export/styles.ts'), src('features/export/generate.ts')] })).toBe(`${HEAVY_DIR}/[name]-[hash].js`);
    expect(chunkFileName({ name: 'artInput', facadeModuleId: null, moduleIds: [src('features/sample/art/anatomy.ts')] })).toBe(`${HEAVY_DIR}/[name]-[hash].js`);
  });

  it('core screens, shared code and the first file keep the usual hashed name', () => {
    for (const ids of [[src('features/cases/editor/Editor.tsx')], [src('features/settings/SettingsPage.tsx')], [src('ui/primitives.tsx')], [nm('react-dom/cjs/react-dom.production.min.js')], [src('features/export/kept.ts'), src('features/cases/pointPhotos.ts')]]) {
      expect(chunkFileName({ name: 'x', facadeModuleId: ids[0], moduleIds: ids, isDynamicEntry: true }), ids.join()).toBe('assets/[name]-[hash].js');
    }
    expect(chunkFileName({ name: 'index', isEntry: true, facadeModuleId: src('main.tsx'), moduleIds: [src('main.tsx')] })).toBe('assets/[name]-[hash].js');
  });

  it('a shared chunk of admin code that the app itself also needs is NOT moved out (only whole lazy chunks are)', () => {
    const ids = [src('features/admin/api.ts'), src('features/admin/access.ts')];
    expect(onlyHeavyFolders(ids)).toBe(true);
    expect(chunkFileName({ name: 'States', facadeModuleId: null, moduleIds: ids, isDynamicEntry: false })).toBe('assets/[name]-[hash].js');
    expect(chunkFileName({ name: 'Overview', facadeModuleId: null, moduleIds: ids, isDynamicEntry: true })).toBe(`${HEAVY_DIR}/[name]-[hash].js`);
  });

  it('mixed chunks (heavy and core code together) are not heavy', () => {
    expect(onlyHeavyFolders([src('features/export/kept.ts'), src('features/cases/pointPhotos.ts')])).toBe(false);
    expect(onlyHeavyFolders([nm('lucide-react/dist/esm/icons/x.mjs')])).toBe(false);
    expect(isHeavyModule(src('features/cases/editor/ExportStep.tsx'))).toBe(false);
    expect(isHeavyModule(undefined)).toBe(false);
  });

  it('the PDF reader worker is heavy; other assets keep the usual name', () => {
    expect(assetFileName({ names: ['pdf.worker.min.mjs'] })).toBe(`${HEAVY_DIR}/[name]-[hash][extname]`);
    expect(assetFileName({ names: ['inter-latin-wght-normal.woff2'] })).toBe('assets/[name]-[hash][extname]');
  });
});

describe('the service worker rules', () => {
  it('heavy files are left out of the precache; the text files and the shell are not', () => {
    expect(HEAVY_GLOB_IGNORES).toEqual([`${HEAVY_DIR}/**`]);
    expect(HASHED_NAME_PATTERN.test('assets/Editor-D7YuWtPS.js')).toBe(true);
    // fixed-name text files get a content revision (otherwise an edited sentence is never noticed)
    expect(HASHED_NAME_PATTERN.test('assets/i18n/i18n-en.js')).toBe(false);
    // the first file of the app has a fixed name too: it needs a revision, or a new version of it would never be noticed
    expect(ENTRY_FILE_NAMES).toBe('assets/[name].js');
    expect(HASHED_NAME_PATTERN.test('assets/index.js')).toBe(false);
    expect(HASHED_NAME_PATTERN.test('assets/index-M8zWP3lL.css')).toBe(true);
    expect(HASHED_NAME_PATTERN.test('index.html')).toBe(false);
  });

  it('the rule given to the worker stands on its own (workbox copies its text into sw.js)', () => {
    const alone = new Function(`return (${heavyRuntimeMatch.toString()})`)() as typeof heavyRuntimeMatch;
    const ask = (path: string) => alone({ url: new URL(`https://app.example${path}`) });
    expect(ask('/assets/heavy/generate-Kpinclb7.js')).toBe(true);
    expect(ask('/assets/heavy/pdf.worker.min-BmVo14Nb.mjs')).toBe(true);
    expect(ask('/assets/Editor-D7YuWtPS.js')).toBe(false);
    expect(ask('/assets/i18n/i18n-en.js')).toBe(false);
    expect(ask('/ocr/worker.min.js')).toBe(false);
  });
});

// Needs `npm run build` first (it checks what the build wrote); skipped when there is no build folder.
const dist = new URL('./dist/', import.meta.url);
const built = existsSync(new URL('sw.js', dist));

describe.skipIf(!built)('in the built app', () => {
  const sw = built ? readFileSync(new URL('sw.js', dist), 'utf8') : '';
  const manifest = [...sw.matchAll(/\{url:"([^"]+)",revision:(null|"[^"]*")\}/g)].map((m) => ({ url: m[1]!, revision: m[2]! }));
  const urls = manifest.map((m) => m.url);
  const heavyFiles = built ? readdirSync(new URL(`${HEAVY_DIR}/`, dist)) : [];

  it('the shell and the core screens are precached', () => {
    expect(urls).toContain('index.html');
    for (const part of ['assets/index.js', 'assets/Editor-', 'assets/SettingsPage-', 'assets/HomePage-', 'assets/Library-', 'assets/react-dom-', 'assets/i18n/i18n-en.js', 'assets/i18n/i18n-ar.js', 'brand/']) {
      expect(urls.some((u) => u.includes(part)), part).toBe(true);
    }
  });

  it('the heavy engines are NOT precached: the PDF engines and worker, PowerPoint, zip, the export and video builders, the story scenes, the home film, the console', () => {
    expect(urls.filter((u) => u.startsWith(`${HEAVY_DIR}/`))).toEqual([]);
    expect(heavyFiles.length).toBeGreaterThan(20);
    for (const engine of ['pdf-', 'pdf.worker.min-', 'es-', 'pptxgen.es-', 'jszip.min-', 'generate-', 'buildCaseHtml-', 'HowItWorksPage-', 'FilmScenes-', 'Finance-', 'Messaging-', 'CephEditor-', 'artInput-', 'server.browser-']) {
      expect(heavyFiles.some((f) => f.startsWith(engine)), engine).toBe(true);
      expect(urls.some((u) => u.includes(`/${engine}`) || u.includes(`assets/${engine}`)), `${engine} must not be precached`).toBe(false);
    }
  });

  it('a heavy file is cached for good the first time it is used, and a page of the app is never answered in its place', () => {
    expect(sw).toContain('heavy-engines');
    expect(sw).toMatch(/text\/html/); // the "front page instead of a missing file" guard
    expect(sw).not.toMatch(/heavyRuntimeMatch/); // the rule stands on its own in the worker
  });

  it('the text files are precached WITH a content revision (a fixed name needs one)', () => {
    const text = manifest.filter((m) => m.url.startsWith(`${TEXT_DIR}/`));
    expect(text.length).toBeGreaterThan(30);
    for (const m of text) expect(m.revision, m.url).not.toBe('null');
    const hashed = manifest.find((m) => m.url.startsWith('assets/Editor-'))!;
    expect(hashed.revision).toBe('null');
    // the first file of the app has a fixed name as well, so it has a revision too
    expect(manifest.find((m) => m.url === 'assets/index.js')?.revision).not.toBe('null');
  });

  it('no screen file names the first file of the app with a hash (that is what made one deploy change 140 files)', () => {
    const html = readFileSync(new URL('index.html', dist), 'utf8');
    expect(html).toContain('/assets/index.js');
    const hashedEntries = readdirSync(new URL('assets/', dist)).filter((f) => /^index-[A-Za-z0-9_-]{8}\.js$/.test(f));
    expect(hashedEntries).toEqual([]);
  });

  it('the list of heavy files is written, precached, and every file in it exists', () => {
    const list = JSON.parse(readFileSync(new URL(HEAVY_LIST_FILE, dist), 'utf8')) as { heavy: string[] };
    expect(list.heavy.length).toBe(heavyFiles.length);
    for (const f of list.heavy) expect(existsSync(new URL(f, dist)), f).toBe(true);
    expect(urls).toContain(HEAVY_LIST_FILE);
  });

  it('the first file of the app does not import a heavy or a missing file', () => {
    const html = readFileSync(new URL('index.html', dist), 'utf8');
    const entry = /src="\/(assets\/index\.js)"/.exec(html)?.[1];
    expect(entry).toBeTruthy();
    const body = readFileSync(new URL(entry!, dist), 'utf8');
    // the preload map of lazy parts may name heavy files (they load on demand); a STATIC import of one would stop the app from starting offline
    expect(body).not.toMatch(/(?:from|import)\s*["']\.\/heavy\//);
  });
});
