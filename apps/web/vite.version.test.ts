// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VERSION_FILE, versionFilePlugin } from './vite.version';

/** Runs the plugin the way a build does and returns the file it emits. */
function emitted(envId: string | undefined): { fileName: string; source: string } | null {
  const old = process.env.VITE_BUILD_ID;
  if (envId === undefined) delete process.env.VITE_BUILD_ID;
  else process.env.VITE_BUILD_ID = envId;
  try {
    const plugin = versionFilePlugin() as unknown as { configResolved: (c: unknown) => void; generateBundle: (this: { emitFile: (f: unknown) => void }) => void };
    plugin.configResolved({ mode: 'production', envDir: '/nonexistent-dir-for-the-test', root: '/nonexistent-dir-for-the-test' });
    let out: { fileName: string; source: string } | null = null;
    plugin.generateBundle.call({ emitFile: (f) => (out = f as { fileName: string; source: string }) });
    return out;
  } finally {
    if (old === undefined) delete process.env.VITE_BUILD_ID;
    else process.env.VITE_BUILD_ID = old;
  }
}

afterEach(() => vi.restoreAllMocks());

describe('version.json (which build is live)', () => {
  it('is written with the build id the deploy gave (the same id as the cc-build tag of index.html)', () => {
    const file = emitted('ab12cd3-lq3x9');
    expect(file?.fileName).toBe(VERSION_FILE);
    expect(JSON.parse(file!.source)).toEqual({ build: 'ab12cd3-lq3x9' });
  });

  it('says "dev" for a build made without an id, or with an odd one', () => {
    expect(JSON.parse(emitted(undefined)!.source)).toEqual({ build: 'dev' });
    expect(JSON.parse(emitted('')!.source)).toEqual({ build: 'dev' });
    expect(JSON.parse(emitted('<b>"x"</b>')!.source)).toEqual({ build: 'dev' });
  });

  it('is only part of a build, not of the dev server', () => {
    expect((versionFilePlugin() as { apply?: string }).apply).toBe('build');
  });
});
