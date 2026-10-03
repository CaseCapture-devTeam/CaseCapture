import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import { EXPORT_ACCESS_KINDS, type ContentAccess, type ExportAccessKind } from '@casecapture/shared';
import { Badge, Card, Segmented, cx } from '@/ui/primitives';
import { useMediaQuery } from '@/lib/hooks';
import { contentAdminApi, type ContentPlanRef } from '@/features/content/adminApi';
import { pickText } from '../labels';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { allowsPlan, catalogOptions, orderPlans, planCount, setRow, toggleCell } from './accessLogic';
import { setAccess } from './docOps';
import { useEditor } from './editorStore';

/** A checkbox with a 44 px tap area. */
function Tick({ checked, onChange, label, dim }: { checked: boolean; onChange: (v: boolean) => void; label: string; dim?: boolean }) {
  return (
    <label className={cx('inline-grid size-11 cursor-pointer place-items-center rounded-lg hover:bg-surface-2', dim && 'opacity-60')}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} className="size-[18px] rounded accent-[var(--accent)]" />
    </label>
  );
}

/** `/admin/content/access`: which plans may use each theme, layout, web style, font, motion, arrangement and background. */
export default function AccessMatrix() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const wide = useMediaQuery('(min-width: 768px)');
  const plansLoad = useLoader(() => contentAdminApi.plans(), []);
  const doc = useEditor((s) => s.doc);
  const edit = useEditor((s) => s.edit);
  const [kind, setKind] = useState<ExportAccessKind>('themes');

  const plans = useMemo(() => orderPlans<ContentPlanRef>(plansLoad.data?.plans ?? []), [plansLoad.data]);
  const codes = useMemo(() => plans.map((p) => p.code), [plans]);

  if (plansLoad.error && !plansLoad.data) return <ErrorState error={plansLoad.error} onRetry={() => void plansLoad.reload()} />;
  if (!plansLoad.data || !doc) return <LoadingBlock rows={3} />;

  const planName = (p: ContentPlanRef) => (p.code === 'trial' ? t('console.plan.trial') : pickText(p.name, lang) || p.code);
  const accessOf = (k: ExportAccessKind, id: string): ContentAccess | undefined => doc.exportAccess[k]?.[id];
  const change = (k: ExportAccessKind, id: string, next: ContentAccess) => edit((d) => setAccess(d, k, id, next));
  const kinds = wide ? EXPORT_ACCESS_KINDS : ([kind] as const);

  const kindTotals = (k: ExportAccessKind) => catalogOptions(k).length;

  return (
    <div className="flex flex-col gap-4">
      <Callout tone="info" className="flex items-start gap-2">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{t('console.content.access.hint')}</span>
      </Callout>

      {plans.length === 0 ? (
        <Card className="p-6 text-[14px] text-ink-3">{t('console.content.access.noPlans')}</Card>
      ) : (
        <>
          {/* Jump to a kind (desktop) or pick which kind to show (phone). */}
          {wide ? (
            <nav aria-label={t('console.content.access.jump')} className="flex flex-wrap gap-1.5">
              {EXPORT_ACCESS_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => document.getElementById(`access-${k}`)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })}
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-surface-2 px-3.5 text-[13.5px] font-semibold text-ink-2 transition-colors duration-150 hover:text-ink"
                >
                  {t(`console.content.accessKinds.${k}`)}
                  <span className="text-[12px] text-ink-3 tnum">{kindTotals(k)}</span>
                </button>
              ))}
            </nav>
          ) : (
            <Segmented
              size="lg"
              value={kind}
              onChange={setKind}
              className="w-full !flex-nowrap overflow-x-auto no-scrollbar"
              options={EXPORT_ACCESS_KINDS.map((k) => ({ value: k, label: <span className="whitespace-nowrap">{t(`console.content.accessKinds.${k}`)}</span> }))}
            />
          )}

          {wide ? (
            <div className="overflow-x-auto rounded-[var(--radius)] border border-line bg-surface">
              <table className="w-full min-w-[560px] border-collapse text-[14px]">
                <caption className="sr-only">{t('console.content.access.caption')}</caption>
                <thead className="sticky top-14 z-[var(--z-sticky)] bg-surface-2 text-[12px] font-bold uppercase tracking-[0.04em] text-ink-3 shadow-[0_1px_0_var(--border)]">
                  <tr>
                    <th scope="col" className="px-4 py-3 text-start">
                      {t('console.content.access.design')}
                    </th>
                    <th scope="col" className="px-2 py-3 text-center">
                      {t('console.content.access.allPlans')}
                    </th>
                    {plans.map((p) => (
                      <th key={p.code} scope="col" className={cx('px-2 py-3 text-center normal-case tracking-normal', !p.active && 'opacity-60')}>
                        <span className="block text-[13px] font-bold text-ink-2">{planName(p)}</span>
                        {!p.active && <span className="block text-[11px] font-medium text-ink-3">{t('console.plans.archivedTag')}</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                {kinds.map((k) => (
                  <tbody key={k} id={`access-${k}`} className="scroll-mt-32 divide-y divide-line border-t border-line">
                    <tr className="bg-surface-2/60">
                      <th scope="colgroup" colSpan={plans.length + 2} className="px-4 py-2.5 text-start text-[13.5px] font-bold text-ink">
                        {t(`console.content.accessKinds.${k}`)}
                      </th>
                    </tr>
                    {catalogOptions(k).map((o) => {
                      const access = accessOf(k, o.id);
                      const all = planCount(access, codes) === codes.length;
                      const none = planCount(access, codes) === 0;
                      return (
                        <tr key={o.id} data-path={`exportAccess.${k}.${o.id}`} className="hover:bg-surface-2/40">
                          <th scope="row" className="px-4 py-1 text-start font-medium text-ink">
                            {o.name}
                            {none && <Badge tone="warn" className="ms-2">{t('console.content.access.nobody')}</Badge>}
                          </th>
                          <td className="px-2 text-center">
                            <Tick checked={all} onChange={(v) => change(k, o.id, setRow(v))} label={t('console.content.access.allPlansFor', { name: o.name })} />
                          </td>
                          {plans.map((p) => (
                            <td key={p.code} className="px-2 text-center">
                              <Tick dim={!p.active} checked={allowsPlan(access, p.code)} onChange={(v) => change(k, o.id, toggleCell(access, p.code, v, codes))} label={t('console.content.access.cell', { name: o.name, plan: planName(p) })} />
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                ))}
              </table>
            </div>
          ) : (
            <ul className="flex flex-col gap-3">
              {catalogOptions(kind).map((o) => {
                const access = accessOf(kind, o.id);
                const n = planCount(access, codes);
                return (
                  <li key={o.id} data-path={`exportAccess.${kind}.${o.id}`}>
                    <Card className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="min-w-0 text-[15px] font-bold text-ink">{o.name}</h3>
                        <Badge tone={n === codes.length ? 'ok' : n === 0 ? 'warn' : 'neutral'}>{n === 0 ? t('console.content.access.nobody') : t('console.content.access.count', { count: n, total: codes.length })}</Badge>
                      </div>
                      <div className="mt-2 flex flex-col divide-y divide-line">
                        <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 py-1 text-[14px] font-semibold text-ink">
                          {t('console.content.access.allPlans')}
                          <input type="checkbox" checked={n === codes.length} onChange={(e) => change(kind, o.id, setRow(e.target.checked))} className="size-5 accent-[var(--accent)]" />
                        </label>
                        {plans.map((p) => (
                          <label key={p.code} className={cx('flex min-h-11 cursor-pointer items-center justify-between gap-3 py-1 text-[14px] text-ink-2', !p.active && 'opacity-60')}>
                            <span>
                              {planName(p)}
                              {!p.active && <span className="ms-2 text-[12px] text-ink-3">{t('console.plans.archivedTag')}</span>}
                            </span>
                            <input type="checkbox" checked={allowsPlan(access, p.code)} onChange={(e) => change(kind, o.id, toggleCell(access, p.code, e.target.checked, codes))} className="size-5 accent-[var(--accent)]" />
                          </label>
                        ))}
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
