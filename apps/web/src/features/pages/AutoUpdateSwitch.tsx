import { useTranslation } from 'react-i18next';
import { Switch } from '@/ui/primitives';
import { useAutoTrouble } from './trouble';
import { useAutoPhase } from './autoStatus';
import { SentTick, liveProblem, livePiece } from './AutoLive';
import { lastUpdatedText } from './lastUpdated';

export { lastUpdatedText };

/**
 * "Keep this page up to date by itself": one switch for the patient page and one for the shared case (the same look, the same words about how it works). Under the switch, a plain line says what
 * is true right now: "Updates by itself · last updated 10:42" when it is on, and while the updater works the live truth ("sending in 12 s…", "sending…", "sent 10:43"), or why it cannot (offline, a face
 * photo to confirm...); what to do instead when it is off, and, if the last tries failed, that the dentist's tap is needed.
 */
export function AutoUpdateSwitch({
  kind,
  caseId,
  id,
  checked,
  onChange,
  lastAt,
  disabled,
}: {
  kind: 'patient' | 'share';
  caseId: string;
  id: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  /** When the page was last made or replaced (ms); left out when unknown. */
  lastAt?: number;
  disabled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const trouble = useAutoTrouble((s) => s[kind].has(caseId));
  const live = useAutoPhase(kind, caseId);
  // (a "sent" from before the page was last made or replaced by hand is old news)
  const phase = live.phase === 'sent' && lastAt !== undefined && live.at < lastAt - 2000 ? ({ phase: 'idle' } as const) : live;
  const base = kind === 'patient' ? 'patientPage.auto' : 'share.auto';
  const piece = checked ? livePiece(t, base, phase, i18n.language) : null;
  const problem = checked ? liveProblem(t, base, phase) : null;
  return (
    <div className="flex flex-col gap-1" data-testid={`${kind}-auto`} data-auto={checked ? 'on' : 'off'}>
      <Switch id={id} checked={checked} onChange={onChange} label={t(`${base}.label`)} disabled={disabled} />
      <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3" data-testid={`${kind}-auto-status`} data-phase={checked ? phase.phase : 'off'} aria-live="polite">
        {!checked ? (
          t(`${base}.off`)
        ) : problem ? (
          problem
        ) : piece ? (
          <>
            {t(`${base}.live.by`, { what: piece })}
            {phase.phase === 'sent' && (
              <>
                {' '}
                <SentTick />
              </>
            )}
          </>
        ) : lastAt ? (
          t(`${base}.onAt`, { when: lastUpdatedText(i18n.language, lastAt) })
        ) : (
          t(`${base}.on`)
        )}
      </p>
      {checked && <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t(`${base}.how`)}</p>}
      {checked && trouble && (
        <p className="ms-[52px] text-[12.5px] leading-snug text-warn" role="status" data-testid={`${kind}-auto-trouble`}>
          {t(`${base}.trouble`)}
        </p>
      )}
    </div>
  );
}
