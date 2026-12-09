import type { PageContent } from './content';

/** Whether stage number `index` of the page starts OPEN: the finished ones are folded, the others open, and when every stage is finished the last one stays open. */
export function stageIsOpen(content: Pick<PageContent, 'stages'>, index: number): boolean {
  const s = content.stages[index];
  if (!s) return false;
  const allDone = content.stages.length > 0 && content.stages.every((x) => x.state === 'done');
  return s.state !== 'done' || (allDone && index === content.stages.length - 1);
}
