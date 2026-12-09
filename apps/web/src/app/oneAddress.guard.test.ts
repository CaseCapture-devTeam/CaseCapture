// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ONE ADDRESS GUARD. No link, e-mail, notification, share, invitation, QR code, exported file or console text may ever contain a test address of the
 * hosting provider (the free working address and the per-publish ones). The only code that may NAME such a host is the code that recognises one
 * (`testHosts.ts`, `oneAddress.ts`, `publicAddress.ts`). Tests, test helpers, fixtures and comments that describe the move are left out.
 */
const repo = join(__dirname, '..', '..', '..', '..');
const ROOTS = ['apps/web/src', 'apps/web/public', 'apps/api/src', 'packages/shared/src'];
const ALLOWED = new Set(['apps/web/src/app/testHosts.ts', 'apps/web/src/app/oneAddress.ts', 'apps/web/src/app/publicAddress.ts']);
const EXTENSIONS = /\.(ts|tsx|js|mjs|cjs|json|html|css|webmanifest|txt|md)$/;
const SKIP_DIR = new Set(['node_modules', 'dist', '.data', 'drizzle']);
const BANNED = /pages\.dev|workers\.dev/i;

const isTestFile = (path: string): boolean => /\.(test|spec)\.(ts|tsx|js)$/.test(path) || /\.testkit(\.|$)/.test(path) || /(^|\/)(test|__tests__|fixtures?)\//.test(path);

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIR.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (EXTENSIONS.test(name)) yield full;
  }
}

/** The text with its comments taken out (block comments, and `//` comments that are not part of an address like `https://`). */
export function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\\w/])\/\/.*$/gm, '$1');
}

describe('one address guard', () => {
  it('strips comments but keeps strings that hold an address', () => {
    expect(withoutComments("// the old casecapture.pages.dev\nconst a = 1; // pages.dev\n/* workers.dev */ const b = 2;")).not.toMatch(BANNED);
    expect(withoutComments("const u = 'https://casecapture.pages.dev/x';")).toMatch(BANNED);
  });

  it('no source file that makes links or words for people names a test address', () => {
    const offenders: string[] = [];
    let looked = 0;
    for (const root of ROOTS) {
      for (const file of walk(join(repo, root))) {
        const rel = relative(repo, file).split(sep).join('/');
        if (ALLOWED.has(rel) || isTestFile(rel)) continue;
        looked += 1;
        const code = withoutComments(readFileSync(file, 'utf8'));
        const hit = BANNED.exec(code);
        if (hit) offenders.push(`${rel}: ...${code.slice(Math.max(0, hit.index - 30), hit.index + 30).replace(/\s+/g, ' ')}...`);
      }
    }
    expect(offenders).toEqual([]);
    // (the walk really found the code: a wrong path would make this test pass for nothing)
    expect(looked).toBeGreaterThan(300);
  });

  it('the files allowed to name a host are only the ones that recognise it', () => {
    for (const rel of ALLOWED) {
      const code = withoutComments(readFileSync(join(repo, rel), 'utf8'));
      // Only inside a quoted suffix or a host check, never a full address of a page (no scheme, no path).
      expect(code, rel).not.toMatch(/https?:\/\/[^'"`\s]*(pages|workers)\.dev/i);
    }
  });

  it('the production server settings name the main address only', () => {
    const wrangler = readFileSync(join(repo, 'apps/api/wrangler.jsonc'), 'utf8')
      .split('\n')
      .filter((line) => !/^\s*\/\//.test(line))
      .join('\n');
    const config = JSON.parse(wrangler) as { vars: Record<string, unknown> };
    expect(JSON.stringify(config.vars)).not.toMatch(BANNED);
  });
});
