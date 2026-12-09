import { formatDateOnly } from '@casecapture/shared';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Check, Clock, Frown, MessageCircle, Phone, Smile, Star, Undo2 } from 'lucide-react';
import { getSpecialty } from '@/app/stores';
import { chatDigits, whatsappChatUrl } from '@/features/referral/logic';
import { useRelativeTime } from '@/lib/hooks';
import { Button, Card, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { matchesFilter, usePatientAnswers, type AnswerFilter, type AnswerView } from './answers';

/**
 * "Patients' answers": the top of the Cases page. What patients tapped on their own pages (Please call me, some pain, a confirmed visit, a star rating with a private note), the urgent ones first,
 * each with a one-tap "Reply on WhatsApp". The answers are opened on this device; our server cannot read them.
 */

const PAGE_SIZE = 6;
const FILTERS: AnswerFilter[] = ['all', 'call', 'visits', 'ratings'];

const T = 'patientRetention.answers.';

/** `2026-11-17` as "Tuesday 17 November" in the dentist's language (Western digits), or null when it is not a date. */
export function visitDateLabel(ref: string | undefined, lang: string): string | null {
  // a date with no zone: printed exactly as picked, it can never move to another day
  return formatDateOnly(ref, lang, { weekday: 'long', day: 'numeric', month: 'long' }, true) || null;
}

function Chip({ tone, icon, children }: { tone: 'danger' | 'warn' | 'ok' | 'accent'; icon: ReactNode; children: ReactNode }) {
  const tones = { danger: 'bg-danger text-on-danger', warn: 'bg-warn-soft text-warn', ok: 'bg-ok-soft text-ok', accent: 'bg-accent-soft text-accent-text' };
  return (
    <span className={cx('inline-flex min-w-0 max-w-full items-start gap-1.5 rounded-2xl px-2.5 py-1 text-[13px] font-semibold leading-snug [&>svg]:mt-0.5 [&>svg]:size-3.5 [&>svg]:shrink-0', tones[tone])}>
      {icon}
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </span>
  );
}

function AnswerChip({ r }: { r: AnswerView }) {
  const { t } = useTranslation();
  if (r.kind === 'feel') {
    if (r.value === 'call') return <Chip tone="danger" icon={<Phone aria-hidden />}>{t(`${T}chip.call`)}</Chip>;
    if (r.value === 'pain') return <Chip tone="warn" icon={<Frown aria-hidden />}>{t(`${T}chip.pain`)}</Chip>;
    return <Chip tone="ok" icon={<Smile aria-hidden />}>{t(`${T}chip.fine`)}</Chip>;
  }
  if (r.kind === 'confirm') return <Chip tone="ok" icon={<Check aria-hidden />}>{t(`${T}chip.confirm`)}</Chip>;
  if (r.kind === 'other_time') return <Chip tone="accent" icon={<Clock aria-hidden />}>{t(`${T}chip.otherTime`, { choice: t(`${T}chip.choice.${r.value}`) })}</Chip>;
  if (r.kind === 'late') return <Chip tone="accent" icon={<Clock aria-hidden />}>{t(`${T}chip.late`)}</Chip>;
  const stars = r.rating ?? 0;
  const parts = [t(`${T}chip.stars`, { n: stars })];
  if (r.sentToReview) parts.push(t(`${T}chip.sentToGoogle`));
  if (r.note) parts.push(t(`${T}chip.privateNote`, { note: r.note }));
  return (
    <Chip tone={stars >= 4 ? 'ok' : 'danger'} icon={<Star aria-hidden />}>
      {parts.join(' · ')}
    </Chip>
  );
}

function questionLine(r: AnswerView, t: (k: string, o?: Record<string, unknown>) => string, lang: string): string {
  if (r.kind === 'feel') {
    const day = r.ref && /^d\d{1,2}$/.test(r.ref) ? r.ref.slice(1) : null;
    return day ? t(`${T}q.feelDay`, { day }) : t(`${T}q.feel`);
  }
  if (r.kind === 'rating') return r.visit !== null ? t(`${T}q.ratingVisit`, { n: r.visit }) : t(`${T}q.rating`);
  if (r.kind === 'late') return t(`${T}q.late`);
  const date = visitDateLabel(r.ref, lang);
  return date ? t(`${T}q.visitOn`, { date }) : t(`${T}q.visit`);
}

/** The words the WhatsApp chat opens with, by kind (in the dentist's language). */
function replyText(r: AnswerView, t: (k: string, o?: Record<string, unknown>) => string): string {
  const name = r.firstName;
  if (r.kind === 'feel') return t(`${T}msg.${r.value === 'call' ? 'call' : r.value === 'pain' ? 'pain' : 'fine'}`, { name });
  if (r.kind === 'confirm') return t(`${T}msg.confirm`, { name });
  if (r.kind === 'other_time') return t(`${T}msg.otherTime`, { name });
  if (r.kind === 'late') return t(`${T}msg.late`, { name });
  return t(`${T}msg.${(r.rating ?? 0) >= 4 ? 'thanks' : 'sorry'}`, { name });
}

const actionBase =
  'inline-flex h-10 max-w-full select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] px-4 text-sm font-semibold transition-[background-color,border-color,filter] duration-150 pointer-coarse:h-11';

/** One answer with its one-tap reply. `compact` (inside a case) leaves out the specialty and the link back to the case. */
export function AnswerRow({ r, onDone, compact = false }: { r: AnswerView; onDone: (r: AnswerView) => void; compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const ago = useRelativeTime();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const sp = getSpecialty(r.specialtyId);
  const specialty = lang === 'ar' ? sp.nameAr : sp.name;
  const digits = chatDigits(r.patientPhone);
  const urgent = r.group === 'call';
  // The early warning (a low rating or some pain) is looked after like a call: warm row, "Call on WhatsApp".
  const attention = urgent || r.low;
  const initials = (r.patient.replace(/\./g, '').split(/\s+/).map((w) => [...w][0] ?? '').join('').slice(0, 2) || '?').toUpperCase();
  const wa = digits ? whatsappChatUrl(replyText(r, t), r.patientPhone) : null;
  const label = attention ? t(`${T}callOn`) : r.group === 'rating' && (r.rating ?? 0) >= 4 ? t(`${T}thank`) : t(`${T}reply`);
  const time = ago(r.createdAt);
  return (
    // The row answers to the width of the box it sits in (a container query), never to the screen: a 440 px dialog on a desktop must lay out like a phone, a wide Cases card like a row.
    <li data-testid="answer-row" data-group={r.group} data-handled={r.handled || undefined} className={cx('@container rounded-xl px-3 py-3.5', urgent && !r.handled && 'bg-danger-soft/60', r.low && !urgent && !r.handled && 'bg-warn-soft/60', r.handled && 'opacity-65')}>
      <div className="flex flex-col gap-3 @3xl:flex-row @3xl:items-center @3xl:gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span aria-hidden className={cx('grid size-11 shrink-0 place-items-center rounded-full text-[14px] font-bold', urgent ? 'bg-surface text-danger' : 'bg-accent-soft text-accent-text')}>
            {initials}
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[15px] font-bold text-ink [overflow-wrap:anywhere]">
              <span className="min-w-0">{r.patient || t('editor.untitled')}</span>
              {!compact && <span className="min-w-0 text-[13px] font-normal text-ink-3">{specialty}</span>}
            </p>
            <p className="mt-0.5 text-[13.5px] leading-snug text-ink-2">{questionLine(r, t, lang)}</p>
            <div className="mt-1.5 flex min-w-0">
              <AnswerChip r={r} />
            </div>
            <p className="mt-1.5 text-[12.5px] text-ink-3 @3xl:hidden">{time}</p>
          </div>
        </div>
        <p className="hidden shrink-0 whitespace-nowrap text-[12.5px] text-ink-3 @3xl:block">{time}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-2 @3xl:shrink-0 @3xl:flex-nowrap">
          {wa ? (
            <a href={wa} target="_blank" rel="noopener noreferrer" className={cx(actionBase, 'whitespace-nowrap bg-ok text-surface hover:brightness-110')}>
              <MessageCircle className="size-4 shrink-0" aria-hidden />
              {label}
            </a>
          ) : (
            <Link to={`/cases/${r.caseId}`} className="inline-flex min-h-11 min-w-0 items-center text-[12.5px] font-medium leading-snug text-accent-text underline-offset-2 hover:underline">
              {t(`${T}noPhone`)}
            </Link>
          )}
          {!compact && (
            <Link to={`/cases/${r.caseId}`} className={cx(actionBase, 'whitespace-nowrap border border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2')}>
              <ArrowUpRight className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden />
              {t(`${T}openCase`)}
            </Link>
          )}
          <Button size="sm" variant="ghost" icon={r.handled ? <Undo2 className="size-4" /> : <Check className="size-4" />} onClick={() => onDone(r)}>
            {r.handled ? t(`${T}undo`) : t(`${T}done`)}
          </Button>
        </div>
      </div>
    </li>
  );
}

function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none', className)} />;
}

export function PatientAnswers() {
  const { t } = useTranslation();
  const { rows, status, everHadAny, refresh, setHandled } = usePatientAnswers();
  const [filter, setFilter] = useState<AnswerFilter>('all');
  const [showHandled, setShowHandled] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  useEffect(() => setLimit(PAGE_SIZE), [filter, showHandled]);

  const open = useMemo(() => (showHandled ? rows : rows.filter((r) => !r.handled)), [rows, showHandled]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f, open.filter((r) => matchesFilter(r, f)).length])) as Record<AnswerFilter, number>, [open]);
  const needCall = useMemo(() => rows.filter((r) => r.group === 'call' && !r.handled).length, [rows]);
  const handledCount = rows.length - rows.filter((r) => !r.handled).length;
  const shown = open.filter((r) => matchesFilter(r, filter));

  const done = (r: AnswerView) => {
    void setHandled(r.ids, !r.handled).then((ok) => {
      if (!ok) toast(t(`${T}doneFailed`), { tone: 'error' });
    });
  };

  if (rows.length === 0) {
    if (!everHadAny) return null;
    if (status === 'error') {
      return (
        <Card as="section" aria-label={t(`${T}title`)} className="mt-5 flex flex-wrap items-center gap-3 p-4" data-testid="patient-answers">
          <p role="alert" className="min-w-0 flex-1 text-[13.5px] font-medium text-ink-2">
            {t(`${T}error`)}
          </p>
          <Button size="sm" onClick={() => void refresh()}>
            {t(`${T}retry`)}
          </Button>
        </Card>
      );
    }
    if (status === 'ready') return null;
    return (
      <Card as="section" aria-label={t(`${T}title`)} aria-busy className="mt-5 p-4 sm:p-5" data-testid="patient-answers">
        <span className="sr-only" role="status">
          {t(`${T}loading`)}
        </span>
        <Skeleton className="h-6 w-48" />
        <Skeleton className="mt-4 h-16" />
        <Skeleton className="mt-2 h-16" />
      </Card>
    );
  }

  const body = (
    <>
      <div role="group" aria-label={t(`${T}filters`)} className="mt-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => {
          const on = filter === f;
          return (
            <button
              key={f}
              type="button"
              aria-pressed={on}
              data-filter={f}
              onClick={() => setFilter(f)}
              className={cx(
                'inline-flex h-10 items-center gap-2 rounded-full px-4 text-[13.5px] font-semibold transition-colors duration-150 pointer-coarse:h-11',
                on ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-2 hover:text-ink',
              )}
            >
              {t(`${T}filter.${f}`)}
              <span className={cx('grid min-w-5 place-items-center rounded-full px-1.5 text-[11.5px] font-bold tabular-nums', on ? 'bg-surface text-accent-text' : 'bg-surface text-ink-2')}>{counts[f]}</span>
            </button>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <p role="status" className="mt-4 rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] font-medium text-ink-2">
          {t(`${T}allDone`)}
        </p>
      ) : (
        <ul aria-label={t(`${T}list`)} className="mt-3 divide-y divide-line">
          {shown.slice(0, limit).map((r) => (
            <AnswerRow key={r.id} r={r} onDone={done} />
          ))}
        </ul>
      )}

      {shown.length > limit && (
        <div className="mt-3 flex justify-center">
          <Button variant="secondary" onClick={() => setLimit((n) => n + PAGE_SIZE)}>
            {t(`${T}showMore`)}
          </Button>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-ink-3">{t(`${T}footer`)}</p>
        {handledCount > 0 && (
          <button type="button" onClick={() => setShowHandled((v) => !v)} aria-pressed={showHandled} className="inline-flex min-h-11 items-center text-[12.5px] font-semibold text-accent-text underline-offset-2 hover:underline">
            {showHandled ? t(`${T}hideHandled`) : t(`${T}showHandled`)}
          </button>
        )}
      </div>
    </>
  );

  return (
    <Card as="section" aria-labelledby="patient-answers-title" className="mt-5 p-4 sm:p-5" data-testid="patient-answers">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h2 id="patient-answers-title" className="text-[22px] font-bold leading-tight tracking-[-0.015em] text-ink">
          {t(`${T}title`)}
        </h2>
        {needCall > 0 && (
          <span className="inline-flex items-center rounded-full bg-danger-soft px-2.5 py-0.5 text-[12.5px] font-semibold text-danger" data-testid="answers-need-call">
            {t(`${T}needCall`, { count: needCall })}
          </span>
        )}
      </div>
      <p className="mt-1.5 max-w-[68ch] text-[14px] leading-relaxed text-ink-3">{t(`${T}helper`)}</p>

      {body}
    </Card>
  );
}
