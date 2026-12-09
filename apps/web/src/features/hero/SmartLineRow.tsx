import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Flame, FolderOpen, Gift, Medal, Sparkles, Trophy, type LucideIcon } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { useNewCase } from '@/features/cases/newCase';
import { openInviteDialog } from '@/features/referral/inviteDialogStore';
import { HeroAction } from './HeroAction';
import { useSmartLine, type SmartLineSources } from './useSmartLine';
import type { SmartAction, SmartLine, SmartLineId } from './smartLine';

const ICONS: Record<SmartLineId, LucideIcon> = {
  medal: Medal,
  almost: Trophy,
  level: Trophy,
  'streak-keep': Flame,
  streak: Flame,
  'first-case': Sparkles,
  continue: FolderOpen,
  invite: Gift,
  ready: Sparkles,
};

/** Stands in for the patient's name while the sentence is translated, so the name itself is never run through the translator. */
const NAME_MARK = '';

/** The sentence as words. A patient's name is drawn in its own marked element (`data-patient-field`): it stays on this device. */
function useSmartText(line: SmartLine): ReactNode {
  const { t } = useTranslation();
  const { patient, giftCases, ...rest } = line.params;
  const values: Record<string, unknown> = { ...rest };
  if (giftCases !== undefined) values.gift = t('hero.levelGift', { count: giftCases });
  if (patient !== undefined) values.patient = NAME_MARK;
  const text = t(line.textKey, values);
  if (patient === undefined) return text;
  const [before = '', ...after] = text.split(NAME_MARK);
  return (
    <>
      {before}
      <bdi data-patient-field className="font-semibold">
        {patient}
      </bdi>
      {after.join(NAME_MARK)}
    </>
  );
}

/** The row is never shorter than the small button (28px), with or without one; the place kept while the line is worked out has the same height. */
const ROW_MIN_H = 'min-h-7';

/**
 * The Home box's smart line: one short sentence with one nudge, and at most one small button. 13px on phones; it wraps (two lines
 * at most in practice: the one unbounded input, the patient's name, is bounded in `pickSmartLine`) and is never cut off. Only the
 * medal line is announced (`role="status"`: it appears because something just happened); the others are plain text.
 * While the line is being worked out its place is kept at the same height as a line, so the box does not jump when it appears
 * (nor between a line with a button and one without).
 */
export function SmartLineRow({ compact, ...sources }: SmartLineSources & { compact: boolean }) {
  const line = useSmartLine(sources);
  return line ? <Line line={line} compact={compact} /> : <div data-testid="smart-line-space" aria-hidden className={ROW_MIN_H} />;
}

function Line({ line, compact }: { line: SmartLine; compact: boolean }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const showNew = useNewCase((s) => s.show);
  const text = useSmartText(line);
  const Icon = ICONS[line.id];
  const run = (a: SmartAction) => {
    if (a.kind === 'new-case') showNew();
    else if (a.kind === 'open-case') nav(`/cases/${a.caseId}`);
    else openInviteDialog();
  };
  return (
    <div data-testid="smart-line" data-smart={line.id} role={line.id === 'medal' ? 'status' : undefined} className={cx('flex items-center gap-2', ROW_MIN_H, compact ? 'text-[13px]' : 'text-[13.5px]')}>
      <Icon className="size-4 shrink-0" aria-hidden />
      <p dir="auto" className="min-w-0 flex-1 break-words font-medium leading-snug">
        {text}
      </p>
      {line.action && (
        <HeroAction testId="smart-action" onClick={() => run(line.action!)}>
          {t(line.action.labelKey)}
        </HeroAction>
      )}
    </div>
  );
}
