import { afterEach, describe, expect, it } from 'vitest';
import { ownBuildId } from './buildId';

function setMeta(content: string | null) {
  document.querySelector('meta[name="cc-build"]')?.remove();
  if (content === null) return;
  const meta = document.createElement('meta');
  meta.name = 'cc-build';
  meta.content = content;
  document.head.appendChild(meta);
}
afterEach(() => setMeta(null));

describe('ownBuildId (the build id lives in index.html, never in a script)', () => {
  it('reads the id the deploy wrote into the page', () => {
    setMeta('71c7232a-mgq8x1k2');
    expect(ownBuildId()).toBe('71c7232a-mgq8x1k2');
  });

  it.each([null, '', '   ', 'dev', '%VITE_BUILD_ID%'])('no usable id (%j): null, as in development', (content) => {
    setMeta(content);
    expect(ownBuildId()).toBeNull();
  });
});
