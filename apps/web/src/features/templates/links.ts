/** My templates is the second tab of the Cases page. */
export const TEMPLATES_ROUTE = '/cases/templates';

/** The old address (it was a Settings section). It redirects to TEMPLATES_ROUTE and keeps the query string, so saved links still work. */
export const LEGACY_TEMPLATES_ROUTE = '/settings/templates';

/**
 * `/cases/templates?specialty=ortho&tab=plan` opens that specialty's template editor ("Customise this specialty" links).
 * Kept apart from the page so the links do not pull the editor into the main bundle.
 */
export const templatesRoute = (specialtyId?: string, tab?: string): string => {
  const q = new URLSearchParams();
  if (specialtyId) q.set('specialty', specialtyId);
  if (specialtyId && tab) q.set('tab', tab);
  const s = q.toString();
  return s ? `${TEMPLATES_ROUTE}?${s}` : TEMPLATES_ROUTE;
};

/** The id of a dentist's OWN template (made from scratch): `t_` and 12 random lower-case letters or digits. It never equals the id of a standard specialty. */
export const OWN_ID_RE = /^t_[a-z0-9]{12}$/;
export const isOwnTemplateId = (id: string): boolean => OWN_ID_RE.test(id);
