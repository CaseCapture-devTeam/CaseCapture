import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Plus, RotateCcw, X } from 'lucide-react';
import { mergeTrees, type ContentDoc, type ToothOption, type ToothOptionTree } from '@casecapture/shared';
import { Button, IconButton, cx } from '@/ui/primitives';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { DEFAULT_FIRST_PLAN } from '@/features/specialties/widgets/teeth/builtinRoots';
import { TreeListEditor } from '@/features/toothOptions/TreeListEditor';
import { MarkSwatch } from '@/features/toothOptions/preview';
import { newOptionId } from '@/features/toothOptions/ids';
import { nodesFrom, type EditorActions } from '@/features/toothOptions/types';
import { Section } from '../ui/Section';
import { Callout } from '../ui/States';
import { moveItem } from './chips';
import { orderedSpecialties } from './docOps';
import { useEditor } from './editorStore';
import { issueMap, isToothSide, type ToothSide } from './paths';
import { addOption, canAdd, changeOption, countOf, idsOf, moveOption, protectedIds, removeOption, resetFirstShown, retireOption, sameTree, setFirstShown } from './toothTreeOps';
import { ContentSelect, useFocusFromLink } from './ui';

/**
 * The tree the owner is editing: the built-in tree with the draft's `toothOptions` on top. It is NOT checked (a draft with a problem, such
 * as a new option without a name, must stay on screen so it can be fixed); the dentists' app uses the checked version.
 */
const working = new WeakMap<ToothOptionTree, ToothOptionTree>();
export function workingTree(doc: Pick<ContentDoc, 'toothOptions'> | null | undefined): ToothOptionTree {
  const own = doc?.toothOptions;
  if (!own) return BUILTIN_TREE;
  const hit = working.get(own);
  if (hit) return hit;
  const merged = mergeTrees(BUILTIN_TREE, own);
  working.set(own, merged);
  return merged;
}

const SIDES: ToothSide[] = ['findings', 'plan'];

/** The first-shown root ids the dentists get for a specialty and chart when the tree names none. */
const builtinFirst = (sp: string, side: ToothSide): string[] => [...(BUILTIN_TREE.firstBySpecialty[sp]?.[side] ?? (side === 'plan' ? DEFAULT_FIRST_PLAN : []))];

