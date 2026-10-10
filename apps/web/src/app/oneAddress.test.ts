import { describe, expect, it } from 'vitest';
import { mainAddressOf } from './oneAddress';

const at = (url: string) => {
  const u = new URL(url);
  return { protocol: u.protocol, hostname: u.hostname, port: u.port, pathname: u.pathname, search: u.search, hash: u.hash };
};

describe('one address: www. goes to the main address', () => {
  it('sends www. to the same page without it, keeping the path, the query and the key after #', () => {
    expect(mainAddressOf(at('https://www.casecapture.pro/'))).toBe('https://casecapture.pro/');
    expect(mainAddressOf(at('https://www.casecapture.pro/settings?tab=data'))).toBe('https://casecapture.pro/settings?tab=data');
    expect(mainAddressOf(at('https://WWW.casecapture.pro/s/abc123#theKey'))).toBe('https://casecapture.pro/s/abc123#theKey');
    expect(mainAddressOf(at('https://www.casecapture.pro/oauth/drive?code=x&state=y'))).toBe('https://casecapture.pro/oauth/drive?code=x&state=y');
  });

  it('leaves the main address, the test address and a local one alone', () => {
    expect(mainAddressOf(at('https://casecapture.pro/cases'))).toBeNull();
    expect(mainAddressOf(at('https://casecapture.pages.dev/'))).toBeNull();
    expect(mainAddressOf(at('http://localhost:5173/login'))).toBeNull();
    expect(mainAddressOf(at('http://www.localhost:5173/login'))).toBeNull();
    expect(mainAddressOf(at('https://wwwsomething.example/'))).toBeNull();
  });
});
