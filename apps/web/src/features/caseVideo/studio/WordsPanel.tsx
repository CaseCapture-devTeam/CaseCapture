import { useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Eye, EyeOff, Pencil, RotateCcw, ShieldAlert, Undo2 } from 'lucide-react';
import { EDIT_TEXT_MAX, type OutlineLine, type OutlineScene } from '@/features/export/video/storyboard';
import type { ChapterId } from '@/features/export/video/types';
import { Button, Textarea, cx } from '@/ui/primitives';
import { clearEdits, editCount, setFlag, setText, type Edits } from './choices';

/**
 * The "Words" tab: what the video will say, chapter by chapter. Every line can be switched off or rewritten in place, every part can be hidden and shown again. A line the
 * dentist writes is checked by the identity guard before it is kept: if it would reveal the patient it is refused, in plain words, and nothing is changed. The closing card
 * is always part of the video (it carries the clinic's details), so it has no switch.
 */

const ORDER: ChapterId[] = ['open', 'problem', 'records', 'findings', 'plan', 'treatment', 'tooth', 'result', 'wipe', 'close'];
const CHAPTER_KEY: Record<ChapterId, string> = {
  open: 'chapterOpen',
  problem: 'chapterProblem',
  records: 'chapterRecords',
  findings: 'chapterFindings',
  plan: 'chapterPlan',
  treatment: 'chapterTreatment',
  tooth: 'chapterTooth',
  result: 'chapterResult',
  wipe: 'chapterWipe',
  close: 'chapterClose',
};

function Toggle({ on, label, onChange, testId }: { on: boolean; label: string; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      data-testid={testId}
      onClick={() => onChange(!on)}
      className={cx('grid size-11 shrink-0 place-items-center rounded-lg transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-accent/30', on ? 'text-accent-text hover:bg-accent-soft' : 'text-ink-3 hover:bg-surface-2')}
    >
      {on ? <Eye className="size-5" aria-hidden /> : <EyeOff className="size-5" aria-hidden />}
    </button>
  );
}

