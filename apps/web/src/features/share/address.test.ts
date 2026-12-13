import { describe, expect, it } from 'vitest';
import { keyFromShareHash, readShareAddress } from './address';

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const ID = 'AbCdEfGhIjKlMnOp';

describe('the key of a shared case, read from an address another program may have changed', () => {
  const same: Array<[string, string]> = [
    ['as made', `#${KEY}`],
    ['a trailing slash', `#${KEY}/`],
    ['a trailing space', `#${KEY} `],
    ['a & glued on', `#${KEY}&utm_source=chat`],
    ['a ? glued on', `#${KEY}?x=1`],
    ['more text glued on', `#${KEY}.html`],
    ['the # written %23', `%23${KEY}`],
    ['the # written %23 after a #', `#%23${KEY}`],
    ['a new line after it', `#${KEY}\n`],
  ];
  for (const [what, hash] of same) it(what, () => expect(keyFromShareHash(hash)).toBe(KEY));

  it('nothing like a key: the text is handed back as it was, so the page still says the link is incomplete', () => {
    expect(keyFromShareHash('')).toBe('');
    expect(keyFromShareHash('#')).toBe('');
    expect(keyFromShareHash('#short')).toBe('short');
    expect(keyFromShareHash('#a b')).toBe('a b');
  });

  it('the id and key together: the # folded into the path piece', () => {
    expect(readShareAddress(ID, `#${KEY}`)).toEqual({ id: ID, key: KEY });
    expect(readShareAddress(`${ID}%23${KEY}`, '')).toEqual({ id: ID, key: KEY });
    expect(readShareAddress(`${ID}#${KEY}`, '')).toEqual({ id: ID, key: KEY });
    expect(readShareAddress(`${ID}%23${KEY}`, `#${KEY}`)).toEqual({ id: ID, key: KEY });
    expect(readShareAddress(ID, '')).toEqual({ id: ID, key: '' });
    // (the readable Pro address has no id piece)
    expect(readShareAddress('', `#${KEY}&x=1`)).toEqual({ id: '', key: KEY });
  });
});
