import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig, resetConfigCache } from './config.js';

function stripJsoncComments(src: string): string {
  let out = '';
  let inString = false;
  let escape = false;
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const c2 = src[i + 1];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (c === '\\') {
        escape = true;
      } else if (c === '"') {
        inString = false;
      }
      out += c;
      i++;
    } else if (c === '"') {
      inString = true;
      out += c;
      i++;
    } else if (c === '/' && c2 === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '/' && c2 === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function readWrangler(): unknown {
  const file = fileURLToPath(new URL('../wrangler.jsonc', import.meta.url));
  const raw = readFileSync(file, 'utf8');
  return JSON.parse(stripJsoncComments(raw));
}

describe('wrangler.jsonc observability', () => {
  it('staging env has logs, traces, issues, source maps, and query redaction enabled', () => {
    const config = readWrangler() as {
      env: {
        preview: {
          upload_source_maps?: boolean;
          observability?: {
            enabled?: boolean;
            redact_query_string?: boolean;
            logs?: {
              enabled?: boolean;
              invocation_logs?: boolean;
              head_sampling_rate?: number;
            };
            traces?: {
              enabled?: boolean;
              head_sampling_rate?: number;
            };
            issues?: {
              enabled?: boolean;
            };
          };
        };
      };
    };
    const preview = config.env.preview;
    expect(preview.observability?.enabled).toBe(true);
    expect(preview.observability?.logs?.enabled).toBe(true);
    expect(preview.observability?.logs?.invocation_logs).toBe(false);
    expect(preview.observability?.logs?.head_sampling_rate).toBe(1);
    expect(preview.observability?.traces?.enabled).toBe(true);
    expect(preview.observability?.traces?.head_sampling_rate).toBe(1);
    expect(preview.observability?.issues?.enabled).toBe(true);
    expect(preview.observability?.redact_query_string).toBe(true);
    expect(preview.upload_source_maps).toBe(true);
  });
});

describe('ACCESS_TOKEN_SECRET fallback', () => {
  it('rejects the insecure default in non-production unless explicitly allowed', () => {
    try {
      resetConfigCache();
      expect(() => loadConfig({ NODE_ENV: 'development' })).toThrow(/ACCESS_TOKEN_SECRET is required/);
      resetConfigCache();
      expect(loadConfig({ NODE_ENV: 'development', ALLOW_DEV_ACCESS_TOKEN_SECRET: 'true' }).ACCESS_TOKEN_SECRET).toBe(
        'dev-only-access-token-secret-change-me',
      );
    } finally {
      resetConfigCache();
    }
  });

  it('always requires a real secret in production', () => {
    try {
      resetConfigCache();
      expect(() => loadConfig({ NODE_ENV: 'production', ALLOW_DEV_ACCESS_TOKEN_SECRET: 'true' })).toThrow(
        /ACCESS_TOKEN_SECRET is required in production/,
      );
    } finally {
      resetConfigCache();
    }
  });
});
