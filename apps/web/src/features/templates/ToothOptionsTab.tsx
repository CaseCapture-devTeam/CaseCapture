import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Info, Loader2, RotateCcw, TriangleAlert } from 'lucide-react';
import { mergeTrees, type ToothOption, type ToothOptionTree } from '@casecapture/shared';
import { Button, Card, cx } from '@/ui/primitives';
import { confirmDialog } from '@/ui/overlays';
import { useContent } from '@/features/content/store';
import { standardToothTree } from '@/features/content/merge';
import { Section } from '@/features/admin/ui/Section';
import { Callout } from '@/features/admin/ui/States';
import { FirstShownList } from '@/features/toothOptions/FirstShownList';
import { TreeListEditor } from '@/features/toothOptions/TreeListEditor';
import { newOptionId } from '@/features/toothOptions/ids';
import type { EditorActions, EditorNode, EditorSide } from '@/features/toothOptions/types';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { DEFAULT_FIRST_PLAN } from '@/features/specialties/widgets/teeth/builtinRoots';
import { useToothOptions } from '@/features/specialties/widgets/teeth/mine.store';
import {
  MAX_CHILDREN,
  MY_TOOTH_OPTION_LIMITS,
  activeCount,
  addOwn,
  canAddOwn,
  changeOwn,
  issueMapOf,
  isHidden,
  overlayOf,
  resetAll,
  resetFirst,
  retireOwn,
  setFirst,
  setHidden,
  type MyToothOptions,
} from '@/features/specialties/widgets/toothOptionsConfig';

const SIDES: EditorSide[] = ['findings', 'plan'];

/** The tree the editor draws: the standard options with the dentist's own on top, an option without a name yet included (its name is typed here). */
function displayTree(std: ToothOptionTree, mine: MyToothOptions): ToothOptionTree {
  const overlay = overlayOf(mine, { includeUnnamed: true });
  return overlay ? mergeTrees(std, overlay) : std;
}

function nodesOf(side: EditorSide, list: readonly ToothOption[], mine: MyToothOptions, stdRetired: ReadonlySet<string>, depth = 1): EditorNode[] {
  const own = new Map(mine[side].map((n, i) => [n.id, i] as const));
  return list.map((n) => {
    const idx = own.get(n.id);
    const isOwn = idx !== undefined;
    const retired = isOwn ? mine[side][idx]!.retired === true : stdRetired.has(n.id) || isHidden(mine, side, n.id);
    return {
      id: n.id,
      depth,
      path: isOwn ? `${side}.${idx}` : `standard.${side}.${n.id}`,
      label: n.label,
      ...(n.short ? { short: n.short } : {}),
      ...(n.mark ? { mark: n.mark } : {}),
      retired,
      origin: isOwn ? 'own' : 'standard',
      editable: isOwn,
      ...(stdRetired.has(n.id) ? { locked: true } : {}),
      removable: false,
      canAddChild: depth < 3 && (n.children?.length ?? 0) < MAX_CHILDREN && canAddOwn(mine, side, n.id),
      canMoveUp: false,
      canMoveDown: false,
      children: n.children?.length ? nodesOf(side, n.children, mine, stdRetired, depth + 1) : [],
    } satisfies EditorNode;
  });
}

const idsIn = (list: readonly ToothOption[], out: Set<string> = new Set()): Set<string> => {
  for (const n of list) {
    out.add(n.id);
    if (n.children) idsIn(n.children, out);
  }
  return out;
};
const retiredIn = (list: readonly ToothOption[], out: Set<string> = new Set()): Set<string> => {
  for (const n of list) {
    if (n.retired) out.add(n.id);
    if (n.children) retiredIn(n.children, out);
  }
  return out;
};

/**
 * My templates > Tooth chart: the dentist's own options for the two tooth charts. ONE set for all their specialties; built-in options (and the
 * owner's) can be hidden or given sub-options, their own are fully editable and are retired, never deleted. It saves by itself (not through
 * the template editor's own Save), and every save is sent to the dentist's other devices with the library.
 */
