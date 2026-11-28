import type { Plugin } from 'vite';

/**
 * HOW THE BUILD NAMES AND SORTS ITS FILES, so that an update downloads little and a text change does not touch the whole app.
 *
 * Two kinds of file get special treatment; everything else keeps the usual hashed name (assets/<name>-<hash>.js):
 *
 * 1. TEXT FILES (assets/i18n/<name>.js, NO hash in the name). Every file of the app that is only words (src/i18n/*, and each feature's i18n file)
 *    is its own chunk with a fixed name. A hashed chunk that imports another names it WITH its hash, so a change in one chunk changes the file
 *    of everything that imports it, and so on up to the first file of the app: one edited sentence used to change 177 files (5 MB). Nothing
 *    imports a text file by a hash any more, so an edited sentence changes ONLY its own text file. The service worker still notices the change
 *    (the file is listed in its precache with a content revision, because the name has no hash) and `_headers` makes browsers ask again.
 *
 * 1b. THE FIRST FILE (assets/index.js) has a fixed name for the same reason (see ENTRY_FILE_NAMES).
 *
 * 2. HEAVY FILES (assets/heavy/<name>-<hash>.js). The big engines that few visits need: the PDF engines and their worker, the PowerPoint
 *    engine, the zip engine, the export and video builders, the text and X-ray readers, the How it works scenes, the home film, the sample
 *    case pictures and the owner's console. They are NOT in the service worker's precache (a first install is about half the size, and an
 *    update that touches them is not downloaded again for everyone): the first time a dentist uses one it is cached for good (CacheFirst
 *    rule in vite.config.ts), and `src/app/heavyWarm.ts` brings the new copy of an engine they already used in quietly after an update, so
 *    the engine they used once keeps working offline. A heavy file must never be needed to START the app: the guard plugin below fails the
 *    build if the first file of the app imports one.
 */

export const TEXT_DIR = 'assets/i18n';
export const HEAVY_DIR = 'assets/heavy';
/** The list of the heavy files of one build (file names, no hash decisions needed by the page), written next to the app. */
export const HEAVY_LIST_FILE = 'heavy-files.json';

const slashes = (id: string): string => id.replace(/\\/g, '/').replace(/\?.*$/, '');

/** The part of a module's address after `/src/` (or '' for a module outside the app's own source). */
const inSource = (id: string): string => {
  const p = slashes(id);
  if (p.includes('/node_modules/')) return '';
  const i = p.lastIndexOf('/src/');
  return i < 0 ? '' : p.slice(i + 5);
};

/**
 * Files that look like text files but are NOT only words: they use the running translator (`import i18n from '@/i18n'`), which sits in the first
 * file of the app. A text chunk that imported it would make a loop (the first file imports the text, the text imports the first file) and
 * a loop of files is read before it is ready. They stay ordinary files.
 */
const NOT_TEXT = [/^features\/home\/film\/i18n\.ts$/];

/** Plain-words helpers that only the text files (and a few screens) use. They go with the text so the text never needs an ordinary file. */
const TEXT_HELPERS = [/^features\/patientPage\/chargeWords\.ts$/, /^index\.ts$/, /^vocabulary\.ts$/];

