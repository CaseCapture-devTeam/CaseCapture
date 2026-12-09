// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const headers = readFileSync(join(root, 'public', '_headers'), 'utf8');
const policyLine = headers.split('\n').find((l) => l.trim().startsWith('Content-Security-Policy'))!;
const policy = policyLine.slice(policyLine.indexOf(':') + 1).trim();
const directive = (name: string) => policy.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `))?.split(/\s+/).slice(1) ?? [];

describe('public/_headers (Content-Security-Policy)', () => {
  it('is REPORT-ONLY for now: it must not block anything yet', () => {
    expect(policyLine.trim().startsWith('Content-Security-Policy-Report-Only:')).toBe(true);
    // (The one plain line there is allows the link for another app to be framed: it blocks nothing; see the test below.)
    const plain = headers.split('\n').filter((l) => /^\s*Content-Security-Policy:/.test(l));
    expect(plain.map((l) => l.trim())).toEqual(['Content-Security-Policy: frame-ancestors *']);
  });

  it('lets ONLY the link for another app (/e/*) be framed by other sites; every other page keeps frame-ancestors none', () => {
    const lines = headers.split('\n');
    const starts = lines.map((l, i) => (/^\S/.test(l) && !l.startsWith('#') ? i : -1)).filter((i) => i >= 0);
    const block = (path: string) => {
      const at = lines.findIndex((l) => l.trim() === path);
      const end = starts.find((i) => i > at) ?? lines.length;
      return lines.slice(at + 1, end).map((l) => l.trim()).filter(Boolean);
    };
    const framed = block('/e/*');
    expect(framed).toContain('Content-Security-Policy: frame-ancestors *');
    expect(framed).toContain('! Content-Security-Policy-Report-Only');
    const reportOnly = framed.find((l) => l.startsWith('Content-Security-Policy-Report-Only:'))!;
    // the same policy as everywhere else apart from the framing part
    expect(reportOnly.replace('frame-ancestors *', "frame-ancestors 'none'")).toBe(policyLine.trim());
    // no other path is framed
    expect(lines.filter((l) => l.includes('frame-ancestors *'))).toHaveLength(2);
    expect(block('/*').join(' ')).toContain("frame-ancestors 'none'");
  });

  it('applies to every page', () => {
    expect(headers.split('\n').some((l) => l.trim() === '/*')).toBe(true);
  });

  it('lets the backup talk to Google (and only the two Google hosts it needs)', () => {
    const connect = directive('connect-src');
    expect(connect).toEqual(expect.arrayContaining(["'self'", 'https://www.googleapis.com', 'https://oauth2.googleapis.com']));
    // The sign-in page is a normal navigation, not a fetch: accounts.google.com is deliberately absent.
    expect(connect).not.toContain('https://accounts.google.com');
  });

  it('names no third-party host for the readers: the text engine and the PDF worker are served by the app itself', () => {
    expect(policy).not.toContain('jsdelivr');
    expect(directive('script-src').filter((s) => s.startsWith('http'))).toEqual([]);
    expect(directive('connect-src').filter((s) => s.startsWith('http')).sort()).toEqual(['https://oauth2.googleapis.com', 'https://www.googleapis.com']);
  });

  it('pins the two inline scripts of index.html (the theme script and the loading screen of the link pages) by their hashes, so changing one without this file is caught here', () => {
    const html = readFileSync(join(root, 'index.html'), 'utf8');
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    expect(inline).toHaveLength(2);
    for (const script of inline) {
      const hash = `'sha256-${createHash('sha256').update(script).digest('base64')}'`;
      expect(directive('script-src')).toContain(hash);
    }
  });

  it('allows what the app loads: blob/data pictures, our own workers (text reader, PDF reader), wasm, bundled fonts', () => {
    expect(directive('default-src')).toEqual(["'self'"]);
    expect(directive('img-src')).toEqual(expect.arrayContaining(["'self'", 'blob:', 'data:']));
    expect(directive('worker-src')).toEqual(expect.arrayContaining(["'self'", 'blob:']));
    expect(directive('script-src')).toEqual(expect.arrayContaining(["'self'", "'wasm-unsafe-eval'"]));
    expect(directive('font-src')).toEqual(expect.arrayContaining(["'self'", 'data:']));
    expect(directive('frame-ancestors')).toEqual(["'none'"]);
    expect(directive('style-src')).toEqual(expect.arrayContaining(["'self'", "'unsafe-inline'"]));
    // No wildcard and no script 'unsafe-inline' / 'unsafe-eval'.
    expect(policy).not.toMatch(/\*(?!\/)/);
    expect(directive('script-src')).not.toContain("'unsafe-inline'");
    expect(directive('script-src')).not.toContain("'unsafe-eval'");
  });
});
