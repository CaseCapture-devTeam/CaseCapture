/**
 * Where the photo sorter's own files are served from: our own address (/sorter/), never a third-party host, so no picture or request ever
 * leaves for one and the sorter also works offline once the files were fetched. The two small neural models sit in public/sorter/; the
 * engine files (WebAssembly) are copied from node_modules at build time (vite.sorterAssets.ts). None of them is precached by the service
 * worker (about 18 MB): the first photo a dentist adds fetches them, then the browser keeps them (cache rule in vite.config.ts).
 */
export const SORTER_BASE = '/sorter';
export const SORTER_WASM_BASE = `${SORTER_BASE}/wasm`;
/** BlazeFace (short range): finds faces, 0.23 MB. Google, Apache-2.0. */
export const FACE_MODEL_FILE = 'blaze_face_short_range.tflite';
/** MobileNet-V3 small image embedder: a picture's fingerprint, 4.1 MB. Google, Apache-2.0. */
export const EMBED_MODEL_FILE = 'mobilenet_v3_small.tflite';
export const faceModelUrl = (): string => `${SORTER_BASE}/${FACE_MODEL_FILE}`;
export const embedModelUrl = (): string => `${SORTER_BASE}/${EMBED_MODEL_FILE}`;
/** The engine files the sorter needs from the package (see vite.sorterAssets.ts). */
export const SORTER_WASM_FILES = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm'] as const;