function LineRow({
  line,
  edited,
  baseText,
  muted,
  isSafe,
  onToggle,
  onText,
}: {
  line: OutlineLine;
  edited: boolean;
  baseText: string;
  muted: boolean;
  isSafe: (text: string) => boolean;
  onToggle: (id: string, on: boolean) => void;
  onText: (id: string, text: string | null) => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [refused, setRefused] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const errorId = useId();

  const open = () => {
    setDraft(line.text);
    setRefused(false);
    setEditing(true);
  };
  const save = () => {
    const text = draft.replace(/\s+/g, ' ').trim().slice(0, EDIT_TEXT_MAX);
    if (!text || text === line.text) {
      setEditing(false);
      return;
    }
    if (!isSafe(text)) {
      setRefused(true);
      field.current?.focus();
      return;
    }
    onText(line.id, text === baseText ? null : text);
    setEditing(false);
  };

  const strong = line.kind === 'title';
  return (
    <li className={cx('flex items-start gap-1 border-t border-line first:border-t-0', muted && 'opacity-60')} data-testid={`line-${line.id}`} data-on={line.on}>
      <Toggle on={line.on} label={t(line.on ? 'caseVideo.studio.hideLine' : 'caseVideo.studio.showLine')} onChange={(v) => onToggle(line.id, v)} testId={`toggle-${line.id}`} />
      <div className="min-w-0 flex-1 py-2.5">
        {editing ? (
          <div className="flex flex-col gap-2">
            <Textarea
              ref={field}
              value={draft}
              rows={2}
              maxLength={EDIT_TEXT_MAX}
              autoFocus
              aria-label={t('caseVideo.studio.lineLabel')}
              aria-invalid={refused || undefined}
              aria-describedby={refused ? errorId : undefined}
              data-testid="line-input"
              dir="auto"
              onChange={(e) => {
                setDraft(e.target.value);
                setRefused(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  save();
                } else if (e.key === 'Escape') {
                  e.stopPropagation();
                  setEditing(false);
                }
              }}
            />
            {refused && (
              <p id={errorId} className="flex items-start gap-1.5 text-[13px] font-semibold leading-snug text-danger" role="alert" data-testid="line-refused">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                {t('caseVideo.studio.refused')}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" size="sm" icon={<Check className="size-4" aria-hidden />} onClick={save} data-testid="line-save">
                {t('caseVideo.studio.save')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
                {t('caseVideo.studio.cancel')}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={open}
              aria-label={`${t('caseVideo.studio.editLine')}: ${line.text}`}
              data-testid={`edit-${line.id}`}
              className="group flex w-full min-w-0 items-start gap-2 rounded-lg text-start focus-visible:ring-[3px] focus-visible:ring-accent/30"
            >
              <span dir="auto" className={cx('min-w-0 flex-1 break-words text-[14px] leading-snug', strong ? 'font-bold text-ink' : 'text-ink', !line.on && 'line-through decoration-ink-3/60')}>
                {line.text || '…'}
              </span>
              <Pencil className="mt-0.5 size-3.5 shrink-0 text-ink-3 group-hover:text-accent-text" aria-hidden />
            </button>
            {(line.sub || line.date || edited) && (
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] leading-snug text-ink-3">
                {line.date && <span className="tnum">{line.date}</span>}
                {line.sub && (
                  <span dir="auto">
                    {t('caseVideo.studio.stepAfter')} {line.sub}
                  </span>
                )}
                {edited && (
                  <span className="inline-flex items-center gap-1 font-semibold text-accent-text">
                    {t('caseVideo.studio.yours')}
                    <button type="button" onClick={() => onText(line.id, null)} aria-label={t('caseVideo.studio.restoreLine')} title={t('caseVideo.studio.restoreLine')} data-testid={`restore-${line.id}`} className="grid size-6 place-items-center rounded-md hover:bg-accent-soft">
                      <Undo2 className="size-3.5" aria-hidden />
                    </button>
                  </span>
                )}
              </p>
            )}
          </>
        )}
      </div>
    </li>
  );
}

/** The tooth chapter a scene belongs to ("tooth-2" for its scene and "tooth-2-p1" for its picture pages). */
const unitOf = (id: string): string | null => /^(tooth-\d+)(?:-p\d+)?$/.exec(id)?.[1] ?? null;

function SceneBlock({
  scene,
  sceneIds,
  heading,
  edits,
  baseText,
  isSafe,
  onToggle,
  onText,
}: {
  scene: OutlineScene;
  /** The scenes the switch of this part turns on or off together (a tooth chapter's scene carries the switch of its picture pages too). */
  sceneIds: readonly string[];
  heading: string | null;
  edits: Edits;
  baseText: Map<string, string>;
  isSafe: (text: string) => boolean;
  onToggle: (id: string, on: boolean) => void;
  onText: (id: string, text: string | null) => void;
}) {
  const { t } = useTranslation();
  const locked = scene.kind === 'card';
  return (
    <div data-testid={`scene-${scene.id}`} data-on={scene.on}>
      {heading !== null && (
        <div className="flex items-center gap-1">
          {!locked && <Toggle on={scene.on} label={t(sceneIds.length > 1 ? (scene.on ? 'caseVideo.studio.hideChapter' : 'caseVideo.studio.showChapter') : scene.on ? 'caseVideo.studio.hidePart' : 'caseVideo.studio.showPart')} onChange={(v) => sceneIds.forEach((id) => onToggle(id, v))} testId={`toggle-${scene.id}`} />}
          <div dir="auto" className="min-w-0 flex-1 text-[12.5px] font-semibold text-ink-3">
            {heading}
            {!scene.on && <span className="ms-2 rounded-full bg-surface-3 px-2 py-0.5 text-[11.5px] text-ink-2">{t('caseVideo.studio.hidden')}</span>}
          </div>
        </div>
      )}
      {scene.on && scene.lines.length === 0 && <p className="px-1 pb-1 text-[12.5px] leading-snug text-ink-3">{t(locked ? 'caseVideo.studio.closeNote' : 'caseVideo.studio.nothingToSay')}</p>}
      {scene.on && scene.lines.length > 0 && !scene.playing && <p className="px-1 pb-1 text-[12.5px] leading-snug text-ink-3">{t('caseVideo.studio.notShown')}</p>}
      {scene.on && scene.lines.length > 0 && (
        <ul className="rounded-xl border border-line bg-surface px-1">
          {scene.lines.map((l) => (
            <LineRow key={l.id} line={l} edited={edits.text?.[l.id] !== undefined} baseText={baseText.get(l.id) ?? ''} muted={false} isSafe={isSafe} onToggle={onToggle} onText={onText} />
          ))}
        </ul>
      )}
    </div>
  );
}

export function WordsPanel({
  outline,
  baseOutline,
  edits,
  onEdits,
  isSafe,
}: {
  outline: readonly OutlineScene[];
  baseOutline: readonly OutlineScene[];
  edits: Edits;
  onEdits: (fn: (e: Edits) => Edits) => void;
  isSafe: (text: string) => boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<Set<ChapterId>>(() => new Set());
  const [said, setSaid] = useState('');
  const baseText = useMemo(() => new Map(baseOutline.flatMap((s) => s.lines.map((l) => [l.id, l.text] as const))), [baseOutline]);
  const chapters = useMemo(
    () =>
      ORDER.map((id) => ({ id, scenes: outline.filter((s) => s.chapter === id) })).filter((c) => c.scenes.length > 0),
    [outline],
  );
  const changes = editCount(edits);

  const toggle = (id: string, on: boolean) => onEdits((e) => setFlag(e, id, on));
  const text = (id: string, value: string | null) => onEdits((e) => setText(e, id, value));
  const flip = (id: ChapterId) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col gap-3" data-testid="studio-words">
      <div>
        <h3 className="text-[14px] font-bold text-ink">{t('caseVideo.studio.words')}</h3>
        <p className="mt-0.5 text-[12.5px] leading-snug text-ink-3">{t('caseVideo.studio.wordsHint')}</p>
      </div>
      {changes > 0 && (
        <div>
          <Button
            variant="secondary"
            size="sm"
            icon={<RotateCcw className="size-4" aria-hidden />}
            data-testid="words-reset"
            onClick={() => {
              onEdits(() => clearEdits());
              setSaid(t('caseVideo.studio.startAgainDone'));
            }}
          >
            {t('caseVideo.studio.startAgain', { count: changes })}
          </Button>
        </div>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {said}
      </p>
      <ul className="flex flex-col gap-2">
        {chapters.map(({ id, scenes }) => {
          const lineCount = scenes.filter((s) => s.on).reduce((n, s) => n + s.lines.filter((l) => l.on).length, 0);
          const isOpen = open.has(id);
          const allOff = scenes.every((s) => !s.on);
          const panel = `vs-ch-${id}`;
          // a chapter of one part carries that part's switch in its own header; a chapter of several parts has a switch on each part
          const single = scenes.length === 1 && scenes[0]!.kind !== 'card' ? scenes[0]! : null;
          const sub = allOff ? t('caseVideo.studio.hidden') : lineCount === 0 ? t(id === 'close' ? 'caseVideo.studio.chapterCloseSub' : 'caseVideo.studio.chapterOpenSub') : t('caseVideo.studio.lines', { count: lineCount });
          return (
            <li key={id} className={cx('rounded-xl border bg-surface-2/50', allOff ? 'border-dashed border-line' : 'border-line')} data-testid={`chapter-${id}`} data-open={isOpen}>
              <div className="flex items-center pe-1">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panel}
                  onClick={() => flip(id)}
                  className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2 text-start focus-visible:ring-[3px] focus-visible:ring-accent/30"
                >
                  <span className="min-w-0 flex-1">
                    <span className={cx('block text-[14.5px] font-bold', allOff ? 'text-ink-3' : 'text-ink')}>{t(`caseVideo.studio.${CHAPTER_KEY[id]}`)}</span>
                    <span className="block text-[12px] text-ink-3">{sub}</span>
                  </span>
                  <ChevronDown className={cx('size-5 shrink-0 text-ink-3 transition-transform duration-150', isOpen && 'rotate-180')} aria-hidden />
                </button>
                {single && <Toggle on={single.on} label={t(single.on ? 'caseVideo.studio.hidePart' : 'caseVideo.studio.showPart')} onChange={(v) => toggle(single.id, v)} testId={`toggle-${single.id}`} />}
              </div>
              {isOpen && (
                <div id={panel} className="vs-rise cue-gentle flex flex-col gap-2 px-2 pb-3">
                  {scenes.map((s, i) => (
                    <SceneBlock
                      key={s.id}
                      scene={s}
                      sceneIds={s.kind === 'tooth' ? scenes.filter((x) => unitOf(x.id) === unitOf(s.id)).map((x) => x.id) : [s.id]}
                      heading={id === 'tooth' ? `${s.lines[0]?.text ?? ''}${s.kind === 'toothPhotos' ? ` · ${t('caseVideo.studio.toothPictures')}` : ''}` : scenes.length > 1 ? t('caseVideo.studio.part', { n: i + 1 }) : null}
                      edits={edits}
                      baseText={baseText}
                      isSafe={isSafe}
                      onToggle={toggle}
                      onText={text}
                    />
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
