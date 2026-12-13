import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch } from '@/ui/primitives';
import { Row, Rows, Section } from '@/features/sync/syncParts';
import { notesDeviceOff, setNotesDeviceOff } from './appRuntime';
import { NOTES_SKIPS, useNotes } from './store';

/**
 * The "Small changes" block of the Sync details screen: whether change notes work on this device and why not, how many notes were made, sent, received and written, how the last changes
 * from the other devices ARRIVED (by note, or by the whole case through the instant mirror or Google Drive, each with its time, so the two ways can be compared on real devices), the
 * catch-up from Google Drive, and the emergency switch of this device. Counts, reasons and times only: never a case, a code or a name.
 */
export function NotesSection({ ms, num, ago }: { ms: (v: number) => string; num: (n: number) => string; ago: (at: number | null) => string }) {
  const { t } = useTranslation();
  const notes = useNotes();
  const [off, setOff] = useState(notesDeviceOff());
  useEffect(() => setOff(notesDeviceOff()), [notes.state]);
  const s = notes.stats;
  const skips = NOTES_SKIPS.filter((k) => s.skipped[k] > 0);
  const state = off ? 'deviceOff' : notes.state;
  return (
    <Section title={t('live.notes.title')} hint={t('live.notes.hint')}>
      <Rows>
        <Row label={t('live.notes.label')} value={t(`live.notes.states.${state}`)} warn={state === 'noKey' || state === 'oldServer'} />
        <Row label={t('live.notes.stats')} value={t('live.notes.statsValue', { made: num(s.made), sent: num(s.sent), received: num(s.received), applied: num(s.applied) })} />
        <Row label={t('live.notes.checked')} value={t('live.notes.checkedValue', { ok: num(s.checked - s.mismatches), bad: num(s.mismatches), unchecked: num(s.unchecked) })} warn={s.mismatches > 0} />
        <Row label={t('live.notes.fallbacks')} value={num(s.fallbacks)} warn={s.fallbacks > 0} />
        <Row label={t('live.notes.gaps')} value={num(s.gaps)} />
        <Row label={t('live.notes.waiting')} value={t('live.notes.waitingValue', { line: num(notes.waiting.line), drive: num(notes.waiting.drive) })} />
        <Row
          label={t('live.notes.catchUp')}
          value={notes.lastCatchUp ? t('live.notes.catchUpValue', { changes: num(notes.lastCatchUp.changes), when: ago(notes.lastCatchUp.at) }) : t('syncDetails.never')}
        />
        <Row label={t('live.notes.catchUpFiles')} value={t('live.notes.catchUpStats', { looks: num(s.catchUps), read: num(s.segmentsRead), written: num(s.segmentsWritten) })} />
        <Row
          label={t('live.notes.arrivals')}
          value={
            notes.arrivals.length === 0 ? (
              t('live.notes.arrivalsNone')
            ) : (
              <ul className="flex flex-col items-end gap-0.5" data-notes-arrivals>
                {notes.arrivals.map((a, i) => (
                  <li key={`${a.at}-${i}`} data-how={a.how}>
                    {t('live.notes.arrival', { time: ms(a.afterMs), how: t(`live.notes.how.${a.how}`) })}
                  </li>
                ))}
              </ul>
            )
          }
        />
        <Row
          label={t('live.notes.notWritten')}
          value={
            skips.length === 0 ? (
              t('live.notes.notWrittenNone')
            ) : (
              <ul className="flex flex-col items-end gap-0.5">
                {skips.map((k) => (
                  <li key={k} data-skip={k}>
                    {t(`live.notes.skips.${k}`)}: {num(s.skipped[k])}
                  </li>
                ))}
              </ul>
            )
          }
        />
      </Rows>
      <div className="mt-3 flex flex-col gap-1">
        <Switch
          id="notes-device-switch"
          checked={!off}
          label={t('live.notes.deviceSwitch')}
          onChange={(on) => {
            setOff(!on);
            void setNotesDeviceOff(!on);
          }}
        />
        <p className="text-[12.5px] leading-snug text-ink-3">{t('live.notes.deviceSwitchHint')}</p>
      </div>
    </Section>
  );
}
