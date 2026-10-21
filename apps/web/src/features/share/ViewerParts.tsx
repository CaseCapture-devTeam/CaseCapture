import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Lock, MessageCircle } from 'lucide-react';
import { SHARE_ASK_QUESTION_MAX } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { decryptBytes, importKey } from './crypto';
import { fetchPublicSharePdf, fetchShareAskKey, postShareAsk } from './api';
import { cleanQuestion, lockQuestion, normalPhone, whatsappChatUrl } from './leads';
import { getVisitorId, type ClinicMeta } from './visit';

/**
 * The parts of the PUBLIC page a link opens that only some links have (round 37, set 6): the clinic's identity and Book button of a Pro link, the password form of a locked link, a viewer's question to the doctor and the PDF download.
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

/**
 * The clinic's identity on the share page of a Pro link (round 39): its small logo (or the first letter of its name on the clinic's own colour), its name with the doctor under it, and "Book at <clinic>" (WhatsApp,
 * only when the dentist gave a number). They sit INSIDE CaseCapture's own see-through bar (CaseCapture's logo, "How it works" and "Create your free account" always stay): the clinic is added to the bar, never in its place.
 */
export function ClinicIdentity({ clinic, doctor }: { clinic: ClinicMeta; doctor?: string }) {
  const primary = clinic.primary || '#0f5c6e';
  return (
    <div className="flex min-w-0 items-center gap-2.5" data-share-clinic>
      {clinic.logo ? (
        <img src={clinic.logo} alt="" className="size-9 shrink-0 rounded-lg bg-white/90 object-contain p-0.5" data-share-clinic-logo />
      ) : (
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg text-[15px] font-bold" style={{ backgroundColor: primary, color: readableOn(primary) }} data-share-clinic-logo>
          {Array.from(clinic.name)[0] ?? ''}
        </span>
      )}
      <div className="min-w-0 leading-tight">
        <p className="truncate text-[14.5px] font-bold text-ink" dir="auto" data-share-clinic-name>
          {clinic.name}
        </p>
        {doctor ? (
          <p className="truncate text-[12px] text-ink-2 max-md:hidden" dir="auto" data-share-clinic-doctor>
            {doctor}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** "Book at <clinic>" (a WhatsApp chat with the clinic); `short` = just "Book"; `auto` = "Book" below 1024 px and "Book at <clinic>" from there up. Nothing when the dentist gave no number. */
export function BookButton({ clinic, short, className }: { clinic: ClinicMeta; short?: boolean | 'auto'; className?: string }) {
  const { t } = useTranslation();
  const chat = clinic.whatsapp ? whatsappChatUrl(clinic.whatsapp) : null;
  if (!chat) return null;
  const accent = clinic.accent || '#f2c14e';
  const full = t('share.page.book', { clinic: clinic.name });
  return (
    <a
      href={chat}
      target="_blank"
      rel="noopener noreferrer"
      data-share-book
      aria-label={short ? full : undefined}
      className={cx('inline-flex shrink-0 select-none items-center justify-center rounded-full text-sm font-bold outline-none focus-visible:ring-[3px] focus-visible:ring-white/70', className)}
      style={{ backgroundColor: accent, color: readableOn(accent) }}
    >
      {short === 'auto' ? (
        <>
          <span className="truncate lg:hidden" dir="auto">
            {t('share.page.bookShort')}
          </span>
          <span className="truncate max-lg:hidden" dir="auto">
            {full}
          </span>
        </>
      ) : (
        <span className="truncate" dir="auto">
          {short ? t('share.page.bookShort') : full}
        </span>
      )}
    </a>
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
 * "Ask Dr X about this case" and its small form (a question, a WhatsApp number, a tick). The question is LOCKED in this browser with the dentist's account public key before it leaves (see leads.ts), so the server stores
 * a text nobody can read; the dentist's device opens it. The button shows only while the link can take questions (the server says so by handing out the key).
 */
export function AskDoctor({ shareId, doctor, onSent, onOpenChange, label }: { shareId: string; doctor: string; onSent: () => void; onOpenChange?: (open: boolean) => void; label?: string }) {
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
    void fetchShareAskKey(shareId).then((k) => live && setKey(k));
    return () => {
      live = false;
    };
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
        className="pointer-events-auto inline-flex h-11 max-w-full select-none items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-on-accent shadow-lg outline-none transition-colors duration-150 hover:bg-accent-hover focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none"
      >
        <MessageCircle className="size-4 shrink-0" aria-hidden />
        <span className="truncate" dir="auto">
          {label ?? t('share.page.ask', { doctor: who })}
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

/** "Download this case (PDF)": fetches the link's encrypted PDF, opens it here with the page's key and saves it. Nothing but the tap is reported. */
export function DownloadPdf({ shareId, pageKey, onTapped }: { shareId: string; pageKey: string; onTapped: () => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const run = async () => {
    setState('busy');
    try {
      const sealed = await fetchPublicSharePdf(shareId);
      if (sealed === 'gone') return setState('failed');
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
      setState('idle');
    } catch {
      setState('failed');
    }
  };
  return (
    <div className="flex flex-col items-start gap-1.5">
      {state === 'failed' && (
        <p role="alert" className="pointer-events-auto max-w-xs rounded-xl border border-danger/30 bg-surface px-3 py-2 text-[13px] leading-snug text-ink shadow-lg" data-share-download-error>
          {t('share.page.downloadFailed')}
        </p>
      )}
      <button
        type="button"
        onClick={() => void run()}
        disabled={state === 'busy'}
        data-share-download
        className="pointer-events-auto inline-flex h-11 select-none items-center gap-2 rounded-full border border-line bg-white px-4 text-sm font-semibold text-[#10202a] shadow-lg outline-none transition-colors duration-150 hover:bg-white/90 focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:opacity-70 motion-reduce:transition-none"
      >
        <Download className="size-4 shrink-0" aria-hidden />
        {state === 'busy' ? t('share.page.downloadBusy') : t('share.page.download')}
      </button>
    </div>
  );
}