/** `/admin/content/tooth-chart`: the option trees of the findings and the planned-treatment charts, and the first-shown lists per specialty. */
export default function ToothOptionsTab() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const doc = useEditor((s) => s.doc);
  const issues = useEditor((s) => s.issues);
  const publishedVersion = useEditor((s) => s.meta?.publishedVersion ?? 0);
  const [params, setParams] = useSearchParams();
  const asked = params.get('side');
  const side: ToothSide = isToothSide(asked) ? asked : 'findings';
  const [published, setPublished] = useState<{ version: number; tree: ToothOptionTree | undefined } | null>(null);

  // What is already published decides which options can only be retired. Until it is known nothing is offered for removal.
  useEffect(() => {
    let live = true;
    void useEditor
      .getState()
      .loadPublished()
      .then((d) => live && setPublished({ version: publishedVersion, tree: d.toothOptions ? mergeTrees(BUILTIN_TREE, d.toothOptions) : undefined }))
      .catch(() => live && setPublished({ version: publishedVersion, tree: undefined }));
    return () => {
      live = false;
    };
  }, [publishedVersion]);
  const publishedReady = published?.version === publishedVersion;

  const tree = useMemo(() => workingTree(doc), [doc]);
  const byPath = useMemo(() => issueMap(issues), [issues]);
  useFocusFromLink(side);

  const perSide = useMemo(() => {
    const out: Record<ToothSide, number> = { findings: 0, plan: 0 };
    for (const i of issues) {
      if (!i.path.startsWith('toothOptions')) continue;
      const parts = i.path.split('.');
      const s = parts[1] === 'firstBySpecialty' ? parts[3] : parts[1];
      if (isToothSide(s)) out[s] += 1;
    }
    return out;
  }, [issues]);

  /** Write a changed tree into the draft. A tree equal to the built-in one means "nothing published": the field goes away. */
  const commit = (next: ToothOptionTree) =>
    useEditor.getState().edit((d) => {
      if (sameTree(next, BUILTIN_TREE)) {
        if (!d.toothOptions) return d;
        const { toothOptions: _gone, ...rest } = d;
        return rest as ContentDoc;
      }
      if (d.toothOptions && sameTree(d.toothOptions, next)) return d;
      return { ...d, toothOptions: next };
    });
  const current = () => workingTree(useEditor.getState().doc);

  const protect = useMemo(() => protectedIds(BUILTIN_TREE, published?.tree, side), [published, side]);
  const builtinIds = useMemo(() => idsOf(BUILTIN_TREE, side), [side]);
  const total = countOf(tree, side);

  const nodes = useMemo(
    () =>
      nodesFrom(tree[side], `toothOptions.${side}`, (n: ToothOption, _depth, i, count) => {
        const builtin = builtinIds.has(n.id);
        const pub = protect.has(n.id);
        return {
          origin: builtin ? 'builtin' : pub ? 'published' : 'new',
          editable: true,
          removable: publishedReady && !pub,
          canAddChild: canAdd(tree, side, n.id),
          canMoveUp: i > 0,
          canMoveDown: i < count - 1,
        };
      }),
    [tree, side, builtinIds, protect, publishedReady],
  );

  const actions: EditorActions = {
    onChange: (id, change) => commit(changeOption(current(), side, id, change)),
    onAdd: (parentId) => {
      const cur = current();
      const taken = new Set([...idsOf(cur, 'findings'), ...idsOf(cur, 'plan')]);
      commit(addOption(cur, side, newOptionId(taken, parentId ?? undefined)));
    },
    onMove: (id, dir) => commit(moveOption(current(), side, id, dir)),
    onRemove: (id) => commit(removeOption(current(), side, id)),
    onRetire: (id, retired) => commit(retireOption(current(), side, id, retired)),
  };

  if (!doc) return null;
  const canAddRoot = canAdd(tree, side);

  return (
    <div className="flex flex-col gap-5">
      <Section title={t('console.content.toothChart.title')} description={t('console.content.toothChart.subtitle')}>
        <div className="flex flex-col gap-4">
          <div role="tablist" aria-label={t('console.content.toothChart.tabsLabel')} className="flex flex-wrap gap-1.5">
            {SIDES.map((s) => (
              <button
                key={s}
                type="button"
                role="tab"
                id={`tooth-tab-${s}`}
                aria-selected={s === side}
                aria-controls="tooth-panel"
                onClick={() => setParams(s === 'findings' ? {} : { side: s }, { replace: true })}
                className={cx(
                  'inline-flex h-11 items-center gap-2 rounded-xl px-4 text-[14px] font-semibold transition-colors duration-150',
                  s === side ? 'bg-accent-soft text-accent-text' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
                )}
              >
                {t(`console.content.toothChart.sides.${s}`)}
                {perSide[s] > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-bold leading-5 text-white tnum">{perSide[s]}</span>}
              </button>
            ))}
          </div>
          <Callout tone="info">{t('console.content.toothChart.keepNote')}</Callout>
          {!publishedReady && <p className="text-[12.5px] text-ink-3">{t('console.content.toothChart.loadingPublished')}</p>}
          <div id="tooth-panel" role="tabpanel" aria-labelledby={`tooth-tab-${side}`}>
            <TreeListEditor
              key={side}
              variant="owner"
              side={side}
              nodes={nodes}
              tree={tree}
              actions={actions}
              issues={byPath}
              canAddRoot={canAddRoot}
              limitNote={t('console.content.toothChart.limit')}
              counter={t('console.content.toothChart.counter', { count: total })}
              path={`toothOptions.${side}`}
            />
          </div>
        </div>
      </Section>

      <FirstShown tree={tree} side={side} doc={doc} issues={byPath} lang={lang} commit={commit} />
    </div>
  );
}

