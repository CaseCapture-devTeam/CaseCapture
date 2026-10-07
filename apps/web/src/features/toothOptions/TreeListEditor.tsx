import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, EyeOff, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { TOOTH_OPTION_LIMITS, type OptionL10n, type ToothOptionTree } from '@casecapture/shared';
import { Badge, Button, Card, EmptyState, IconButton, Switch, cx } from '@/ui/primitives';
import { confirmDialog } from '@/ui/overlays';
import { IssueLine, TextField } from '@/features/admin/content/ui';
import { markOf } from '@/features/specialties/widgets/teeth/marks';
import { MarkPicker } from './MarkPicker';
import { MarkSwatch, ToothPreview } from './preview';
import type { EditorActions, EditorNode, EditorSide } from './types';

/**
 * A list of option cards, one per root, with its sub-options nested below (down to three levels). It is the editor of BOTH screens:
 *  - `owner` (the console): every option has a name in English and Arabic and an optional short name; options can be moved; an option that
 *    is built in or already published is only ever RETIRED (hidden from the picker; a tooth that holds it still shows it), a new one can be removed;
 *  - `dentist` (My templates): the standard options are listed read-only with a "Hide" switch and "Add sub-option"; the dentist's own options
 *    are fully editable (one name typed once, an optional Arabic one) and are retired, never deleted.
 * It knows nothing about storage: it shows `nodes` and tells `actions` what was asked. `tree` is the live tree the marks are resolved against.
 */

export interface TreeListEditorProps {
  variant: 'owner' | 'dentist';
  side: EditorSide;
  nodes: EditorNode[];
  /** The tree with every edit applied: what the swatches and the preview draw from. */
  tree: ToothOptionTree;
  actions: EditorActions;
  /** The first problem per field path (`path -> code`). */
  issues?: Record<string, string>;
  /** A new root can be added. */
  canAddRoot: boolean;
  /** Said under the Add button when it is disabled (a limit). */
  limitNote?: string;
  /** Said when the list has no options at all. */
  emptyNote?: string;
  /** Shown in the list's header line: "12 options". */
  counter?: ReactNode;
  /** The path of the list in the document (for `data-path` and the list-level problem line). */
  path: string;
}

const hasIssueUnder = (issues: Record<string, string> | undefined, path: string): boolean => !!issues && Object.keys(issues).some((k) => k === path || k.startsWith(`${path}.`));

/** What every card of one editor shares: its props and which cards are open. */
interface Shared {
  props: TreeListEditorProps;
  openIds: ReadonlySet<string>;
  toggle: (id: string) => void;
}

