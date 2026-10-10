/**
 * One address only. The site also answers at `www.` (same pages), but to a browser that is ANOTHER site: its own login, its own cases on the
 * device, and Google only accepts the Drive sign-in for the address without `www.` (it answers "Error 400: redirect_uri_mismatch" otherwise).
 * So a visit to `www.` goes to the same page on the main address before anything else of the app runs. This file must stay the FIRST import
 * of `main.tsx`: imports run in order, and nothing may open the `www.` storage first.
 */

/** Where this address should be opened instead, or null when it is already the main one. The path, the query and the part after `#` (a share link's key) are kept. */
export function mainAddressOf(loc: Pick<Location, 'protocol' | 'hostname' | 'port' | 'pathname' | 'search' | 'hash'>): string | null {
  if (!loc.hostname.toLowerCase().startsWith('www.')) return null;
  const host = loc.hostname.slice(4);
  if (!host.includes('.')) return null; // "www.localhost" and the like: leave it alone
  return `${loc.protocol}//${host}${loc.port ? `:${loc.port}` : ''}${loc.pathname}${loc.search}${loc.hash}`;
}

if (typeof location !== 'undefined') {
  const to = mainAddressOf(location);
  if (to) location.replace(to);
}
