/** Redact id-like segments so paths logged on the server never carry patient/case identifiers. */
export function routePattern(pathname: string): string {
  const parts = pathname.split(/[?#]/)[0]!.split('/').slice(0, 6);
  return (
    parts
      .map((seg) => (seg.length >= 8 && /\d/.test(seg) ? ':id' : /^\d+$/.test(seg) ? ':n' : seg.length > 24 ? ':id' : seg.replace(/[^A-Za-z0-9_.-]/g, '')))
      .join('/')
      .slice(0, 80) || '/'
  );
}
