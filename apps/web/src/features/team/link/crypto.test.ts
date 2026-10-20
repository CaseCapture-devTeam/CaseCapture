import { webcrypto } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_LINK_ID_RE } from '@casecapture/shared';
import { linkAddress, newLinkId, parseLinkFragment, parseSecretsBytes, readLinkAddress, secretsBytes, teamCaseFromSearch } from './crypto';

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

  it('a link of version 1 (key.token) still opens and its token is ignored; text that is not a key is not read', () => {
    expect(parseLinkFragment('')).toBeNull();
    expect(parseLinkFragment('#')).toBeNull();
    expect(parseLinkFragment(`#short`)).toBeNull();
    expect(parseLinkFragment(`#short.${OLD_TOKEN}`)).toBeNull();
    expect(parseLinkFragment(`#${KEY.slice(1)}`)).toBeNull();
    expect(parseLinkFragment(`#${KEY}.${OLD_TOKEN}`)).toEqual({ caseKey: KEY });
    // 43 characters that are not the text of a 32-byte key (the last character cannot be one)
    expect(parseLinkFragment(`#${'A'.repeat(42)}B`)).toBeNull();
  });

  describe("another company's system may store or show the address a little differently: the key is still found", () => {
    const cases: Array<[string, string]> = [
      ['exactly as made', `#${KEY}`],
      ['a trailing slash', `#${KEY}/`],
      ['a trailing space', `#${KEY} `],
      ['spaces around', `# ${KEY} `],
      ['a & glued on', `#${KEY}&utm_source=crm`],
      ['a ? glued on', `#${KEY}?x=1`],
      ['a dot and more', `#${KEY}.extra.more`],
      ['the # written as %23', `%23${KEY}`],
      ['the # written as %23 after a real #', `#%23${KEY}`],
      ['a double #', `##${KEY}`],
      ['a new line after it', `#${KEY}\n`],
      ['the key written percent-encoded', `#${encodeURIComponent(KEY)}`],
    ];
    for (const [what, hash] of cases) it(what, () => expect(parseLinkFragment(hash)).toEqual({ caseKey: KEY }));

    it('nothing key-shaped after the #: no key', () => {
      for (const hash of ['#/', '#&x=1', '#?c=1', '#  ', '#%23', '#key=']) expect(parseLinkFragment(hash)).toBeNull();
    });
  });

  describe('readLinkAddress: the id, the key and the case from whatever arrived', () => {
    const ID = 'LINKIDLINKIDLINK';
    const CASE = 'CASEIDCASEIDCASE';
    it('the address as made', () => {
      expect(readLinkAddress(ID, `?c=${CASE}`, `#${KEY}`)).toEqual({ linkId: ID, caseKey: KEY, teamCaseId: CASE });
    });
    it("no fragment at all: the id and the case are still read, the key is null (the owner's device then finds it)", () => {
      expect(readLinkAddress(ID, `?c=${CASE}`, '')).toEqual({ linkId: ID, caseKey: null, teamCaseId: CASE });
      expect(readLinkAddress(ID, '', '')).toEqual({ linkId: ID, caseKey: null, teamCaseId: null });
    });
    it('the # folded into the path (as a slash-less %23 or an already decoded #), or into the query', () => {
      expect(readLinkAddress(`${ID}%23${KEY}`, '', '')).toEqual({ linkId: ID, caseKey: KEY, teamCaseId: null });
      expect(readLinkAddress(`${ID}#${KEY}`, '', '')).toEqual({ linkId: ID, caseKey: KEY, teamCaseId: null });
      expect(readLinkAddress(ID, `?c=${CASE}%23${KEY}`, '')).toEqual({ linkId: ID, caseKey: KEY, teamCaseId: CASE });
      expect(readLinkAddress(ID, `?c=${CASE}&lang=ar%23${KEY}`, '')).toEqual({ linkId: ID, caseKey: KEY, teamCaseId: CASE });
    });
    it('the fragment wins over a key found elsewhere, and a case id with something glued on is cut', () => {
      const other = 'B'.repeat(42) + 'A';
      expect(readLinkAddress(ID, '', `#${KEY}`).caseKey).toBe(KEY);
      expect(readLinkAddress(`${ID}%23${other}`, '', `#${KEY}`).caseKey).toBe(KEY);
      expect(readLinkAddress(ID, `?c=${CASE}.html`, '').teamCaseId).toBe(CASE);
    });
    it('an id that is not 16 characters is no link', () => {
      expect(readLinkAddress('short', '', `#${KEY}`).linkId).toBeNull();
      expect(readLinkAddress(`${ID}X`, '', `#${KEY}`).linkId).toBeNull();
      expect(readLinkAddress(`${ID}.html`, '', `#${KEY}`).linkId).toBe(ID);
    });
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
