/**
 * The files only an Arabic PDF needs: the font engine chunk (fontkit, about 700 KB, loaded by pdf/render.ts only when a slide holds
 * right-to-left text) and the two Arabic fonts (about 110 KB each). They are NOT in the service worker's precache, so the first
 * install stays small for everybody; they are cached the first time an Arabic PDF is made and then work offline (the runtime rule in
 * vite.config.ts, same idea as the text reader's /ocr/ files).
 */

/** Glob patterns for `workbox.globIgnores` (relative to the build folder). The chunk keeps the file name of its package plus a hash. */
export const PDF_GLOB_IGNORES = ['assets/fontkit*.js', 'fonts/plexar-*.ttf'];

/** Does this request path belong to the on-demand Arabic PDF files? (The runtime caching rule.) */
export const isPdfRuntimeAsset = (pathname: string): boolean => pdfRuntimeMatch({ url: { pathname } as URL });

/**
 * The service worker's rule for these files, as the function workbox is given. Workbox copies the TEXT of this function into the worker
 * file (sw.js), where nothing of this module exists: so it must stand on its own and may name nothing but its argument (it once called
 * `isPdfRuntimeAsset`, which the worker does not have: the rule threw on every request and the Arabic files were never cached).
 */
export const pdfRuntimeMatch = ({ url }: { url: URL }): boolean => /^\/assets\/fontkit[^/]*\.js$/.test(url.pathname) || /^\/fonts\/plexar-\d+\.ttf$/.test(url.pathname);
