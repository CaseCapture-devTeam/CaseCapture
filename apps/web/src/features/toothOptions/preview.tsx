import { useMemo } from 'react';
import type { ToothMark, ToothOptionSide, ToothOptionTree } from '@casecapture/shared';
import { SCREEN_PALETTE, legendPrims } from '@/features/specialties/widgets/teeth/art';
import { PLAN_SCREEN, planLegendPrims, planPrims } from '@/features/specialties/widgets/teeth/planArt';
import { PrimsSvg, ToothSvg } from '@/features/specialties/widgets/teeth/ToothGrid';
import type { MarkContext } from '@/features/specialties/widgets/teeth/marks';

/**
 * The real marks, drawn by the chart's own drawing code, for the two editors: a small swatch (what a chip looks like), a whole upper and
 * lower tooth (what the tooth will look like), and a swatch of a mark that is not in any tree yet (one choice of the mark picker).
 */

/** The marks of the planned options on one tooth: a stable function, so a tooth only redraws when its own marks change. */
const planOnTooth = (fdi: string, ids: readonly string[], marks?: MarkContext) => planPrims(fdi, ids, PLAN_SCREEN, marks);

const PREVIEW_ID = 'preview';

/** A one-option tree whose only option carries `mark`: what the picker shows for a choice that has not been made yet. */
export function treeOfMark(side: ToothOptionSide, mark: ToothMark): ToothOptionTree {
  const node = { id: PREVIEW_ID, label: { en: PREVIEW_ID, ar: PREVIEW_ID }, mark };
  return { v: 1, findings: side === 'findings' ? [node] : [], plan: side === 'plan' ? [node] : [], firstBySpecialty: {} };
}

/** The picture of option `id` of `tree` on a plain tooth, as the legend and the picker draw it. */
export function MarkSwatch({ side, tree, id, className }: { side: ToothOptionSide; tree: ToothOptionTree; id: string; className?: string }) {
  const prims = useMemo(() => (side === 'findings' ? legendPrims(id, SCREEN_PALETTE, { tree }) : planLegendPrims(id, PLAN_SCREEN, { tree })), [side, tree, id]);
  return <PrimsSvg prims={prims} className={className} />;
}

/** One mark on its own (a choice in the mark picker). */
export function MarkChoiceSwatch({ side, mark, className }: { side: ToothOptionSide; mark: ToothMark; className?: string }) {
  const key = JSON.stringify(mark);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the mark
  const tree = useMemo(() => treeOfMark(side, mark), [side, key]);
  return <MarkSwatch side={side} tree={tree} id={PREVIEW_ID} className={className} />;
}

/** An upper and a lower tooth showing option `id` of `tree`, the way the chart will draw it (a molar of each arch). */
export function ToothPreview({ side, tree, id, className }: { side: ToothOptionSide; tree: ToothOptionTree; id: string; className?: string }) {
  const marks = useMemo<MarkContext>(() => ({ tree }), [tree]);
  return (
    <div className={className} data-tooth-preview={id}>
      {(['16', '46'] as const).map((fdi) => (
        <ToothSvg
          key={fdi}
          fdi={fdi}
          statuses={side === 'findings' ? [id] : []}
          marks={marks}
          overlay={side === 'plan' ? { ids: [id], prims: planOnTooth, marks } : undefined}
          className="h-[88px] w-14 shrink-0"
        />
      ))}
    </div>
  );
}
