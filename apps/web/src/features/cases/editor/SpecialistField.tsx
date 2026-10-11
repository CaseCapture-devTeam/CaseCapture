import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, Check, Loader2, MessageCircle, Users, X } from 'lucide-react';
import type { DentistMatch } from '@casecapture/shared';
import { publicOrigin } from '@/app/publicAddress';
import type { StageSpecialist } from '@/domain/types';
import { Badge, cx, inputCls } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { whatsappShareUrl } from '@/features/referral/logic';
import { sendStageNotice } from '@/features/specialist/api';
import { useDentistSearch } from '@/features/specialist/useDentistSearch';
import { colleagueGovernorateName, colleagueSpecialtyName, initialsOf, plainName } from '@/features/specialist/names';
import { OWNER_MAX } from '../journey';

/**
 * The "Specialist" field of a journey stage: who does this stage. It starts as the plain text box the "Owner" field always was (typed text is
 * printed as "with Dr ..." in the files and on the patient page). While the dentist types, colleagues who are on CaseCapture and can be found are
 * offered below (an ARIA combobox: arrow keys, Enter, Escape); picking one shows their name as a chip with a clear button. Offline, signed out,
 * an error or nobody found all leave it as plain text, quietly.
 *
 * Nothing is sent to anybody until a button is tapped: the few letters typed are looked up; "Invite" (a typed name) only opens the dentist's own
 * WhatsApp with a ready line; "Notify" (a picked colleague) sends one in-app notice carrying only the dentist's name and the stage's TITLE (never a
 * patient, a case id or a note). Once sent, the button reads "Notified" (kept on the stage as `specialist.notifiedAt`).
 */

export interface SpecialistFieldProps {
  /** The text printed for the stage (`owner`): what is typed, or the name of the picked colleague. */
  owner: string;
  /** The colleague picked from the platform, if any. */
  specialist: StageSpecialist | null;
  /** The stage's name, used in the invite line. */
  stageTitle: string;
  /** Text was typed (this also ends a pick). */
  onType: (text: string) => void;
  /** A colleague was picked from the list. */
  onPick: (match: DentistMatch) => void;
  /** The chip's clear button: the stage is the dentist's own again. */
  onClear: () => void;
  /** The invite line was opened on WhatsApp for this typed name. */
  onInvite?: () => void;
  /** "Notify" worked for this picked colleague: `sent` is false when they had already been notified today (nothing new was sent). */
  onNotified?: (info: { userId: string; at: number; sent: boolean }) => void;
  /** Team cases are on: "Share the case" for this picked colleague (opens the sharing dialog for them). Left out = no such button. */
  onShare?: (specialist: StageSpecialist) => void;
  /** The dentist's name for the invite line ("Dr {{me}} named you ..."). */
  me: string;
  lang: 'en' | 'ar';
}

const pill = 'inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[13px] font-bold text-accent-text';

