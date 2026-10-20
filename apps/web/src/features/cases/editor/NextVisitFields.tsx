import { useTranslation } from 'react-i18next';
import { Input } from '@/ui/primitives';
import { joinVisit, visitDate, visitTime } from '../journey';
import { changeNextVisit } from './journeyActions';

/**
 * The next visit's date AND (optional) time: the two boxes of the journey step and of the patient page dialog, written as ONE value (`2026-11-17` or `2026-11-17T16:30`). A time needs a date first;
 * clearing the date clears both, and clearing only the time keeps the date. The patient page shows the time ("Tuesday 17 November, 4:30 pm") and offers it to the phone's calendar.
 */
export function NextVisitFields({ value, dateId, timeId }: { value: string | null; dateId: string; timeId: string }) {
  const { t } = useTranslation();
  const date = visitDate(value) ?? '';
  const time = visitTime(value) ?? '';
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="w-44">
        <Input id={dateId} type="date" value={date} onChange={(e) => changeNextVisit(e.target.value ? joinVisit(e.target.value, time) : null)} />
      </div>
      <div className="flex flex-col gap-1">
        <span className="sr-only">
          <label htmlFor={timeId}>{t('patientPage.nextVisitTime')}</label>
        </span>
        <div className="w-32">
          <Input id={timeId} type="time" value={time} disabled={!date} aria-label={t('patientPage.nextVisitTime')} onChange={(e) => changeNextVisit(joinVisit(date, e.target.value || null))} />
        </div>
      </div>
    </div>
  );
}
