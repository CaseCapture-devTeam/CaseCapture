import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assertSafeKey, type FileStorage } from './files.js';

/** Stores files as plain files under one folder (development and single-server deployments). */
export class LocalFileStorage implements FileStorage {
  constructor(private readonly dir: string) {}

  private pathFor(key: string): string {
    assertSafeKey(key);
    return path.join(this.dir, key);
  }

  // `opts.ttlSeconds` is ignored here: a local folder does not expire files by itself. The share service deletes dead links' files explicitly.
  async put(key: string, bytes: Uint8Array, _mime?: string, _opts?: { ttlSeconds?: number }): Promise<void> {
    const target = this.pathFor(key);
    await mkdir(this.dir, { recursive: true });
    // 'wx': never overwrite an existing file.
    await writeFile(target, bytes, { flag: 'wx' });
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(this.pathFor(key)));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }
}

