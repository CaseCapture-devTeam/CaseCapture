export const TEMPLATES_ROUTE = '/settings/templates';

/**
 * `/settings/templates?specialty=ortho&tab=plan` opens that specialty's template editor ("Customise this specialty" links).
 * Kept apart from the page so the links do not pull the editor into the main bundle.
 */
export const templatesRoute = (specialtyId?: string, tab?: string): string => {
  const q = new URLSearchParams();
  if (specialtyId) q.set('specialty', specialtyId);
  if (specialtyId && tab) q.set('tab', tab);
  const s = q.toString();
  return s ? `${TEMPLATES_ROUTE}?${s}` : TEMPLATES_ROUTE;
};
