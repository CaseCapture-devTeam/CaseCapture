import { webcrypto } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_LINK_HASH_RE, TEAM_LINK_ID_RE, TEAM_LINK_PIN_RE, TEAM_LINK_TOKEN_RE } from '@casecapture/shared';
import { linkAddress, newEditToken, newLinkId, newPin, parseLinkFragment, parseSecretsBytes, pinProof, secretsBytes, tokenHash } from './crypto';

const KEY = 'A'.repeat(43);

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
});

describe('the secrets of a link', () => {
  it('ids, tokens and PINs have the shapes the server checks, and are random', () => {
    const ids = new Set(Array.from({ length: 20 }, () => newLinkId()));
    const tokens = new Set(Array.from({ length: 20 }, () => newEditToken()));
    expect(ids.size).toBe(20);
    expect(tokens.size).toBe(20);
    for (const id of ids) expect(id).toMatch(TEAM_LINK_ID_RE);
    for (const t of tokens) expect(t).toMatch(TEAM_LINK_TOKEN_RE);
    for (let i = 0; i < 50; i++) expect(newPin()).toMatch(TEAM_LINK_PIN_RE);
  });

  it('the token hash is SHA-256 in base64url and does not give the token away', async () => {
    const token = newEditToken();
    const h = await tokenHash(token);
    expect(h).toMatch(TEAM_LINK_HASH_RE);
    expect(h).not.toBe(token);
    expect(await tokenHash(token)).toBe(h);
    expect(await tokenHash(newEditToken())).not.toBe(h);
  });

  it('the PIN proof depends on the token, the PIN and the link, and is made the same way every time', async () => {
    const token = newEditToken();
    const proof = await pinProof(token, '4821', 'LINKIDLINKIDLINK');
    expect(proof).toMatch(TEAM_LINK_HASH_RE);
    expect(await pinProof(token, '4821', 'LINKIDLINKIDLINK')).toBe(proof);
    expect(await pinProof(token, '4822', 'LINKIDLINKIDLINK')).not.toBe(proof);
    expect(await pinProof(newEditToken(), '4821', 'LINKIDLINKIDLINK')).not.toBe(proof);
    expect(await pinProof(token, '4821', 'OTHERIDOTHERIDOT')).not.toBe(proof);
    // the proof is not the PIN and does not hold it
    expect(proof).not.toContain('4821');
    await expect(pinProof(token, '12', 'LINKIDLINKIDLINK')).rejects.toThrow();
    await expect(pinProof(token, 'abcd', 'LINKIDLINKIDLINK')).rejects.toThrow();
  });

  it('the address keeps the key and the token only after the #', () => {
    const token = newEditToken();
    const url = linkAddress('https://casecapture.pro/', 'LINKIDLINKIDLINK', KEY, token);
    expect(url).toBe(`https://casecapture.pro/e/LINKIDLINKIDLINK#${KEY}.${token}`);
    const u = new URL(url);
    expect(u.pathname + u.search).not.toContain(token);
    expect(u.pathname + u.search).not.toContain(KEY);
    expect(parseLinkFragment(u.hash)).toEqual({ caseKey: KEY, token });
  });

  it('only an exact fragment is read', () => {
    const token = newEditToken();
    expect(parseLinkFragment('')).toBeNull();
    expect(parseLinkFragment(`#${KEY}`)).toBeNull();
    expect(parseLinkFragment(`#${KEY}.${token}.extra`)).toBeNull();
    expect(parseLinkFragment(`#short.${token}`)).toBeNull();
    expect(parseLinkFragment(`#${KEY}.short`)).toBeNull();
    expect(parseLinkFragment(`${KEY}.${token}`)).toBeNull();
  });

  it('the secrets of a link round-trip through the 68 bytes the account box holds, and nothing else is read', () => {
    const token = newEditToken();
    const bytes = secretsBytes(KEY, token, '0042');
    expect(bytes.length).toBe(68);
    expect(parseSecretsBytes(bytes)).toEqual({ caseKey: KEY, token, pin: '0042' });
    expect(parseSecretsBytes(bytes.slice(0, 67))).toBeNull();
    const bad = bytes.slice();
    bad.set(new TextEncoder().encode('12ab'), 64);
    expect(parseSecretsBytes(bad)).toBeNull();
  });
});
