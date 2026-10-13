import { describe, expect, it } from 'vitest';
import { deckLabels } from './labels';
import { madeWith, madeWithEnabled, madeWithHost, madeWithUrl } from './madeWith';

const licence = (id: string | null) => (id === null ? ({} as never) : ({ plan: { id, name: id, billing: null } } as never));

describe('the sign-up address', () => {
  it('is the app\'s own origin + /register + where the visitor came from', () => {
    expect(madeWithUrl('https://casecapture.pages.dev', 'file')).toBe('https://casecapture.pages.dev/register?src=file');
    expect(madeWithUrl('https://casecapture.pages.dev', 'share')).toBe('https://casecapture.pages.dev/register?src=share');
  });

  it('ignores a slash at the end of the origin', () => {
    expect(madeWithUrl('http://localhost:5173/', 'file')).toBe('http://localhost:5173/register?src=file');
    expect(madeWithUrl('http://localhost:5173///', 'share')).toBe('http://localhost:5173/register?src=share');
  });

  it('is printed without the scheme', () => {
    expect(madeWithHost('https://casecapture.pages.dev/register?src=file')).toBe('casecapture.pages.dev/register?src=file');
    expect(madeWithHost('http://localhost:5173/register?src=file')).toBe('localhost:5173/register?src=file');
  });
});

describe('the line in each language', () => {
  it('English', () => {
    expect(madeWith('en', 'https://casecapture.pages.dev')).toEqual({
      line: 'Made with CaseCapture',
      cta: 'Create your free account',
      url: 'https://casecapture.pages.dev/register?src=file',
      scan: 'Scan to try it',
    });
  });

  it('Arabic', () => {
    expect(madeWith('ar', 'https://casecapture.pages.dev')).toEqual({
      line: 'صُنع بواسطة CaseCapture',
      cta: 'أنشئ حسابك المجاني',
      url: 'https://casecapture.pages.dev/register?src=file',
      scan: 'امسح وجرّب مجانًا',
    });
  });

  it('reads its words from the export labels, and the address from the page when no origin is given', () => {
    for (const lang of ['en', 'ar'] as const) {
      const L = deckLabels(lang);
      const m = madeWith(lang);
      expect(m.line).toBe(L.madeWith);
      expect(m.cta).toBe(L.madeWithCta);
      expect(m.url).toBe(`${window.location.origin}/register?src=file`);
    }
  });
});

describe('who gets the line', () => {
  it('the free trial always has it, whatever the switch says', () => {
    expect(madeWithEnabled(licence('trial'), true)).toBe(true);
    expect(madeWithEnabled(licence('trial'), false)).toBe(true);
  });

  it('without a signed-in licence it is on as well', () => {
    expect(madeWithEnabled(null, false)).toBe(true);
    expect(madeWithEnabled(undefined, false)).toBe(true);
    expect(madeWithEnabled(null, true)).toBe(true);
  });

  it('a paid plan follows its own switch', () => {
    expect(madeWithEnabled(licence('pro-monthly'), true)).toBe(true);
    expect(madeWithEnabled(licence('pro-monthly'), false)).toBe(false);
  });

  it('an old licence card without plan details follows the switch too', () => {
    expect(madeWithEnabled(licence(null), false)).toBe(false);
    expect(madeWithEnabled(licence(null), true)).toBe(true);
  });
});
