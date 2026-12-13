import { Navigate, useLocation } from 'react-router-dom';
import { TEMPLATES_ROUTE } from './links';

/**
 * `/settings/templates` was where "My templates" used to live (it is a tab of the Cases page now). Old links, bookmarks and
 * the installed app's last page land here and move on to the new address, keeping `?specialty=…&tab=…` so an open editor reopens.
 */
export function LegacyTemplatesRedirect() {
  const { search } = useLocation();
  return <Navigate to={`${TEMPLATES_ROUTE}${search}`} replace />;
}
