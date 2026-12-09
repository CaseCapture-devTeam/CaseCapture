import { describe, expect, it } from 'vitest';
import { MAIN_ADDRESS, publicOriginOf } from './publicAddress';

const MAIN = 'https://casecapture.pro';
const at = (origin: string) => ({ origin, hostname: new URL(origin).hostname });

describe('publicOriginOf', () => {
  it('the default main address is casecapture.pro', () => {
    expect(MAIN_ADDRESS).toBe(MAIN);
  });

  it('a pages.dev address gives the main address', () => {
    expect(publicOriginOf(at('https://casecapture.pages.dev'), MAIN)).toBe(MAIN);
  });

  it('a preview sub-domain of pages.dev gives the main address', () => {
    expect(publicOriginOf(at('https://abc123.casecapture.pages.dev'), MAIN)).toBe(MAIN);
  });

  it('a workers.dev address gives the main address', () => {
    expect(publicOriginOf(at('https://casecapture-preview.fayoum.workers.dev'), MAIN)).toBe(MAIN);
  });

  it('www. of the main address gives the main address', () => {
    expect(publicOriginOf(at('https://www.casecapture.pro'), MAIN)).toBe(MAIN);
  });

  it('the main address itself stays', () => {
    expect(publicOriginOf(at('https://casecapture.pro'), MAIN)).toBe('https://casecapture.pro');
  });

  it('localhost and 127.0.0.1 stay (with their port)', () => {
    expect(publicOriginOf(at('http://localhost:5173'), MAIN)).toBe('http://localhost:5173');
    expect(publicOriginOf(at('http://127.0.0.1:5173'), MAIN)).toBe('http://127.0.0.1:5173');
  });

  it('any other host stays', () => {
    expect(publicOriginOf(at('https://app.example.org'), MAIN)).toBe('https://app.example.org');
    expect(publicOriginOf(at('https://www.example.org'), MAIN)).toBe('https://www.example.org');
  });

  it('an empty main address leaves the origin alone', () => {
    expect(publicOriginOf(at('https://casecapture.pages.dev'), '')).toBe('https://casecapture.pages.dev');
  });
});