function NodeCard({ node, shared, parentName }: { node: EditorNode; shared: Shared; parentName?: string }) {
  const { props, openIds, toggle: toggleOpen } = shared;
  const open = openIds.has(node.id) || hasIssueUnder(props.issues, node.path);
  const toggle = () => toggleOpen(node.id);
  const { t, i18n } = useTranslation();
  const bodyId = useId();
  const { variant, side, tree, actions, issues } = props;
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const name = node.label[lang] || node.label.en || node.label.ar || t('toothOptions.editor.unnamed');
  const own = node.origin === 'own' || node.origin === 'new';
  const problem = hasIssueUnder(issues, node.path);
  const levelText = node.depth === 1 ? '' : t('toothOptions.editor.level', { n: node.depth });

  // What the mark resolves to for this node tells the swatch; the picker edits the node's own mark.
  const resolved = markOf(side, node.id, { tree });
  const showSwatch = !!resolved;

  const remove = async () => {
    if (node.children.length > 0) {
      const ok = await confirmDialog({
        title: t('toothOptions.editor.removeTitle', { name }),
        body: t('toothOptions.editor.removeBody', { count: node.children.length }),
        confirmLabel: t('toothOptions.editor.removeConfirm'),
        danger: true,
      });
      if (!ok) return;
    }
    actions.onRemove(node.id);
  };

  const originBadge = (() => {
    switch (node.origin) {
      case 'builtin':
        return <Badge>{t('toothOptions.editor.origin.builtin')}</Badge>;
      case 'published':
        return <Badge tone="accent">{t('toothOptions.editor.origin.published')}</Badge>;
      case 'new':
        return <Badge tone="ok">{t('toothOptions.editor.origin.new')}</Badge>;
      case 'own':
        return <Badge tone="accent">{t('toothOptions.editor.origin.own')}</Badge>;
      default:
        return null;
    }
  })();

  const labelBoth = variant === 'owner';
  const arFilled = node.label.ar !== node.label.en;
  const setLabel = (next: OptionL10n) => actions.onChange(node.id, { label: next });

  return (
    <li data-node-id={node.id} data-depth={node.depth} data-path={node.path} data-retired={node.retired || undefined}>
      <div className={cx('rounded-xl border bg-surface', problem ? 'border-danger' : 'border-line', node.retired && 'opacity-80')}>
        <div className="flex flex-wrap items-center gap-2 p-2.5 sm:gap-3 sm:p-3">
          {showSwatch ? <MarkSwatch side={side} tree={tree} id={node.id} className="h-10 w-6 shrink-0" /> : <span className="h-10 w-6 shrink-0" aria-hidden />}
          <div className="min-w-0 flex-1 basis-40">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-[14.5px] font-semibold text-ink">{name}</span>
              {originBadge}
              {node.retired && (
                <Badge tone="warn">
                  <EyeOff className="size-3" aria-hidden />
                  {variant === 'dentist' && !own ? t('toothOptions.editor.hiddenBadge') : t('toothOptions.editor.retiredBadge')}
                </Badge>
              )}
            </div>
            {levelText && <span className="text-[12px] text-ink-3">{levelText}</span>}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {variant === 'owner' && (
              <>
                <IconButton label={t('toothOptions.editor.moveUp', { name })} disabled={!node.canMoveUp} onClick={() => actions.onMove(node.id, -1)}>
                  <ArrowUp className="size-4" />
                </IconButton>
                <IconButton label={t('toothOptions.editor.moveDown', { name })} disabled={!node.canMoveDown} onClick={() => actions.onMove(node.id, 1)}>
                  <ArrowDown className="size-4" />
                </IconButton>
              </>
            )}
            <Button variant="ghost" size="md" icon={<Plus className="size-4" aria-hidden />} disabled={!node.canAddChild} onClick={() => actions.onAdd(node.id)} aria-label={t('toothOptions.editor.addSubFor', { name })}>
              <span className="hidden sm:inline">{t('toothOptions.editor.addSub')}</span>
            </Button>
            {node.editable && (
              <Button variant={open ? 'soft' : 'secondary'} size="md" aria-expanded={open} aria-controls={bodyId} icon={open ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />} onClick={toggle} aria-label={t(open ? 'toothOptions.editor.closeFor' : 'toothOptions.editor.editFor', { name })}>
                {open ? t('toothOptions.editor.close') : t('toothOptions.editor.edit')}
              </Button>
            )}
            {variant === 'dentist' && !own && (
              <span className="px-1">
                <Switch checked={node.retired} onChange={(v) => actions.onRetire(node.id, v)} label={<span className="text-[13px]">{t('toothOptions.editor.hide')}</span>} id={`${bodyId}-hide`} />
              </span>
            )}
            {variant === 'dentist' && own && (
              <Button variant="ghost" size="md" className={node.retired ? '' : 'hover:!text-danger'} icon={node.retired ? <RotateCcw className="size-4" aria-hidden /> : <Trash2 className="size-4" aria-hidden />} onClick={() => actions.onRetire(node.id, !node.retired)} aria-label={t(node.retired ? 'toothOptions.editor.restoreFor' : 'toothOptions.editor.retireFor', { name })}>
                <span className="hidden sm:inline">{node.retired ? t('toothOptions.editor.restore') : t('toothOptions.editor.retire')}</span>
              </Button>
            )}
            {variant === 'owner' && node.removable && (
              <IconButton label={t('toothOptions.editor.removeFor', { name })} onClick={() => void remove()} className="hover:!text-danger">
                <Trash2 className="size-4" />
              </IconButton>
            )}
            {variant === 'owner' && !node.removable && (
              <Button variant="ghost" size="md" icon={node.retired ? <RotateCcw className="size-4" aria-hidden /> : <EyeOff className="size-4" aria-hidden />} onClick={() => actions.onRetire(node.id, !node.retired)} aria-label={t(node.retired ? 'toothOptions.editor.unretireFor' : 'toothOptions.editor.retireOwnerFor', { name })}>
                <span className="hidden sm:inline">{node.retired ? t('toothOptions.editor.unretire') : t('toothOptions.editor.retire')}</span>
              </Button>
            )}
          </div>
        </div>

        {node.editable && open && (
          <div id={bodyId} className="grid gap-5 border-t border-line p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_auto]">
            <div className="flex min-w-0 flex-col gap-4">
              <div className={cx('grid gap-3', labelBoth && 'sm:grid-cols-2')}>
                {labelBoth ? (
                  <>
                    <TextField id={`${bodyId}-en`} label={t('toothOptions.editor.nameEn')} value={node.label.en} onChange={(v) => setLabel({ ...node.label, en: v })} path={`${node.path}.label.en`} issues={issues} maxLen={TOOTH_OPTION_LIMITS.label} dir="ltr" />
                    <TextField id={`${bodyId}-ar`} label={t('toothOptions.editor.nameAr')} value={node.label.ar} onChange={(v) => setLabel({ ...node.label, ar: v })} path={`${node.path}.label.ar`} issues={issues} maxLen={TOOTH_OPTION_LIMITS.label} dir="rtl" />
                  </>
                ) : (
                  <>
                    <TextField
                      id={`${bodyId}-en`}
                      label={t('toothOptions.editor.nameSingle')}
                      value={node.label.en}
                      onChange={(v) => setLabel({ en: v, ar: arFilled ? node.label.ar : v })}
                      path={`${node.path}.label.en`}
                      issues={issues}
                      maxLen={TOOTH_OPTION_LIMITS.label}
                    />
                    <TextField
                      id={`${bodyId}-ar`}
                      label={t('toothOptions.editor.nameArOptional')}
                      hint={t('toothOptions.editor.nameArHint')}
                      value={arFilled ? node.label.ar : ''}
                      onChange={(v) => setLabel({ en: node.label.en, ar: v.trim() ? v : node.label.en })}
                      path={`${node.path}.label.ar`}
                      issues={issues}
                      maxLen={TOOTH_OPTION_LIMITS.label}
                      dir="rtl"
                    />
                  </>
                )}
              </div>
              {labelBoth && (
                <details className="group rounded-xl border border-line px-3 py-2" open={!!node.short || undefined}>
                  <summary className="flex min-h-11 cursor-pointer select-none items-center text-[13.5px] font-semibold text-ink-2">{t('toothOptions.editor.shortTitle')}</summary>
                  <p className="mb-3 text-[12.5px] leading-snug text-ink-3">{t('toothOptions.editor.shortHint')}</p>
                  <div className="grid gap-3 pb-2 sm:grid-cols-2">
                    <TextField id={`${bodyId}-sen`} label={t('toothOptions.editor.shortEn')} value={node.short?.en ?? ''} onChange={(v) => actions.onChange(node.id, { short: v || node.short?.ar ? { en: v, ar: node.short?.ar ?? '' } : null })} path={`${node.path}.short.en`} issues={issues} maxLen={TOOTH_OPTION_LIMITS.short} dir="ltr" />
                    <TextField id={`${bodyId}-sar`} label={t('toothOptions.editor.shortAr')} value={node.short?.ar ?? ''} onChange={(v) => actions.onChange(node.id, { short: v || node.short?.en ? { en: node.short?.en ?? '', ar: v } : null })} path={`${node.path}.short.ar`} issues={issues} maxLen={TOOTH_OPTION_LIMITS.short} dir="rtl" />
                  </div>
                </details>
              )}
              <MarkPicker
                id={`${bodyId}-mark`}
                side={side}
                value={node.mark}
                onChange={(mark) => actions.onChange(node.id, { mark })}
                {...(parentName ? { parentName } : {})}
                nodeName={node.label.en || node.label.ar}
                path={`${node.path}.mark`}
                issues={issues}
              />
              <IssueLine code={issues?.[`${node.path}.id`] ?? issues?.[node.path]} />
              <IssueLine code={issues?.[`${node.path}.children`]} />
            </div>
            <div className="flex flex-col items-start gap-2 lg:items-center">
              <span className="text-[12.5px] font-semibold text-ink-3">{t('toothOptions.editor.previewTitle')}</span>
              <ToothPreview side={side} tree={tree} id={node.id} className="flex gap-3 rounded-xl border border-line bg-surface-2 p-3" />
              <span className="max-w-[10rem] text-[12px] leading-snug text-ink-3">{t('toothOptions.editor.previewHint')}</span>
            </div>
          </div>
        )}
      </div>

      {node.children.length > 0 && (
        <ol className="ms-3 mt-2 flex flex-col gap-2 border-s-2 border-line ps-3 sm:ms-5 sm:ps-4" aria-label={t('toothOptions.editor.subOf', { name })}>
          {node.children.map((c) => (
            <NodeCard key={c.id} node={c} shared={shared} parentName={name} />
          ))}
        </ol>
      )}
    </li>
  );
}

