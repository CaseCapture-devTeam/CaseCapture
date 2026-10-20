import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `oneAddress.ts` runs when it is imported, so each case loads a fresh copy under a made-up address. A test address must start the move and keep the app
 * from starting (`movingAway`); `www.` still goes straight to the main address; the main address and a local one are left alone.
 */
const startMove = vi.fn();
vi.mock('./moveEnv', () => ({ startMove: () => startMove() }));

async function visit(url: string) {
  const u = new URL(url);
  const replace = vi.fn();
  vi.stubGlobal('location', { protocol: u.protocol, hostname: u.hostname, port: u.port, pathname: u.pathname, search: u.search, hash: u.hash, replace });
  vi.resetModules();
  const mod = await import('./oneAddress');
  return { replace, movingAway: mod.movingAway };
}

beforeEach(() => startMove.mockClear());
afterEach(() => vi.unstubAllGlobals());

describe('one address: test addresses', () => {
  it('starts the move, and the app does not start, on the free working address, on a per-publish address and on a workers address', async () => {
    for (const url of ['https://casecapture.pages.dev/cases', 'https://0a1b2c3d.casecapture.pages.dev/', 'https://casecapture-preview.fayoum.workers.dev/s/abc#key']) {
      startMove.mockClear();
      const seen = await visit(url);
      expect(seen.movingAway, url).toBe(true);
      expect(startMove, url).toHaveBeenCalledTimes(1);
      expect(seen.replace, url).not.toHaveBeenCalled();
    }
  });

  it('leaves the main address, localhost and an IP alone', async () => {
    for (const url of ['https://casecapture.pro/cases', 'http://localhost:5173/', 'http://127.0.0.1:8787/']) {
      const seen = await visit(url);
      expect(seen.movingAway, url).toBe(false);
      expect(startMove, url).not.toHaveBeenCalled();
      expect(seen.replace, url).not.toHaveBeenCalled();
    }
  });

  it('still sends www. straight to the main address, keeping the key after #', async () => {
    const seen = await visit('https://www.casecapture.pro/s/abc#theKey');
    expect(seen.replace).toHaveBeenCalledWith('https://casecapture.pro/s/abc#theKey');
    expect(seen.movingAway).toBe(false);
    expect(startMove).not.toHaveBeenCalled();
  });
});
