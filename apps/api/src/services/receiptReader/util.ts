import type { ReaderFailure, ReaderResult } from './types.js';

/** Bytes -> base64 (works on Workers and Node; no Buffer needed). Chunked so a 3 MB picture does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(binary);
}

/** The first complete `{...}` object in a text (a model may wrap its JSON in prose or a code fence). Strings and escapes are respected. */
export function extractFirstJsonObject(text: string): unknown {
  const start = text.indexOf('{');
  if (start < 0) return undefined;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1)) as unknown;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** The kind of picture the first bytes say it is (what the file claims to be is not trusted), or undefined. `%PDF` is reported as 'pdf'. */
export function sniffImage(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | 'pdf' | undefined {
  const at = (i: number) => bytes[i] ?? -1;
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 'image/png';
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'image/webp';
  if (at(0) === 0x25 && at(1) === 0x50 && at(2) === 0x44 && at(3) === 0x46) return 'pdf';
  return undefined;
}

/** A short, safe description of an error for logs and result details: at most 120 characters, long token-like strings and bearer values removed. */
export function safeDetail(e: unknown): string {
  const text = e instanceof Error ? `${e.name}: ${e.message}` : typeof e === 'string' ? e : 'unknown error';
  return text
    .replace(/Bearer\s+\S+/gi, 'Bearer [removed]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[removed]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[removed]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export function failure(provider: Extract<ReaderResult, { ok: false }>['provider'], started: number, reason: ReaderFailure, extra: { model?: string; detail?: string } = {}): Extract<ReaderResult, { ok: false }> {
  const out: Extract<ReaderResult, { ok: false }> = { ok: false, provider, ms: Math.max(0, Date.now() - started), reason };
  if (extra.model) out.model = extra.model;
  if (extra.detail) out.detail = extra.detail.slice(0, 120);
  return out;
}
