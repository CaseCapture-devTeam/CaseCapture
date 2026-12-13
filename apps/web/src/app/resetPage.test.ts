import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * The by-hand reset page (/reset, public/reset.html + reset.js). `/reset?next=<path>` opens that page of the app afterwards: only a path of THIS site is
 * accepted, anything else opens the start page. The real text of reset.js runs here (in test mode it only hands over its address check).
 */
const root = join(__dirname, '..', '..');
const source = readFileSync(join(root, 'public', 'reset.js'), 'utf8');
type SafeNext = (raw: unknown, origin: string) => string;

function safeNext(): SafeNext {
  const w = window as unknown as { __ccResetTest?: boolean; __ccResetNext?: SafeNext };
  w.__ccResetTest = true;
  new Function(source)();
  return w.__ccResetNext!;
}
afterEach(() => {
  Reflect.deleteProperty(window, '__ccResetTest');
  Reflect.deleteProperty(window, '__ccResetNext');
});

const O = 'https://casecapture.pro';

describe('reset.js: where it goes afterwards', () => {
  it.each([
    ['/cases/abc123def456/photos', '/cases/abc123def456/photos'],
    ['/settings?tab=data#sync', '/settings?tab=data#sync'],
    ['/', '/'],
  ])('a path of this site (%s) is kept', (raw, want) => {
    expect(safeNext()(raw, O)).toBe(want);
  });

  it.each([null, undefined, '', 'cases', 'https://evil.example/x', '//evil.example/x', '/\\evil.example/x', 'javascript:alert(1)', '/\nhttps://evil.example', '/reset', '/reset.html?next=/reset'])(
    'anything else (%j) opens the start page',
    (raw) => {
      expect(safeNext()(raw, O)).toBe('/');
    },
  );

  it('an encoded character stays encoded inside the path (it cannot leave the site)', () => {
    expect(safeNext()('/%2F%2Fevil.example', O)).toBe('/%2F%2Fevil.example');
  });

  it('the page loads the script as a file (no inline script)', () => {
    const html = readFileSync(join(root, 'public', 'reset.html'), 'utf8');
    expect(html).toContain('<script src="/reset.js"></script>');
    expect([...html.matchAll(/<script>/g)]).toHaveLength(0);
  });
});
