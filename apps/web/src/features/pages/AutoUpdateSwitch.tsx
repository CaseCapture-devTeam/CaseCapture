import { useTranslation } from 'react-i18next';
import { Switch } from '@/ui/primitives';
import { useAutoTrouble } from './trouble';

/** "10:42" today, "3 Oct, 10:42" another day, in the language in use. */
export function lastUpdatedText(lang: string, at: number, now = Date.now()): string {
  const d = new Date(at);
  const today = new Date(now);
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  return sameDay ? d.toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleString(lang, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/**
 * "Keep this page up to date by itself": one switch for the patient page and one for the shared case (the same look, the same words about how it works). Under the switch, a plain line says what
 * is true right now: "Updates by itself · last updated 10:42" when it is on (with how it works and what it needs), what to do instead when it is off, and, if the last tries failed, that the dentist's tap is needed.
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
  const base = kind === 'patient' ? 'patientPage.auto' : 'share.auto';
  return (
    <div className="flex flex-col gap-1" data-testid={`${kind}-auto`} data-auto={checked ? 'on' : 'off'}>
      <Switch id={id} checked={checked} onChange={onChange} label={t(`${base}.label`)} disabled={disabled} />
      <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3" data-testid={`${kind}-auto-status`}>
        {checked ? (lastAt ? t(`${base}.onAt`, { when: lastUpdatedText(i18n.language, lastAt) }) : t(`${base}.on`)) : t(`${base}.off`)}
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
