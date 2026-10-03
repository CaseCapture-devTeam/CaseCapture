/**
 * The case editor route: /cases/:id/:step. `/cases/templates` is the "My templates" tab of the Cases page, not a case, so it
 * keeps the phone bottom bar, the announcements and the support bubble.
 */
export const isCaseEditorPath = (pathname: string): boolean => /^\/cases\/(?!templates(?:[/?#]|$))[^/]+/.test(pathname);
