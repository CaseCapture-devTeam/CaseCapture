import type { PageContent, PageToothState } from './content';

export interface TeethSummary {
  teeth: { done: number; now: number; planned: number; total: number };
  steps: { done: number; left: number; total: number };
}

export function teethSummary(content: PageContent): TeethSummary {
  const items = [...(content.teeth?.items ?? []), ...(content.teeth?.groups ?? [])];
  const count = (state: PageToothState) => items.filter((t) => t.state === state).length;
  const { done, total } = content.progress;
  return { teeth: { done: count('done'), now: count('now'), planned: count('planned'), total: items.length }, steps: { done, left: Math.max(0, total - done), total } };
}
