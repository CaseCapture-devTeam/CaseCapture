import { useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Circle, CircleDot, Flag, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { caseValues, useLearning, useSuggestions } from '@/features/learning/engine';
import { slotKey } from '@/features/templates/identity';
import { eqi, splitChipText } from '@/lib/text';
import { Menu, toast, type MenuItem } from '@/ui/overlays';
import { cx, inputCls } from '@/ui/primitives';
import { SectionFold } from '@/ui/fold';
import type { DiagnosisPoint } from '../diagnosisPoints';
import type { NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { addProblemOnDraft, hasProblem, listedPoints, renameProblemOnDraft, setKindOnDraft, setUrgentOnDraft, slotOfText } from '../cycle/problemList';
import { contextOf, removeProblemOnDraft } from '../cycle/sync';
import { writtenFromRecords } from '../cycle/written';
import type { BadgeWords } from '../cycle/problemWords';
import { ColumnsStep } from './ColumnsStep';
import { KeyStar } from './KeyStar';
import { carryRenameOnDraft } from './pointPhotoActions';
import { PointCameraButton, PointThumbs } from './PointPhotoStrip';
import { WhichTooth } from './WhichTooth';
import { optionOfKey } from '../toothRows';
import type { PointPhotoUi } from './pointRef';
import { useEditorWords } from './useEditorWords';
import { usePlanWords } from './usePlanWords';
import { ProblemDot } from '../cycle/ProblemDot';
import { useProblemOrder } from '../cycle/useProblemOrder';

/** How many of the specialty's usual findings are offered under the box. */
const SUGGESTIONS_SHOWN = 6;

const badgeClass = 'inline-flex shrink-0 items-center rounded-md bg-surface-2 px-2 py-0.5 text-[13px] font-semibold tabular-nums text-ink-2';

/**
 * The Diagnose chapter's ONE list of the diagnosis: every point of the case once, in the order recorded. A row is the dot (filled = a problem that waits for a treatment, hollow =
 * a finding, a normal or neutral state: one tap flips it, the row stays where it is), the teeth badge ("Full mouth", "11, 21"), the plain name, the camera (with the
 * number of its photos), the star (a key point: what the files print on the cover) and a "…" menu. Under the list: one box to add a problem, the specialty's usual findings as
 * suggestions, and, folded away, the grouping by area that the files use. Nothing here changes what is stored: a problem is a chip in a column of `case.problem`, a starred one is
 * also in `case.findings` (see cycle/problemList.ts).
 */
export function ProblemList({ points, photos, waiting }: { points: readonly DiagnosisPoint[]; photos: PointPhotoUi; waiting: boolean }) {
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const { words, ctx } = usePlanWords();
  const { sayDerived } = useEditorWords();
  const listed = useMemo(() => listedPoints(points, waiting), [points, waiting]);
  const writtenWords = useMemo(() => writtenFromRecords(c), [c]);

  return (
    <div className="flex flex-col gap-3">
      {listed.length > 0 && (
        <ul data-problem-list className="flex flex-col gap-2">
          {listed.map((p) => (
            <Row key={p.key} point={p} siblings={optionOfKey(p.key) === null ? [] : listed.filter((x) => optionOfKey(x.key) === optionOfKey(p.key))} numbering={ctx.system} badge={p.teeth.length ? words.badge(p.teeth) : null} say={sayDerived} typed={p.key.startsWith('c:') && !writtenWords.has(p.text.trim().toLowerCase())} slot={slotOfText(c, sp, p.text)} onAdd={photos.onAdd} />
          ))}
        </ul>
      )}
      <AddProblem listed={listed} />
      <Grouping />
    </div>
  );
}

/* ------------------------------------------------------------------ one row */

function Row({ point: p, siblings, numbering, badge, say, typed, slot, onAdd }: { point: DiagnosisPoint; siblings: readonly DiagnosisPoint[]; numbering: NumberingSystem; badge: BadgeWords | null; say: (text: string) => string; typed: boolean; slot: string; onAdd: PointPhotoUi['onAdd'] }) {
  const { t, i18n } = useTranslation();
  const key = useEditor((s) => !!s.c?.findings.some((f) => eqi(f.text, p.text)));
  const urgent = useEditor((s) => !!s.c?.findings.some((f) => f.flag && eqi(f.text, p.text)));
  const [editing, setEditing] = useState<string | null>(null);
  const [clash, setClash] = useState(false);
  const order = useProblemOrder();
  const shown = say(p.text);
  // the badge already says which teeth: the name keeps only the problem ("Caries · deep: 16, 26" reads "Caries · deep")
  const name = p.teeth.length ? shown.replace(/:\s[^:]*$/, '') : shown;

  const save = () => {
    const next = (editing ?? '').trim();
    if (!next || next === shown || next === p.text) return stop();
    let ok = false;
    useEditor.getState().update((d) => {
      ok = renameProblemOnDraft(d, p.text, next);
      if (ok) carryRenameOnDraft(d, p.text, next);
    });
    if (ok) stop();
    else setClash(true);
  };
  const stop = () => {
    setEditing(null);
    setClash(false);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      save();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      stop();
    }
  };
  const nameId = useId();
  const isProblem = p.kind === 'problem';
  /** One tap, one undo step; the app's guess never decides again for this point. */
  const flip = () => useEditor.getState().update((d) => setKindOnDraft(d, p.key, isProblem ? 'finding' : 'problem'));
  const remove = () => {
    useEditor.getState().update((d) => removeProblemOnDraft(d, p.text, contextOf(d)));
    toast(t('cycle.list.removed', { text: name }), { action: { label: t('common.undo'), run: () => useEditor.getState().undo() } });
  };
  const items: MenuItem[] = [
    { label: isProblem ? t('cycle.list.markFinding') : t('cycle.list.markProblem'), icon: isProblem ? <Circle aria-hidden /> : <CircleDot aria-hidden />, onSelect: flip },
    ...(typed ? [{ label: t('cycle.list.rename'), icon: <Pencil aria-hidden />, onSelect: () => setEditing(shown) }] : []),
    ...(key
      ? [
          {
            label: urgent ? t('cycle.list.notUrgent') : t('cycle.list.urgent'),
            icon: <Flag aria-hidden />,
            onSelect: () => useEditor.getState().update((d) => setUrgentOnDraft(d, p.text, !urgent)),
          },
        ]
      : []),
    { label: t('cycle.list.remove'), icon: <Trash2 aria-hidden />, onSelect: remove, danger: true, separatorBefore: true },
  ];

  return (
    <li data-problem-point={p.key} data-kind={p.kind} data-key={key ? 'true' : 'false'} className={cx('rounded-xl border', key ? 'border-accent/40 bg-accent-soft/30' : 'border-line bg-surface')}>
      <div className="flex items-center">
        <button
          type="button"
          data-kind-toggle
          aria-pressed={isProblem}
          aria-label={isProblem ? t('cycle.list.kindProblem') : t('cycle.list.kindFinding')}
          aria-describedby={nameId}
          title={isProblem ? t('cycle.list.kindProblem') : t('cycle.list.kindFinding')}
          onClick={flip}
          className="grid size-11 shrink-0 place-items-center rounded-full outline-none hover:bg-black/10 focus-visible:ring-[3px] focus-visible:ring-accent/50"
        >
          {/* a filled dot is a problem, a hollow ring is a finding: the shape says it, not only the colour */}
          <span aria-hidden className={cx('block size-[18px] rounded-full border-2 transition-colors duration-150 motion-reduce:transition-none', isProblem ? 'border-accent bg-accent' : 'border-ink-3 bg-transparent')} />
        </button>
        {editing !== null ? (
          <div className="min-w-0 flex-1 py-1">
            <input
              autoFocus
              value={editing}
              aria-label={t('cycle.list.renameLabel', { text: shown })}
              aria-invalid={clash || undefined}
              onChange={(e) => {
                setEditing(e.target.value);
                setClash(false);
              }}
              onKeyDown={onKey}
              onBlur={save}
              className={cx(inputCls, 'h-11')}
            />
            {clash && <p role="alert" className="mt-1 text-[12.5px] text-danger">{t('cycle.list.exists')}</p>}
          </div>
        ) : (
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 py-2">
            {badge && (
              <span data-problem-teeth dir={badge.group ? undefined : 'ltr'} title={badge.full} className={badgeClass}>
                {badge.full === badge.text ? (
                  badge.text
                ) : (
                  <>
                    <span aria-hidden>{badge.text}</span>
                    <span className="sr-only">{badge.full}</span>
                  </>
                )}
              </span>
            )}
            <span id={nameId} data-problem-name className={cx('min-w-0 break-words text-[14px]', isProblem ? 'font-semibold text-ink' : 'font-normal text-ink-2')}>
              {isProblem && <ProblemDot k={p.key} order={order} className="me-2" />}
              <bdi>{name}</bdi>
              {urgent && <span className="sr-only"> {t('cycle.list.urgentOn')}</span>}
            </span>
          </span>
        )}
        <PointCameraButton point={p} onOpen={onAdd} className="ms-auto" />
        <KeyStar slot={slot} text={p.text} large />
        <Menu
          align={i18n.language === 'ar' ? 'start' : 'end'}
          trigger={
            <button
              type="button"
              data-problem-menu
              aria-label={t('cycle.list.more', { text: shown })}
              title={t('cycle.list.more', { text: shown })}
              className="me-0.5 grid size-11 shrink-0 place-items-center rounded-full text-ink-3 outline-none transition-colors duration-150 hover:bg-black/10 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/40"
            >
              <MoreHorizontal className="size-[18px]" aria-hidden />
            </button>
          }
          items={items}
        />
      </div>
      <PointThumbs point={p} className="px-3 pb-2" />
      <WhichTooth point={p} siblings={siblings} numbering={numbering} className="px-3 pb-3" />
    </li>
  );
}

/* ------------------------------------------------------------------ the box and the suggestions */

/** ONE box ("Add a point" + Enter): the problem goes to the column the specialty's hints choose. Under it the specialty's usual findings, each adding a starred problem. */
function AddProblem({ listed }: { listed: readonly DiagnosisPoint[] }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const recordUse = useLearning((s) => s.use);
  const [text, setText] = useState('');
  const field = `${c.specialty}|findings`;
  // what was in the list when this box appeared stays out of the suggestions; one tapped while it is on screen keeps its place (ticked), so nothing moves under the finger
  const initial = useRef<string[] | null>(null);
  if (initial.current === null) initial.current = listed.map((p) => p.text);
  const exclude = useMemo(() => (initial.current ?? []).filter((x) => listed.some((p) => eqi(p.text, x))), [listed]);
  const ranked = useSuggestions(field, sp.findings, { exclude, context: caseValues(c) });
  const offered = ranked.slice(0, SUGGESTIONS_SHOWN);

  /** Learn the words under the column they went to, as the column's own box used to. */
  const learn = (words: string) => {
    const now = useEditor.getState().c;
    if (!now) return;
    const slot = slotOfText(now, sp, words);
    const i = sp.problem.findIndex((col, j) => col.label.trim() && slotKey(col, j) === slot);
    if (i >= 0) recordUse(`${sp.id}|problem.${slot}`, words, sp.problem[i]!.presets);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const list = splitChipText(text);
    if (!list.length) return;
    useEditor.getState().update((d) => {
      for (const words of list) addProblemOnDraft(d, sp, words, false);
    });
    for (const words of list) learn(words);
    setText('');
  };
  const pick = (value: string) => {
    useEditor.getState().update((d) => void addProblemOnDraft(d, sp, value, true));
    recordUse(field, value, sp.findings);
    learn(value);
  };

  return (
    <div className="flex flex-col gap-2">
      <form onSubmit={submit} className="flex items-center gap-2">
        <input
          data-problem-add
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={t('cycle.list.add')}
          placeholder={t('cycle.list.add')}
          enterKeyHint="done"
          autoComplete="off"
          className={cx(inputCls, 'h-11 min-w-0 flex-1')}
        />
        <button
          type="submit"
          aria-label={t('cycle.list.addGo')}
          title={t('cycle.list.addGo')}
          disabled={!text.trim()}
          className="grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink-2 outline-none transition-colors duration-150 hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:opacity-50"
        >
          <Plus className="size-[18px]" aria-hidden />
        </button>
      </form>
      {offered.length > 0 && (
        <div data-suggestions className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('cycle.list.suggestions')}>
          <span className="text-[12.5px] font-semibold text-ink-3">{t('cycle.list.suggestions')}</span>
          {offered.map((s) => {
            const picked = hasProblem(c, s.value);
            return (
              <button
                key={s.value}
                type="button"
                data-suggestion={s.value}
                disabled={picked}
                aria-label={picked ? s.value : t('cycle.list.suggest', { text: s.value })}
                onClick={() => pick(s.value)}
                className={cx(
                  'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-accent/50',
                  picked ? 'border-line bg-surface-2 text-ink-3' : 'border-line bg-surface text-ink-2 hover:bg-surface-2',
                )}
              >
                {picked ? <Check className="size-3.5" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
                {s.value}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ the grouping, folded */

/** "Grouping for the files · Teeth & restorations 2 · Periodontium 1": ONE folded line that opens the specialty's columns, for whoever wants to move a problem between areas. */
function Grouping() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const [open, setOpen] = useState(false);
  const counts = sp.problem
    .map((col, i) => ({ label: col.label.trim(), n: (c.problem?.[slotKey(col, i)] ?? []).filter((x) => x.text.trim()).length }))
    .filter((x) => x.label && x.n > 0);
  const summary = counts.length ? counts.map((x) => `${x.label} ${x.n}`).join(' · ') : t('cycle.list.groupingNone');
  return (
    <SectionFold
      variant="subtle"
      level={4}
      bodyId="grouping-body"
      open={open}
      onOpenChange={setOpen}
      title={t('cycle.list.groupingTitle')}
      summary={summary}
      data={{ root: { 'data-grouping': '' }, button: { 'data-grouping-toggle': '' }, summary: { 'data-grouping-summary': '' } }}
    >
      <ColumnsStep kind="problem" embedded />
    </SectionFold>
  );
}
