export const URL_MAX = 500;

/** Only https links: no javascript:, data:, http: or relative addresses, no user:password@ in them. */
export function isSafeHttpsUrl(value: string): boolean {
  if (value.length > URL_MAX || value !== value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.length > 0 && !url.username && !url.password;
  } catch {
    return false;
  }
}