export function ToothOptionsTab({ specialtyId, specialtyName }: { specialtyId: string; specialtyName: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const doc = useContent((s) => s.doc);
  const mine = useToothOptions((s) => s.mine);
  const ready = useToothOptions((s) => s.ready);
  const save = useToothOptions((s) => s.save);
  const issues = useToothOptions((s) => s.issues);
  const [side, setSide] = useState<EditorSide>('findings');

  // Read what is saved when the tab opens; leave nothing unsaved behind when it closes.
  useEffect(() => {
    void useToothOptions.getState().load();
    return () => void useToothOptions.getState().flush();
  }, []);

  const std = useMemo(() => standardToothTree(doc, BUILTIN_TREE), [doc]);
  const tree = useMemo(() => displayTree(std, mine), [std, mine]);
  const stdRetired = useMemo(() => retiredIn(std[side]), [std, side]);
  const nodes = useMemo(() => nodesOf(side, tree[side], mine, stdRetired), [side, tree, mine, stdRetired]);
  const byPath = useMemo(() => issueMapOf(issues), [issues]);
  const edit = useToothOptions.getState().edit;

  const problemsBySide = useMemo(() => {
    const out: Record<EditorSide, number> = { findings: 0, plan: 0 };
    for (const i of issues) {
      const s = i.path.split('.')[0];
      if (s === 'findings' || s === 'plan') out[s] += 1;
    }
    return out;
  }, [issues]);

  const actions: EditorActions = {
    onChange: (id, change) => edit((m, at) => changeOwn(m, side, id, change, at)),
    onAdd: (parentId) => {
      const taken = new Set([...idsIn(tree.findings), ...idsIn(tree.plan)]);
      edit((m, at) => addOwn(m, side, newOptionId(taken, parentId ?? undefined), at));
    },
    onMove: () => undefined,
    onRemove: () => undefined,
    onRetire: (id, retired) => {
      const isOwn = mine[side].some((n) => n.id === id);
      edit((m, at) => (isOwn ? retireOwn(m, side, id, retired, at) : setHidden(m, side, id, retired, at)));
    },
  };

  const resetEverything = async () => {
    const ok = await confirmDialog({
      title: t('specialtyTemplates.toothChart.resetAllTitle'),
      body: t('specialtyTemplates.toothChart.resetAllBody'),
      confirmLabel: t('specialtyTemplates.toothChart.resetAllConfirm'),
      danger: true,
    });
    if (!ok) return;
    edit((m, at) => resetAll(m, at));
    await useToothOptions.getState().flush();
  };

  const firstList = tree.firstBySpecialty[specialtyId]?.[side] ?? (side === 'plan' ? [...DEFAULT_FIRST_PLAN] : []);
  const used = activeCount(mine, side);
  const limit = MY_TOOTH_OPTION_LIMITS.active;
  const bad = issues.length;

  return (
    <div className="flex flex-col gap-5" data-tab="toothChart">
      <Callout tone="info" className="flex items-start gap-2">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          <strong className="font-bold">{t('specialtyTemplates.toothChart.shared')}</strong> {t('specialtyTemplates.toothChart.sharedBody')}
        </span>
      </Callout>

      <div role="status" aria-live="polite" data-save={save} className={cx('flex flex-wrap items-center gap-2 text-[13px] font-semibold', save === 'error' || save === 'invalid' ? 'text-danger' : 'text-ink-3')}>
        {save === 'saving' || save === 'dirty' ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : save === 'saved' ? <Check className="size-4 text-ok" aria-hidden /> : save === 'idle' ? null : <TriangleAlert className="size-4" aria-hidden />}
        <span>
          {save === 'idle' && t('specialtyTemplates.toothChart.state.idle')}
          {(save === 'saving' || save === 'dirty') && t('specialtyTemplates.toothChart.state.saving')}
          {save === 'saved' && t('specialtyTemplates.toothChart.state.saved')}
          {save === 'invalid' && t('specialtyTemplates.toothChart.state.invalid', { count: bad })}
          {save === 'error' && t('specialtyTemplates.toothChart.state.error')}
        </span>
        {save === 'error' && (
          <Button size="sm" variant="secondary" onClick={() => void useToothOptions.getState().flush()}>
            {t('specialtyTemplates.retrySave')}
          </Button>
        )}
      </div>

      {!ready ? (
        <Card className="p-5 text-[13.5px] text-ink-3">{t('specialtyTemplates.toothChart.loading')}</Card>
      ) : (
        <>
          <Section title={t('specialtyTemplates.toothChart.title')} description={t('specialtyTemplates.toothChart.intro')}>
            <div className="flex flex-col gap-4">
              <div role="tablist" aria-label={t('specialtyTemplates.toothChart.chartTabs')} className="flex flex-wrap gap-1.5">
                {SIDES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="tab"
                    aria-selected={s === side}
                    onClick={() => setSide(s)}
                    className={cx('inline-flex h-11 items-center gap-2 rounded-xl px-4 text-[14px] font-semibold transition-colors duration-150', s === side ? 'bg-accent-soft text-accent-text' : 'text-ink-2 hover:bg-surface-2 hover:text-ink')}
                  >
                    {t(`specialtyTemplates.toothChart.sides.${s}`)}
                    {problemsBySide[s] > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-bold leading-5 text-white tnum">{problemsBySide[s]}</span>}
                  </button>
                ))}
              </div>
              <TreeListEditor
                key={side}
                variant="dentist"
                side={side}
                nodes={nodes}
                tree={tree}
                actions={actions}
                issues={byPath}
                canAddRoot={canAddOwn(mine, side) && tree[side].length < 80}
                limitNote={t('specialtyTemplates.toothChart.limit', { count: limit })}
                counter={t('specialtyTemplates.toothChart.counter', { used, max: limit })}
                path={side}
                emptyNote={t('specialtyTemplates.toothChart.empty')}
              />
            </div>
          </Section>

          <Section title={t('specialtyTemplates.toothChart.first.title', { name: specialtyName })} description={t('specialtyTemplates.toothChart.first.hint')}>
            <FirstShownList
              side={side}
              tree={tree}
              list={firstList}
              lang={lang}
              path={`firstBySpecialty.${specialtyId}.${side}`}
              issues={byPath}
              resetLabel={t('specialtyTemplates.toothChart.first.reset')}
              onChange={(ids) => edit((m, at) => setFirst(m, specialtyId, side, ids, at))}
              onReset={() => edit((m, at) => resetFirst(m, specialtyId, side, at))}
            />
          </Section>

          <Section title={t('specialtyTemplates.toothChart.resetAllHeading')} description={t('specialtyTemplates.toothChart.resetAllHint')}>
            <Button variant="secondary" className="text-danger" icon={<RotateCcw className="size-4" aria-hidden />} onClick={() => void resetEverything()}>
              {t('specialtyTemplates.toothChart.resetAll')}
            </Button>
          </Section>
        </>
      )}
    </div>
  );
}
