/**
 * The case editor route: /cases/:id/:step. `/cases/templates` is the "My templates" tab of the Cases page and `/cases/shared` its "Shared with me" tab: neither is a
 * case, so both keep the phone bottom bar, the announcements and the support bubble. A shared case itself (`/cases/shared/:id`) is inside a case, like the editor.
 */
export const isCaseEditorPath = (pathname: string): boolean => /^\/cases\/(?!templates(?:[/?#]|$))(?!shared\/?(?:[?#]|$))[^/]+/.test(pathname);