export function SpecialistField({ owner, specialist, stageTitle, onType, onPick, onClear, onInvite, onNotified, onShare, me, lang }: SpecialistFieldProps) {
  const { t } = useTranslation();
  const id = useId();
  const inputId = `${id}-input`;
  const listId = `${id}-list`;
  const labelId = `${id}-label`;
  const helpId = `${id}-help`;
  const notifyHintId = `${id}-notify-hint`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [notifying, setNotifying] = useState(false);
  const signedIn = useSession((s) => s.status === 'signedIn');
  const sessionOnline = useSession((s) => s.online);
  const online = signedIn && sessionOnline && (typeof navigator === 'undefined' || navigator.onLine !== false);

  const typed = owner.trim();
  const search = useDentistSearch(specialist ? '' : owner);
  const matches = search.status === 'ready' ? search.items : [];
  const loading = search.status === 'loading';
  // Offline, an error and "nobody" keep the field plain: no list at all, only a quiet line for screen readers.
  const showList = open && !specialist && typed.length >= 2 && (loading || matches.length > 0);
  // Option 0 is "use what I typed"; the colleagues follow.
  const optionCount = 1 + matches.length;
  const optionId = (i: number) => `${listId}-opt-${i}`;

  const status = ((): string => {
    if (specialist) return specialist.notifiedAt ? t('journey.specialist.notifiedLabel', { name: specialist.name }) : '';
    if (typed.length < 2) return '';
    if (search.status === 'offline') return t('journey.specialist.offline');
    if (search.status === 'error') return t('journey.specialist.failed');
    if (search.status === 'loading') return t('journey.specialist.searching');
    if (search.status === 'ready') return matches.length ? t('journey.specialist.results', { count: matches.length }) : t('journey.specialist.none');
    return '';
  })();

  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const pick = (m: DentistMatch) => {
    close();
    onPick(m);
  };
  const choose = (i: number) => {
    if (i <= 0) close();
    else {
      const m = matches[i - 1];
      if (m) pick(m);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (typed.length < 2 || (!loading && matches.length === 0)) return;
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(e.key === 'ArrowDown' ? 0 : optionCount - 1);
        return;
      }
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => (a < 0 ? (step === 1 ? 0 : optionCount - 1) : (a + step + optionCount) % optionCount));
    } else if (e.key === 'Enter') {
      // Never submits anything: it picks the highlighted option, or just settles the typed name.
      if (showList && active >= 0) {
        e.preventDefault();
        choose(active);
      } else if (open) {
        e.preventDefault();
        close();
      }
    } else if (e.key === 'Escape') {
      if (showList) {
        // Close the list only (not a dialog around the field).
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }
  };

  const specialtyLine = (s: { specialty?: string | null; governorate?: string | null }) =>
    [colleagueSpecialtyName(s.specialty, lang), colleagueGovernorateName(s.governorate)].filter(Boolean).join(' · ');

  const notify = async () => {
    if (!specialist || notifying || !online) return;
    const target = specialist;
    setNotifying(true);
    try {
      const sent = await sendStageNotice(target.userId, stageTitle.trim() || t('journey.specialist.stageFallback'));
      onNotified?.({ userId: target.userId, at: Date.now(), sent });
    } catch (e) {
      const name = target.name;
      const code = isApiError(e) ? e.code : '';
      toast(
        code === 'dentist_not_found'
          ? t('journey.specialist.notifyNotFound', { name })
          : code === 'stage_notice_limit'
            ? t('journey.specialist.notifyLimit')
            : code === 'rate_limited'
              ? t('journey.specialist.notifyBusy')
              : t('journey.specialist.notifyFailed', { name }),
        { tone: 'error' },
      );
    } finally {
      setNotifying(false);
    }
  };

  const inviteHref = whatsappShareUrl(
    t('journey.specialist.inviteMessage', {
      me: plainName(me),
      stage: stageTitle.trim() || t('journey.specialist.stageFallback'),
      origin: publicOrigin(),
      lng: lang,
      interpolation: { escapeValue: false },
    }),
  );

  return (
    <div className="mb-3 flex flex-col gap-1.5">
      {specialist ? (
        <>
          <span id={labelId} className="text-[12px] font-semibold text-ink-3">
            {t('journey.owner')}
          </span>
          <div className="flex flex-wrap items-start gap-2">
            <div role="group" aria-labelledby={labelId} aria-describedby={helpId} data-specialist-chip className="flex min-h-11 min-w-[12rem] flex-1 items-center gap-2.5 rounded-[10px] border border-accent/40 bg-accent-soft/40 ps-1.5 pe-1">
              <span aria-hidden className={pill}>
                {initialsOf(specialist.name)}
              </span>
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="truncate text-[14px] font-semibold text-ink">{specialist.name}</span>
                <span className="truncate text-[12px] text-ink-3">{[specialtyLine(specialist), t('journey.specialist.onPlatform')].filter(Boolean).join(' · ')}</span>
              </span>
              <button
                type="button"
                aria-label={t('journey.specialist.clear', { name: specialist.name })}
                onClick={() => {
                  onClear();
                  // The plain box comes back; the dentist can type straight away.
                  requestAnimationFrame(() => inputRef.current?.focus());
                }}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/30"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            {specialist.notifiedAt ? (
              <span data-notified className="inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap px-2 text-[13px] font-semibold text-ink-3">
                <Check className="size-4 text-ok" aria-hidden />
                {t('journey.specialist.notified')}
              </span>
            ) : (
              <button
                type="button"
                data-notify
                disabled={!online || notifying}
                aria-busy={notifying}
                aria-label={t('journey.specialist.notifyLabel', { name: specialist.name })}
                aria-describedby={online ? undefined : notifyHintId}
                onClick={notify}
                className="inline-flex h-11 shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-line bg-surface px-4 text-sm font-semibold text-ink transition-[background-color,border-color,color] duration-150 ease-out hover:border-line-strong hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/30 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-line disabled:hover:bg-surface"
              >
                {notifying ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Bell className="size-4" aria-hidden />}
                {t('journey.specialist.notify')}
              </button>
            )}
          </div>
          {onShare && (
            <div>
              <button
                type="button"
                data-share-case
                aria-label={t('team.specialist.shareHint', { name: specialist.name })}
                onClick={() => onShare(specialist)}
                className="inline-flex h-11 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-line bg-surface px-4 text-sm font-semibold text-ink transition-[background-color,border-color,color] duration-150 ease-out hover:border-line-strong hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/30"
              >
                <Users className="size-4" aria-hidden />
                {t('team.specialist.share')}
              </button>
            </div>
          )}
          {!online && !specialist.notifiedAt && (
            <p id={notifyHintId} className="text-[12.5px] leading-snug text-ink-3">
              {t('journey.specialist.notifyOffline', { name: specialist.name })}
            </p>
          )}
        </>
      ) : (
        <>
          <label htmlFor={inputId} className="text-[12px] font-semibold text-ink-3">
            {t('journey.owner')}
          </label>
          <div className="flex flex-wrap items-start gap-2">
            <div className="relative min-w-[12rem] flex-1">
              <input
                ref={inputRef}
                id={inputId}
                type="text"
                value={owner}
                maxLength={OWNER_MAX}
                placeholder={t('journey.ownerPh')}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                role="combobox"
                aria-expanded={showList}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
                aria-describedby={helpId}
                className={cx(inputCls, 'h-11')}
                onChange={(e) => {
                  onType(e.target.value);
                  setOpen(true);
                  setActive(-1);
                }}
                onFocus={() => setOpen(true)}
                onBlur={close}
                onKeyDown={onKeyDown}
              />
              {showList && (
                <ul id={listId} role="listbox" aria-label={t('journey.specialist.listLabel')} className="absolute inset-x-0 top-full z-[var(--z-popover)] mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-lg">
                  <li
                    id={optionId(0)}
                    role="option"
                    aria-selected={active === 0}
                    data-option="typed"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(0);
                    }}
                    onMouseEnter={() => setActive(0)}
                    className={cx('flex min-h-11 cursor-pointer items-center rounded-lg px-3 py-2 text-[14px]', active === 0 ? 'bg-surface-2 text-ink' : 'text-ink-2')}
                  >
                    <span className="min-w-0 truncate">{t('journey.specialist.useTyped', { text: typed })}</span>
                  </li>
                  {matches.map((m, i) => {
                    const line = specialtyLine(m);
                    return (
                      <li
                        key={m.id}
                        id={optionId(i + 1)}
                        role="option"
                        aria-selected={active === i + 1}
                        data-option="colleague"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          pick(m);
                        }}
                        onMouseEnter={() => setActive(i + 1)}
                        className={cx('flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5', active === i + 1 ? 'bg-surface-2' : '')}
                      >
                        <span aria-hidden className={pill}>
                          {initialsOf(m.name)}
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col leading-tight">
                          <span className="truncate text-[14px] font-semibold text-ink">{m.name}</span>
                          {line && <span className="truncate text-[12px] text-ink-3">{line}</span>}
                        </span>
                        <Badge tone="accent" className="shrink-0">
                          {t('journey.specialist.onPlatform')}
                        </Badge>
                      </li>
                    );
                  })}
                  {loading && (
                    <li role="presentation" className="flex min-h-11 items-center gap-2 px-3 text-[13px] text-ink-3">
                      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                      {t('journey.specialist.searching')}
                    </li>
                  )}
                </ul>
              )}
            </div>
            {typed && (
              <a
                href={inviteHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('journey.specialist.inviteLabel', { name: typed })}
                data-invite
                onClick={() => onInvite?.()}
                className="inline-flex h-11 shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-line bg-surface px-4 text-sm font-semibold text-ink transition-[background-color,border-color,color] duration-150 ease-out hover:border-line-strong hover:bg-surface-2"
              >
                <MessageCircle className="size-4" aria-hidden />
                {t('journey.specialist.invite')}
              </a>
            )}
          </div>
        </>
      )}
      <p id={helpId} className="text-[12.5px] leading-snug text-ink-3">
        {specialist ? t('journey.specialist.pickedHelp', { name: specialist.name }) : t('journey.ownerHelp')}
      </p>
      <div className="sr-only" role="status" aria-live="polite">
        {status}
      </div>
    </div>
  );
}