export function TreeListEditor(props: TreeListEditorProps) {
  const { t } = useTranslation();
  const { nodes, canAddRoot, limitNote, emptyNote, counter, path, issues, actions } = props;
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const known = useRef<Set<string> | null>(null);
  const root = useRef<HTMLDivElement>(null);

  // A node that appears after the first drawing (the person just added it) opens and takes the keyboard, so they can type its name.
  const ids = (function collect(list: EditorNode[], out: string[] = []): string[] {
    for (const n of list) {
      out.push(n.id);
      collect(n.children, out);
    }
    return out;
  })(nodes);
  const idKey = ids.join('|');
  useEffect(() => {
    const now = new Set(ids);
    const before = known.current;
    known.current = now;
    if (!before) return;
    const fresh = ids.filter((id) => !before.has(id));
    if (!fresh.length) return;
    setOpen((cur) => new Set([...cur, ...fresh]));
    const last = fresh[fresh.length - 1]!;
    window.setTimeout(() => {
      const li = root.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(last)}"]`);
      li?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: false });
    }, 30);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `idKey` stands for the ids
  }, [idKey]);

  const toggle = (id: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const shared: Shared = { props, openIds: open, toggle };

  return (
    <div ref={root} data-path={path} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-[12.5px] text-ink-3 tnum">{counter}</span>
        <Button variant="secondary" size="md" icon={<Plus className="size-4" aria-hidden />} disabled={!canAddRoot} onClick={() => actions.onAdd(null)}>
          {t('toothOptions.editor.addOption')}
        </Button>
      </div>
      {!canAddRoot && limitNote && <p className="text-[12.5px] font-medium text-warn">{limitNote}</p>}
      <IssueLine code={issues?.[path]} />
      {nodes.length === 0 ? (
        <Card>
          <EmptyState title={emptyNote ?? t('toothOptions.editor.empty')} className="!py-8" />
        </Card>
      ) : (
        <ol className="flex flex-col gap-2">
          {nodes.map((n) => (
            <NodeCard key={n.id} node={n} shared={shared} />
          ))}
        </ol>
      )}
    </div>
  );
}
