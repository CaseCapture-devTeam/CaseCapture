import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as Popover from '@radix-ui/react-popover';
import { Award, Download, LoaderCircle, Lock, MessageCircle } from 'lucide-react';
import { SHARE_ASK_QUESTION_MAX } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { decryptBytes, importKey } from './crypto';
import { fetchPublicSharePdf, fetchShareAskKey, postShareAsk } from './api';
import { cleanQuestion, lockQuestion, normalPhone } from './leads';
import { getVisitorId, type ClinicMeta } from './visit';
import { dockBtn } from './ActionDock';

/**
 * The parts of the PUBLIC page a link opens that only some links have (round 37, set 6): the identity card of a Pro link, the password form of a locked link, a viewer's question to the doctor and the PDF download.
 * Everything here runs in the viewer's browser; what reaches the server is the locked question and the plain taps (see api.ts and visit.ts).
 */

/** Black or white, whichever reads on this background (a plain luminance test; the clinic's colours come from its logo). */
export function readableOn(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#ffffff';
  const n = parseInt(m[1]!, 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? '#10202a' : '#ffffff';
}

/** A name without its title ("Dr.", "د."), letters and digits only, lower case: two names that differ only by a title or punctuation are the same name. */
export function nameKey(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/^\s*(dr\.?|doctor|د\.?|الدكتور|الدكتورة|دكتور|دكتورة)\s+/u, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * What the identity card says, as two lines. The first line is the dentist's name (else the clinic's). The second never repeats it: the clinic's name only when it is a different name from the dentist's
 * (a clinic called "Smile Studio", not the dentist's own name again), then the specialty and the city, whichever the page carries.
 */
export function clinicLines(clinic: ClinicMeta, doctor: string | undefined, lang: 'en' | 'ar', sameAs: readonly string[] = []): { title: string; sub: string; specialty: string } {
  const specialty = (lang === 'ar' ? clinic.specialtyAr || clinic.specialty : clinic.specialty || clinic.specialtyAr) || '';
  const title = doctor || clinic.name;
  // (the clinic's name is written once, in one script: on the Arabic page the dentist's name in English, `sameAs`, counts as the same name too)
  const names = [doctor ?? '', ...sameAs].filter(Boolean).map(nameKey);
  const clinicPart = doctor && !names.includes(nameKey(clinic.name)) ? clinic.name : '';
  return { title, specialty, sub: [clinicPart, specialty, clinic.city].filter(Boolean).join(' · ') };
}

const proChipClass = 'inline-flex h-6 shrink-0 select-none items-center gap-1 whitespace-nowrap rounded-full bg-accent-soft px-2 text-[11px] font-semibold text-accent-text';

function ClinicLogo({ clinic, className }: { clinic: ClinicMeta; className?: string }) {
  const primary = clinic.primary || '#0f5c6e';
  return clinic.logo ? (
    <img src={clinic.logo} alt="" className={cx('shrink-0 rounded-lg bg-white/90 object-contain p-0.5', className ?? 'size-9')} data-share-clinic-logo />
  ) : (
    <span aria-hidden className={cx('grid shrink-0 place-items-center rounded-lg text-[15px] font-bold', className ?? 'size-9')} style={{ backgroundColor: primary, color: readableOn(primary) }} data-share-clinic-logo>
      {Array.from(clinic.name)[0] ?? ''}
    </span>
  );
}

/**
 * The dentist's identity card on the share page of a Pro link (round 39), the version for a bar with room (768 px and wider, and the small pop-up of a phone): the clinic's logo (or the first letter of its name on the clinic's own colour),
 * the dentist's name (else the clinic's) in bold with the small "Pro" chip and, under it, the specialty and the city (and the clinic's name only when it is a different name from the dentist's: the dentist is never named twice).
 * A shared case goes from dentist to dentist (a colleague, a study club, a referral): this is a quiet signal of who it comes from, never a booking button.
 * It sits NEXT TO CaseCapture's own see-through bar (CaseCapture's logo, "How it works" and "Create your free account" always stay): the card is added to the bar, never in its place.
 * `wrap`: the pop-up lets the name take its lines instead of cutting it.
 */
export function ClinicIdentity({ clinic, doctor, lang, className, wrap, sameAs }: { clinic: ClinicMeta; doctor?: string; lang: 'en' | 'ar'; className?: string; wrap?: boolean; sameAs?: readonly string[] }) {
  const { t } = useTranslation();
  const { title, sub } = clinicLines(clinic, doctor, lang, sameAs);
  return (
    <div className={cx('flex min-w-0 items-center gap-2.5', className)} data-share-clinic>
      <ClinicLogo clinic={clinic} />
      <div className="min-w-[2.5rem] flex-1 leading-tight">
        <div className="flex min-w-0 items-center gap-1.5">
          <p className={cx('min-w-0 text-[14.5px] font-bold text-ink', wrap ? 'break-words' : 'truncate')} dir="auto" data-share-clinic-name>
            {title}
          </p>
          {clinic.pro ? (
            // A quiet membership mark (never "verified": it says nothing about credentials). The words are for a screen reader; the tooltip is the same.
            <span title={t('share.page.proChip')} data-share-pro className={proChipClass}>
              <Award className="size-3.5" aria-hidden />
              <span aria-hidden>Pro</span>
              <span className="sr-only">{t('share.page.proChip')}</span>
            </span>
          ) : null}
        </div>
        {sub ? (
          <p className={cx('text-[12px] text-ink-2', wrap ? 'break-words' : 'truncate')} dir="auto" data-share-clinic-sub>
            {sub}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The identity card on a phone (under 768 px): ONE line of the bar. The logo with a small Pro badge on its corner and the dentist's name (two short lines at most, cut with an ellipsis); a tap opens the whole card (name, specialty and city) in a small pop-up under the bar,
 * so the bar never grows a second row. On a narrower screen (under 420 px) the logo steps aside and the name keeps the room (the Pro mark stays, small, before it).
 */
export function ClinicIdentityPhone({ clinic, doctor, lang, sameAs }: { clinic: ClinicMeta; doctor?: string; lang: 'en' | 'ar'; sameAs?: readonly string[] }) {
  const { t } = useTranslation();
  const { title } = clinicLines(clinic, doctor, lang);
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          data-share-clinic-phone
          aria-label={t('share.page.identityOpen', { name: title })}
          className="flex h-11 min-w-0 flex-1 items-center gap-1.5 rounded-xl px-1 text-start text-ink outline-none transition-colors duration-150 hover:bg-white/10 focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none"
        >
          <span className="relative shrink-0 max-[419px]:hidden">
            <ClinicLogo clinic={clinic} className="size-8" />
            {clinic.pro ? (
              <span aria-hidden title={t('share.page.proChip')} data-share-pro-badge className="absolute -bottom-1 -end-1 grid size-4 place-items-center rounded-full bg-accent text-on-accent ring-2 ring-surface">
                <Award className="size-2.5" />
              </span>
            ) : null}
          </span>
          <span className="line-clamp-2 min-w-0 text-[13px] font-bold leading-[1.15]" dir="auto" data-share-clinic-name>
            {/* (a narrow phone has no room for the logo: the Pro mark stays, small, before the name) */}
            {clinic.pro ? <Award className="me-1 inline size-3.5 align-[-2px] text-accent-text min-[420px]:hidden" aria-hidden /> : null}
            {title}
          </span>
          {clinic.pro ? <span className="sr-only">{t('share.page.proChip')}</span> : null}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          data-share-clinic-pop
          className="z-[calc(var(--z-modal)_+_2)] w-[min(21rem,calc(100vw-1.5rem))] rounded-2xl border border-line bg-surface p-3 shadow-lg outline-none data-[state=open]:animate-[menu-in_140ms_ease-out]"
        >
          <ClinicIdentity clinic={clinic} doctor={doctor} lang={lang} sameAs={sameAs} wrap />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The password form of a locked link: the link was fetched, its key is sealed by the password. `wrong` = the last try did not open it. */
export function PasswordForm({ onSubmit, busy, wrong }: { onSubmit: (password: string) => void; busy: boolean; wrong: boolean }) {
  const { t } = useTranslation();
  const [value, setValue] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value && !busy) onSubmit(value);
  };
  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-6 pb-10 pt-24" data-share-password>
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col items-center text-center">
        <span className="mb-4 grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent-text">
          <Lock className="size-7" aria-hidden />
        </span>
        <h1 className="text-[19px] font-bold leading-snug text-ink">{t('share.page.pwTitle')}</h1>
        <p className="mt-2 text-[14.5px] leading-relaxed text-ink-3">{t('share.page.pwBody')}</p>
        <label className="sr-only" htmlFor="share-pw">
          {t('share.page.pwLabel')}
        </label>
        <input
          id="share-pw"
          type="password"
          autoComplete="off"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={wrong}
          data-share-password-input
          className="mt-5 h-12 w-full rounded-[10px] border border-line bg-surface px-3 text-[15px] text-ink outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/25"
        />
        {wrong && (
          <p role="alert" className="mt-2 text-[13.5px] text-danger" data-share-password-wrong>
            {t('share.page.pwWrong')}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" className="mt-4 w-full" loading={busy} disabled={!value}>
          {t('share.page.pwOpen')}
        </Button>
      </form>
    </div>
  );
}

type AskState = 'idle' | 'sending' | 'sent' | 'failed' | 'gone' | 'full' | 'bad';

/**
 * "Discuss" (this case with the dentist) and its small form (a question, a WhatsApp number, a tick). A button of the action dock: the action never repeats the dentist's name (the identity card says who it is); the form's own title does.
 * The question is LOCKED in this browser with the dentist's account public key before it leaves (see leads.ts), so the server stores a text nobody can read; the dentist's device opens it. The button shows only while the link can take
 * questions (the server says so by handing out the key); `onAvailable` tells the page whether it does, so the dock never shows an empty slot.
 */
export function AskDoctor({ shareId, doctor, onSent, onOpenChange, onAvailable, label }: { shareId: string; doctor: string; onSent: () => void; onOpenChange?: (open: boolean) => void; onAvailable?: (available: boolean) => void; label?: string }) {
  const { t } = useTranslation();
  const [key, setKey] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [phone, setPhone] = useState('+20 ');
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState<AskState>('idle');
  const asked = useRef(false);

  useEffect(() => {
    let live = true;
    void fetchShareAskKey(shareId).then((k) => {
      if (!live) return;
      setKey(k);
      onAvailable?.(!!k);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked once per link; the callback is only told the answer
  }, [shareId]);
  useEffect(() => onOpenChange?.(open), [open, onOpenChange]);
  if (!key) return null;

  const who = doctor || t('share.page.theDoctor');
  const send = async () => {
    const q = cleanQuestion(question);
    const p = normalPhone(phone);
    if (!q || !p || !consent) return setState('bad');
    setState('sending');
    try {
      const { boxBytesFor } = await import('@/features/team/device');
      const box = await lockQuestion({ v: 1, q, phone: p, consent: true, at: Date.now() }, key, boxBytesFor);
      const out = await postShareAsk(shareId, getVisitorId(), box);
      if (out === 'sent') {
        if (!asked.current) {
          asked.current = true;
          onSent();
        }
        setState('sent');
      } else setState(out);
    } catch {
      setState('failed');
    }
  };

  const problem = state === 'bad' ? t('share.page.askBad') : state === 'failed' ? t('share.page.askFailed') : state === 'gone' ? t('share.page.askGone') : state === 'full' ? t('share.page.askFull') : null;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setState('idle');
          setOpen(true);
        }}
        data-share-ask
        aria-haspopup="dialog"
        className={dockBtn('primary')}
      >
        <MessageCircle className="size-4 shrink-0" aria-hidden />
        <span className="truncate" dir="auto">
          {label ?? t('share.page.askShort')}
        </span>
      </button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('share.page.askTitle', { doctor: who })}
        description={state === 'sent' ? undefined : t('share.page.askSub', { doctor: who })}
        size="sm"
        sheet
        footer={
          state === 'sent' ? (
            <Button variant="primary" onClick={() => setOpen(false)}>
              {t('common.done')}
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setOpen(false)} disabled={state === 'sending'}>
                {t('common.cancel')}
              </Button>
              <Button variant="primary" loading={state === 'sending'} onClick={() => void send()} data-share-ask-send>
                {t('share.page.askSend')}
              </Button>
            </>
          )
        }
      >
        {state === 'sent' ? (
          <p role="status" className="rounded-xl bg-ok-soft p-3 text-[14.5px] font-semibold text-ok" data-share-ask-sent>
            {t('share.page.askSent', { doctor: who })}
          </p>
        ) : (
          <div className="flex flex-col gap-3" data-share-ask-form>
            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
              {t('share.page.askQuestion')}
              <textarea
                value={question}
                onChange={(e) => setQuestion(e.target.value.slice(0, SHARE_ASK_QUESTION_MAX))}
                rows={3}
                maxLength={SHARE_ASK_QUESTION_MAX}
                dir="auto"
                data-share-ask-question
                className="w-full resize-none rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-[15px] font-normal text-ink outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/25"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
              {t('share.page.askPhone')}
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                data-share-ask-phone
                className="h-11 w-full rounded-[10px] border border-line bg-surface-2 px-3 text-start text-[15px] font-normal text-ink outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/25"
              />
            </label>
            <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-[14px] text-ink">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-share-ask-consent className="mt-0.5 size-[18px] shrink-0 rounded accent-[var(--accent)]" />
              <span>{t('share.page.askConsent', { doctor: who })}</span>
            </label>
            {problem && (
              <p role="alert" className="text-[13.5px] leading-snug text-danger">
                {problem}
              </p>
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}

/** "Save PDF": fetches the link's encrypted PDF, opens it here with the page's key and saves it. A button of the action dock; nothing but the tap is reported. `onFailed` tells the dock to say that it did not work. */
export function DownloadPdf({ shareId, pageKey, onTapped, onFailed }: { shareId: string; pageKey: string; onTapped: () => void; onFailed?: (failed: boolean) => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const set = (s: 'idle' | 'busy' | 'failed') => {
    setState(s);
    onFailed?.(s === 'failed');
  };
  const run = async () => {
    set('busy');
    try {
      const sealed = await fetchPublicSharePdf(shareId);
      if (sealed === 'gone') return set('failed');
      const bytes = await decryptBytes(sealed, await importKey(pageKey));
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'case.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      onTapped();
      set('idle');
    } catch {
      set('failed');
    }
  };
  return (
    <button type="button" onClick={() => void run()} disabled={state === 'busy'} aria-busy={state === 'busy'} data-share-download aria-label={t('share.page.download')} title={t('share.page.download')} className={dockBtn('plain')}>
      {state === 'busy' ? <LoaderCircle className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden /> : <Download className="size-4 shrink-0" aria-hidden />}
      <span className="truncate">{t('share.page.downloadShort')}</span>
    </button>
  );
}