/** The name of the text chunk a module belongs to, or undefined when the module is not a text file. */
export function textChunkOf(id: string): string | undefined {
  const rel = inSource(id);
  if (!rel || /\.test\.tsx?$/.test(rel) || NOT_TEXT.some((re) => re.test(rel))) return undefined;
  const isText = rel.startsWith('i18n/') ? rel !== 'i18n/index.ts' : /(^|\/)(i18n[A-Z]?\w*|consoleI18n|[\w.-]+\.i18n)\.ts$/.test(rel) || TEXT_HELPERS.some((re) => re.test(rel));
  if (!isText) return undefined;
  const flat = rel
    .replace(/\.ts$/, '')
    .replace(/^i18n\//, '')
    .replace(/(^|\/)i18n$/, '')
    .replace(/\.i18n$/, '')
    .replace(/\//g, '-')
    .replace(/-$/, '');
  return `i18n-${flat || 'core'}`;
}

/** Addresses (normalised, after `/`) whose chunk is heavy when the chunk is BUILT AROUND them (its entry module). */
const HEAVY_ENTRY: RegExp[] = [
  /\/node_modules\/pdfjs-dist\//,
  /\/node_modules\/pdf-lib\//,
  /\/node_modules\/@pdf-lib\//,
  /\/node_modules\/pptxgenjs\//,
  /\/node_modules\/jszip\//,
  /\/node_modules\/tesseract\.js(-core)?\//,
  /\/node_modules\/@mediapipe\/tasks-vision\//,
  /\/src\/features\/photos\/sorter\/vision\.ts$/,
  /\/node_modules\/bidi-js\//,
  /\/node_modules\/react-dom\/server/,
  /\/src\/features\/specialties\/widgets\/CephEditor\.tsx$/,
  /\/src\/features\/export\/(generate|html\/buildCaseHtml|video\/engine|preview\/renderSvg|check\/ExportCheckPage)\.tsx?$/,
  /\/src\/features\/reader\/(engine|open)\.ts$/,
  /\/src\/features\/cases\/editor\/PatientReadDialog\.tsx$/,
  /\/src\/features\/specialties\/widgets\/cephRead\//,
  /\/src\/features\/specialties\/widgets\/tools\/ceph\.tool\.ts$/,
  /\/src\/features\/photos\/(ocr|cephRead)\.ts$/,
  /\/src\/features\/howItWorks\/(useStoryPlayer|HowItWorksPage)\.tsx?$/,
  /\/src\/features\/home\/film\//,
  /\/src\/features\/sample\/art\//,
  /\/src\/features\/admin\/(pages|content|finance|marketing|messaging|insights|usage)\//,
];

/**
 * Modules that exist only for a heavy chunk: if a chunk holds one of them it is heavy, even when the build did not make that module the chunk's entry
 * (shared code can end up in the same chunk). A module that core screens also import must NOT be listed here (the guard below would fail the build).
 */
const HEAVY_MARKER: RegExp[] = [
  /\/src\/features\/export\/(generate|html\/buildCaseHtml|pptx\/deck|pdf\/render|video\/engine)\.tsx?$/,
  /\/src\/features\/howItWorks\/(Illustrations|useStoryPlayer)\.tsx?$/,
  /\/src\/features\/sample\/art\/anatomy\.ts$/,
  /\/src\/features\/home\/film\/(data\.ts|FilmScenes\.tsx)$/,
];

/** Is a chunk built around this module (its entry, or its first module) one of the heavy ones? */
export function isHeavyModule(id: string | null | undefined): boolean {
  if (!id) return false;
  const p = slashes(id);
  return HEAVY_ENTRY.some((re) => re.test(p));
}

/** Folders of the app's own source that only heavy chunks live in: a chunk made ONLY of modules from these (plus libraries) is heavy. */
const HEAVY_FOLDERS = ['features/admin/', 'features/howItWorks/', 'features/home/film/', 'features/sample/art/', 'features/export/', 'features/reader/', 'features/specialties/widgets/cephRead/'];

/** Is every module of the app's own source in this chunk inside one of the heavy folders (and is there at least one)? */
export function onlyHeavyFolders(moduleIds: readonly string[]): boolean {
  const own = moduleIds.map(inSource).filter((rel) => rel !== '' && !rel.startsWith('i18n/'));
  return own.length > 0 && own.every((rel) => HEAVY_FOLDERS.some((f) => rel.startsWith(f)));
}

interface ChunkInfo {
  name: string;
  facadeModuleId?: string | null;
  moduleIds?: readonly string[];
  isEntry?: boolean;
  isDynamicEntry?: boolean;
}

/** The text file name for chunks made of words, the heavy folder for the engines, the usual hashed name for everything else. */
export function chunkFileName(chunk: ChunkInfo): string {
  if (chunk.isEntry) return 'assets/[name]-[hash].js';
  if (chunk.name.startsWith('i18n-') && (chunk.moduleIds ?? []).some((id) => textChunkOf(id) !== undefined)) return `${TEXT_DIR}/[name].js`;
  if (isHeavyModule(chunk.facadeModuleId) || (chunk.moduleIds ?? []).some((id) => HEAVY_MARKER.some((re) => re.test(slashes(id)))) || (chunk.isDynamicEntry === true && onlyHeavyFolders(chunk.moduleIds ?? []))) return `${HEAVY_DIR}/[name]-[hash].js`;
  return 'assets/[name]-[hash].js';
}

/**
 * The first file of the app (assets/index.js) has a FIXED name too. About 140 other files import things from it; with a hash in its name each of them
 * named it with the hash, so every deploy (the first file changes at every deploy: it names every screen with its hash) changed all 140 of them, and an update
 * downloaded 2.8 MB even for a one-line fix. With a fixed name only the file itself is downloaded again. Like the text files it has a content revision in the
 * precache and `_headers` asks browsers for it again every time.
 */
export const ENTRY_FILE_NAMES = 'assets/[name].js';

/**
 * The files whose name already carries a content hash, so the service worker's precache needs no revision for them (workbox `dontCacheBustURLsMatching`).
 * vite-plugin-pwa's default is "everything under assets/", which would leave the fixed-name text files (assets/i18n/) without a revision: an edited sentence
 * would never be noticed. Text files and the first file are excluded here, so they get a content revision.
 */
export const HASHED_NAME_PATTERN = /^assets\/(?!i18n\/|index\.js$)/;

/** Assets that are not scripts: the PDF reader's worker file is heavy; the rest keep the usual name. */
export function assetFileName(asset: { names?: string[]; name?: string }): string {
  const name = asset.names?.[0] ?? asset.name ?? '';
  return /^pdf\.worker/.test(name) ? `${HEAVY_DIR}/[name]-[hash][extname]` : 'assets/[name]-[hash][extname]';
}

/**
 * Code splitting for the build: every text module becomes a chunk of its own. `includeDependenciesRecursively: false` is what keeps one text
 * module from dragging all the modules it imports into its chunk (without it the whole language tree ended up in one file).
 */
export const textCodeSplitting = {
  includeDependenciesRecursively: false,
  groups: [{ name: (id: string): string | null => textChunkOf(id) ?? null, minSize: 0 }],
};

/** Glob patterns (relative to the build folder) that the service worker must not precache. */
export const HEAVY_GLOB_IGNORES = [`${HEAVY_DIR}/**`];

/**
 * The service worker's rule for the heavy files, as workbox is given it. Workbox copies the TEXT of this function into sw.js, where nothing of
 * this module exists: it must stand on its own and name nothing but its argument.
 */
export const heavyRuntimeMatch = ({ url }: { url: URL }): boolean => url.pathname.indexOf('/assets/heavy/') === 0;

/**
 * Build guards and the heavy list:
 *  - FAILS the build if the first file of the app (or anything it imports at start) is a heavy file: a heavy file is not precached, so the app
 *    could not start offline on a first run. Fix by moving the shared piece out of the heavy chunk, or by taking the module off HEAVY_ENTRY.
 *  - writes `heavy-files.json` (the list of this build's heavy files) so `src/app/heavyWarm.ts` can refresh the engines a dentist already used.
 */
export function chunkGuardPlugin(): Plugin {
  return {
    name: 'cc-chunk-guard',
    apply: 'build',
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((c) => c.type === 'chunk');
      const byFile = new Map(chunks.map((c) => [c.fileName, c]));
      const start = new Set<string>();
      const walk = (file: string) => {
        if (start.has(file)) return;
        start.add(file);
        for (const dep of byFile.get(file)?.imports ?? []) walk(dep);
      };
      for (const c of chunks) if (c.isEntry) walk(c.fileName);
      const wrong = [...start].filter((f) => f.startsWith(`${HEAVY_DIR}/`));
      if (wrong.length > 0) this.error(`The app cannot start without these heavy files, but they are not precached: ${wrong.join(', ')}`);
      // A text file must never be part of a loop of files (it imports an ordinary file that, directly or through others, imports it back): a loop is read
      // before it is ready, and the text would come up empty (the first real check of this build found exactly that).
      for (const c of chunks.filter((x) => x.fileName.startsWith(`${TEXT_DIR}/`))) {
        const seen = new Set<string>();
        const stack = [...c.imports];
        while (stack.length > 0) {
          const f = stack.pop()!;
          if (f === c.fileName) this.error(`The text file ${c.fileName} is part of a loop of files; move what it imports into the text files (TEXT_HELPERS in vite.chunks.ts).`);
          if (seen.has(f)) continue;
          seen.add(f);
          stack.push(...(byFile.get(f)?.imports ?? []));
        }
      }
      const heavy = Object.keys(bundle)
        .filter((f) => f.startsWith(`${HEAVY_DIR}/`))
        .sort();
      this.emitFile({ type: 'asset', fileName: HEAVY_LIST_FILE, source: JSON.stringify({ heavy }) });
    },
  };
}
