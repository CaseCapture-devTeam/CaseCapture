/**
 * The id of the build this page was made from ("<git sha>-<time>", set by scripts/deploy.mjs). It is written into index.html (the `cc-build` meta tag),
 * NOT into a script: an id inside a script changes that script's hash on every deploy, and with it the hash of every file that imports it, so every
 * deploy would make the whole app download again (142 files, 2.9 MB in the first real measurement). index.html is a few KB and always changes anyway.
 * `null` in development and wherever no id was set (the tag then holds nothing or the unreplaced placeholder).
 */
export function ownBuildId(): string | null {
  if (typeof document === 'undefined') return null;
  const id = document.querySelector('meta[name="cc-build"]')?.getAttribute('content')?.trim();
  return id && id !== 'dev' && !id.startsWith('%') ? id : null;
}