/** "First shown per specialty": the root options a specialty's picker lists first, in order. The rest sit behind "More". */
function FirstShown({ tree, side, doc, issues, lang, commit }: { tree: ToothOptionTree; side: ToothSide; doc: ContentDoc; issues: Record<string, string>; lang: 'en' | 'ar'; commit: (t: ToothOptionTree) => void }) {
  const { t } = useTranslation();
  const specialties = useMemo(() => orderedSpecialties(doc), [doc]);
  const [spId, setSpId] = useState(() => specialties[0]?.id ?? '');
  const [pick, setPick] = useState('');
  const sp = specialties.find((s) => s.id === spId) ?? specialties[0];
  if (!sp) return null;

  const stored = tree.firstBySpecialty[sp.id]?.[side];
  const list = stored ?? builtinFirst(sp.id, side);
  const roots = tree[side];
  const rootName = (id: string) => {
    const n = roots.find((r) => r.id === id);
    return n ? (lang === 'ar' ? n.label.ar : n.label.en) || n.label.en : id;
  };
  const left = roots.filter((r) => !list.includes(r.id) && !r.retired);
  const set = (ids: string[]) => commit(setFirstShown(tree, sp.id, side, ids));
  const listPath = `toothOptions.firstBySpecialty.${sp.id}.${side}`;
  const name = lang === 'ar' ? sp.name.ar || sp.name.en : sp.name.en;

  return (
    <Section title={t('console.content.toothChart.first.title')} description={t('console.content.toothChart.first.hint')}>
      <div className="flex flex-col gap-4" data-path={listPath}>
        <label className="flex max-w-sm flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
          {t('console.content.toothChart.first.specialty')}
          <ContentSelect value={sp.id} onChange={(e) => setSpId(e.target.value)}>
            {specialties.map((s) => (
              <option key={s.id} value={s.id}>
                {lang === 'ar' ? s.name.ar || s.name.en : s.name.en}
              </option>
            ))}
          </ContentSelect>
        </label>

        <h3 className="text-[14.5px] font-bold text-ink">{t('console.content.toothChart.first.list', { name })}</h3>
        {list.length === 0 ? (
          <p className="rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] text-ink-3">{t('console.content.toothChart.first.empty')}</p>
        ) : (
          <ol className="flex flex-col gap-1.5">
            {list.map((id, i) => {
              const label = rootName(id);
              const bad = issues[`${listPath}.${i}`];
              return (
                <li key={id} data-path={`${listPath}.${i}`} className={cx('flex items-center gap-2 rounded-xl border bg-surface px-2.5 py-1.5', bad ? 'border-danger' : 'border-line')}>
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-[12.5px] font-bold text-accent-text tnum" aria-hidden>
                    {i + 1}
                  </span>
                  {roots.some((r) => r.id === id) && <MarkSwatch side={side} tree={tree} id={id} className="h-9 w-[22px] shrink-0" />}
                  <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink">{label}</span>
                  <IconButton label={t('console.content.toothChart.first.moveUp', { name: label })} disabled={i === 0} onClick={() => set(moveItem(list, i, -1))}>
                    <ArrowUp className="size-4" />
                  </IconButton>
                  <IconButton label={t('console.content.toothChart.first.moveDown', { name: label })} disabled={i === list.length - 1} onClick={() => set(moveItem(list, i, 1))}>
                    <ArrowDown className="size-4" />
                  </IconButton>
                  <IconButton label={t('console.content.toothChart.first.remove', { name: label })} onClick={() => set(list.filter((x) => x !== id))} className="hover:!text-danger">
                    <X className="size-4" />
                  </IconButton>
                </li>
              );
            })}
          </ol>
        )}

        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-48 flex-1 flex-col gap-1.5 text-[13px] font-semibold text-ink-2 sm:max-w-sm">
            {t('console.content.toothChart.first.addLabel')}
            <ContentSelect value={pick} onChange={(e) => setPick(e.target.value)} disabled={left.length === 0}>
              <option value="">{t('console.content.toothChart.first.addPlaceholder')}</option>
              {left.map((r) => (
                <option key={r.id} value={r.id}>
                  {lang === 'ar' ? r.label.ar || r.label.en : r.label.en}
                </option>
              ))}
            </ContentSelect>
          </label>
          <Button
            variant="secondary"
            icon={<Plus className="size-4" aria-hidden />}
            disabled={!pick}
            onClick={() => {
              set([...list, pick]);
              setPick('');
            }}
          >
            {t('console.content.toothChart.first.add')}
          </Button>
          <Button variant="ghost" icon={<RotateCcw className="size-4" aria-hidden />} onClick={() => commit(resetFirstShown(tree, BUILTIN_TREE, sp.id, side))}>
            {t('console.content.toothChart.first.reset')}
          </Button>
        </div>
      </div>
    </Section>
  );
}

