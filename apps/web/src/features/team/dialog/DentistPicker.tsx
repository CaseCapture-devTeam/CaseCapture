import { useId, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { DENTIST_SEARCH_MIN, type DentistMatch } from '@casecapture/shared';
import { Badge, cx, inputCls } from '@/ui/primitives';
import { colleagueGovernorateName, colleagueSpecialtyName, initialsOf } from '@/features/specialist/names';
import { useDentistSearch } from '@/features/specialist/useDentistSearch';

const pill = 'inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[13px] font-bold text-accent-text';

/**
 * The search box of "Invite a dentist on CaseCapture": a few letters of a name, and the dentists who can be found (initials, name, specialty and
 * governorate, the same look as the Specialist field's list) appear right under it. An ARIA combobox: arrow keys, Enter, Escape. Only the letters typed
 * go up (never a case, a patient or a note). Offline, a failed search and "nobody" each say so in words.
 */
export function DentistPicker({ onPick, disabled }: { onPick: (m: DentistMatch) => void; disabled?: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const id = useId();
  const [text, setText] = useState('');
  const [active, setActive] = useState(-1);
  const search = useDentistSearch(text);
  const typed = text.trim();
  const items = search.status === 'ready' ? search.items : [];
  const busy = search.status === 'waiting' || search.status === 'loading';
  const optionId = (i: number) => `${id}-opt-${i}`;
  const listId = `${id}-list`;

  const line = (m: DentistMatch) => [colleagueSpecialtyName(m.specialty, lang), colleagueGovernorateName(m.governorate)].filter(Boolean).join(' · ');
  const say = ((): string => {
    if (typed.length < DENTIST_SEARCH_MIN) return t('team.dialog.findHint');
    if (search.status === 'offline') return t('team.dialog.findOffline');
    if (search.status === 'error') return t('team.dialog.findFailed');
    if (busy) return t('team.dialog.findSearching');
    if (search.status === 'ready') return items.length ? t('team.dialog.findResults', { count: items.length }) : t('team.dialog.findNone');
    return '';
  })();

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => (a < 0 ? (step === 1 ? 0 : items.length - 1) : (a + step + items.length) % items.length));
    } else if (e.key === 'Enter') {
      // Never submits anything: it picks the highlighted dentist.
      e.preventDefault();
      const m = items[active];
      if (m) onPick(m);
    } else if (e.key === 'Escape' && text) {
      // Clears the search first (a dialog around the box stays open).
      e.preventDefault();
      e.stopPropagation();
      setText('');
      setActive(-1);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-input`} className="text-[13px] font-semibold text-ink-2">
        {t('team.dialog.findLabel')}
      </label>
      <input
        id={`${id}-input`}
        type="text"
        value={text}
        disabled={disabled}
        maxLength={60}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={items.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 && items[active] ? optionId(active) : undefined}
        aria-describedby={`${id}-say`}
        data-testid="team-find"
        className={cx(inputCls, 'h-11')}
        onChange={(e) => {
          setText(e.target.value);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
      />
      <p id={`${id}-say`} role="status" aria-live="polite" className="flex items-center gap-2 text-[12.5px] leading-snug text-ink-3" data-testid="team-find-say">
        {busy && <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />}
        {say}
      </p>
      {items.length > 0 && (
        <ul id={listId} role="listbox" aria-label={t('team.dialog.findListLabel')} className="flex flex-col rounded-xl border border-line bg-surface p-1" data-testid="team-find-list">
          {items.map((m, i) => {
            const sub = line(m);
            return (
              <li
                key={m.id}
                id={optionId(i)}
                role="option"
                aria-selected={active === i}
                data-dentist={m.id}
                tabIndex={-1}
                onClick={() => onPick(m)}
                onMouseEnter={() => setActive(i)}
                className={cx('flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5', active === i ? 'bg-surface-2' : 'hover:bg-surface-2')}
              >
                <span aria-hidden className={pill}>
                  {initialsOf(m.name)}
                </span>
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="truncate text-[14px] font-semibold text-ink">{m.name}</span>
                  {sub && <span className="truncate text-[12px] text-ink-3">{sub}</span>}
                </span>
                <Badge tone="accent" className="shrink-0">
                  {t('team.dialog.onPlatform')}
                </Badge>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export { pill as dentistPill };
