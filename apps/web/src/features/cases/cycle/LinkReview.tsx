import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link2 } from 'lucide-react';
import { arCount, pt } from '@/lib/protoText';
import { Button, cx, inputCls } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { STEP_FOR_WHOLE, markKey, type JourneyView } from '../journey';
import { guessProblem } from './stepLinks';
import type { StepForCtx } from './StepFor';

/**
 * PROTOTYPE (simple Track): instead of a "Link to a problem?" box under EVERY step that has no link, ONE quiet line at the top says how many steps are not linked, and one sheet lists them
 * with the app's best guess for each, to confirm together ("Link N steps") or to change one by one. Nothing is linked until the dentist confirms.
 */

interface Open {
  stageId: string;
  text: string;
  name: string;
  teeth: string[];
}

/** The steps that still wait for a link: open, not told "Not now", while the case has problems. */
function unlinkedSteps(view: JourneyView, ctx: StepForCtx): Open[] {
  if (!ctx.actions || !ctx.rows.length) return [];
  const out: Open[] = [];
  for (const stage of view.stages) {
    for (const st of stage.steps) {
      if (st.status !== 'planned' || st.forKeys?.length === 0) continue;
      if (ctx.links.get(markKey(stage.id, st.text))) continue;
      out.push({ stageId: stage.id, text: st.text, name: ctx.say(st.text), teeth: st.teeth });
    }
  }
  return out;
}

export function LinkReviewBar({ view, ctx }: { view: JourneyView; ctx: StepForCtx }) {
  useTranslation(); // re-render on a language change
  const [open, setOpen] = useState(false);
  const waiting = useMemo(() => unlinkedSteps(view, ctx), [view, ctx]);
  if (!ctx.actions || waiting.length === 0) return null;
  return (
    <>
      <div data-link-review className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-line bg-surface px-3 py-2">
        <p className="min-w-0 text-[13.5px] text-ink-2">
          <span className="font-semibold text-ink">{waiting.length}</span> {pt(`${waiting.length === 1 ? 'step is' : 'steps are'} not linked to a problem`, waiting.length === 1 ? 'خطوة غير مرتبطة بمشكلة' : 'خطوات غير مرتبطة بمشكلة')}
        </p>
        <Button size="sm" variant="secondary" icon={<Link2 className="size-4" aria-hidden />} onClick={() => setOpen(true)} className="min-h-11" data-link-review-open>
          {pt('Review links', 'مراجعة الربط')}
        </Button>
      </div>
      {open && <ReviewSheet waiting={waiting} ctx={ctx} onClose={() => setOpen(false)} />}
    </>
  );
}

function ReviewSheet({ waiting, ctx, onClose }: { waiting: Open[]; ctx: StepForCtx; onClose: () => void }) {
  useTranslation(); // re-render on a language change
  const actions = ctx.actions!;
  // each step starts on the app's best guess ('' = leave it)
  const [picks, setPicks] = useState<Record<string, string>>(() => Object.fromEntries(waiting.map((w) => [markKey(w.stageId, w.text), guessProblem({ text: w.text, teeth: w.teeth }, ctx.rows, ctx.say)?.key ?? ''])));
  const chosen = waiting.filter((w) => picks[markKey(w.stageId, w.text)]);
  const apply = () => {
    for (const w of chosen) actions.set(w.stageId, w.text, [picks[markKey(w.stageId, w.text)]!]);
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={pt('Link steps to problems', 'ربط الخطوات بالمشكلات')}
      description={pt('Each step shows the problem it most likely treats. Change any you like, then link.', 'كل خطوة تظهر معها المشكلة الأقرب أنها تعالجها. غير ما تريد، ثم اربط.')}
      size="md"
      sheet
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {pt('Not now', 'ليس الآن')}
          </Button>
          <Button variant="primary" disabled={chosen.length === 0} onClick={apply} data-link-review-apply>
            {chosen.length === 0 ? pt('Link', 'ربط') : pt(`Link ${chosen.length} ${chosen.length === 1 ? 'step' : 'steps'}`, `ربط ${arCount(chosen.length, 'خطوة واحدة', 'خطوتين', 'خطوات', 'خطوة')}`)}
          </Button>
        </>
      }
    >
      <ul className="flex flex-col gap-3 pt-1" data-link-review-list>
        {waiting.map((w) => {
          const k = markKey(w.stageId, w.text);
          return (
            <li key={k} className="flex flex-col gap-1.5">
              <span className="text-[14px] font-semibold text-ink">
                <bdi>{w.name}</bdi>
              </span>
              <select aria-label={pt(`Problem for ${w.name}`, `المشكلة الخاصة بـ ${w.name}`)} className={cx(inputCls, 'h-11 cursor-pointer')} value={picks[k] ?? ''} onChange={(e) => setPicks((p) => ({ ...p, [k]: e.target.value }))}>
                <option value="">{pt('Do not link', 'بدون ربط')}</option>
                {ctx.rows.map((r) => (
                  <option key={r.key} value={r.key}>
                    {ctx.nameOf(r.key)}
                  </option>
                ))}
                <option value={STEP_FOR_WHOLE}>{pt('The whole treatment', 'العلاج كله')}</option>
              </select>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
