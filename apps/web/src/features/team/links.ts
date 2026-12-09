/** Where the team screens live. `/cases/shared` is registered before `/cases/:id/:step?` so `shared` is never taken for a case id. */
export const SHARED_ROUTE = '/cases/shared';
export const sharedCaseRoute = (id: string): string => `${SHARED_ROUTE}/${id}`;
