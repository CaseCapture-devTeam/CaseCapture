import { webcrypto } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_LINK_ID_RE } from '@casecapture/shared';
import { linkAddress, newLinkId, parseLinkFragment, parseSecretsBytes, secretsBytes, teamCaseFromSearch } from './crypto';

const KEY = 'A'.repeat(43);
const OLD_TOKEN = 'B'.repeat(43);

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
});

describe('the secrets of a link (version 2: no PIN, no token)', () => {
  it('ids have the shape the server checks, and are random', () => {
    const ids = new Set(Array.from({ length: 20 }, () => newLinkId()));
    expect(ids.size).toBe(20);
    for (const id of ids) expect(id).toMatch(TEAM_LINK_ID_RE);
  });

  it('the address keeps the key only after the # and carries nothing else', () => {
    const url = linkAddress('https://casecapture.pro/', 'LINKIDLINKIDLINK', KEY);
    expect(url).toBe(`https://casecapture.pro/e/LINKIDLINKIDLINK#${KEY}`);
    const u = new URL(url);
    expect(u.pathname + u.search).not.toContain(KEY);
    expect(parseLinkFragment(u.hash)).toEqual({ caseKey: KEY });
  });

  it('the address can name the shared case in its query (a server id, not a secret) and nothing secret goes there', () => {
    const url = linkAddress('https://casecapture.pro', 'LINKIDLINKIDLINK', KEY, 'CASEIDCASEIDCASE');
    expect(url).toBe(`https://casecapture.pro/e/LINKIDLINKIDLINK?c=CASEIDCASEIDCASE#${KEY}`);
    const u = new URL(url);
    expect(teamCaseFromSearch(u.search)).toBe('CASEIDCASEIDCASE');
    expect(u.search).not.toContain(KEY);
    expect(teamCaseFromSearch('?c=short')).toBeNull();
    expect(teamCaseFromSearch('')).toBeNull();
    expect(linkAddress('https://x.test', 'LINKIDLINKIDLINK', KEY, 'no')).toBe(`https://x.test/e/LINKIDLINKIDLINK#${KEY}`);
  });

  it('only an exact fragment is read; a link of version 1 (key.token) still opens and its token is ignored', () => {
    expect(parseLinkFragment('')).toBeNull();
    expect(parseLinkFragment(`#${KEY}.${OLD_TOKEN}.extra`)).toBeNull();
    expect(parseLinkFragment(`#short`)).toBeNull();
    expect(parseLinkFragment(`#short.${OLD_TOKEN}`)).toBeNull();
    expect(parseLinkFragment(`#${KEY}.short`)).toBeNull();
    expect(parseLinkFragment(KEY)).toBeNull();
    expect(parseLinkFragment(`#${KEY}.${OLD_TOKEN}`)).toEqual({ caseKey: KEY });
  });

  it('the case key round-trips through the bytes the account box holds; a box of version 1 (68 bytes) still gives its key, anything else gives nothing', () => {
    const bytes = secretsBytes(KEY);
    expect(bytes.length).toBe(32);
    expect(parseSecretsBytes(bytes)).toEqual({ caseKey: KEY });
    const v1 = new Uint8Array(68);
    v1.set(bytes, 0);
    v1.set(new TextEncoder().encode('4821'), 64);
    expect(parseSecretsBytes(v1)).toEqual({ caseKey: KEY });
    expect(parseSecretsBytes(bytes.slice(0, 31))).toBeNull();
    expect(parseSecretsBytes(new Uint8Array(40))).toBeNull();
  });
});
