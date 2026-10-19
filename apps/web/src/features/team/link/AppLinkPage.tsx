import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LoaderCircle, Lock, LockKeyhole, TriangleAlert, WifiOff } from 'lucide-react';
import { TEAM_LINK_ERROR, TEAM_LINK_ID_RE, TEAM_LINK_PIN_RE } from '@casecapture/shared';
import i18n, { applyDir, type Lang } from '@/i18n';
import { isApiError, type ApiError } from '@/features/auth/api';
import { Button, Card, EmptyState, Input } from '@/ui/primitives';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import { LightboxHost } from '@/ui/Lightbox';
import { LOADER_APP_PCT, LOADER_DOWNLOAD_END, afterPaint, loaderDone, loaderFail, loaderSet } from '@/lib/bootLoader';
import { nudgeTeam } from '../cache';
import { SharedCaseFrame } from '../SharedCaseView';
import { TeamFrameContext } from '../useTeam';
import { createLinkApi, type LinkApi, type LinkCredentials } from './api';
import { parseLinkFragment, pinProof } from './crypto';
import { LINK_VIEWER, LinkTeamStore } from './store';

/**
 * The page the LINK FOR ANOTHER APP opens (`/e/<linkId>#<caseKey>.<editToken>`), meant to sit inside a frame in another company's system. It is public and outside the signed-in app: no
 * sign-in, no cookie, no database. The only thing a browser keeps is the PIN's PROOF (never the PIN) under `cc.link.<linkId>` in this frame's own storage, so the PIN is asked once per browser.
 * (Inside another site's frame the browser gives the page an empty storage of its own that is separate from the one a visit to our site has; where even that is refused, the PIN is asked
 * each time and everything else works the same.) After the PIN the page is the team page of the case, as a colleague who owns every stage.
 *
 * `?lang=ar` or `?lang=en` in the address picks the language (the clinic's system can set it); otherwise the browser's own.
 */

const PROOF_KEY = (linkId: string): string => `cc.link.${linkId}`;

function readProof(linkId: string): string | null {
  try {
    const v = globalThis.localStorage?.getItem(PROOF_KEY(linkId));
    return v && /^[A-Za-z0-9_-]{43}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}
function keepProof(linkId: string, proof: string): void {
  try {
    globalThis.localStorage?.setItem(PROOF_KEY(linkId), proof);
  } catch {
    /* the PIN is asked again next time */
  }
}
function forgetProof(linkId: string): void {
  try {
    globalThis.localStorage?.removeItem(PROOF_KEY(linkId));
  } catch {
    /* nothing kept */
  }
}

type Phase =
  | { kind: 'bad' }
  | { kind: 'checking' }
  | { kind: 'pin'; triesLeft: number | null }
  | { kind: 'open' }
  | { kind: 'locked' }
  | { kind: 'gone' }
  | { kind: 'offline' };

/** The language the address asks for, if any. */
function langFromAddress(search: string): 'en' | 'ar' | null {
  const v = new URLSearchParams(search).get('lang');
  return v === 'ar' || v === 'en' ? v : null;
}

/** How often an open page looks for news by itself (the lead's device updates the shared copy within a minute while it is open). */
export const LINK_POLL_MS = 20_000;

export default function AppLinkPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const fragment = useMemo(() => (typeof window === 'undefined' ? null : parseLinkFragment(window.location.hash)), []);
  const valid = TEAM_LINK_ID_RE.test(id) && fragment !== null;
  const cred = useRef<LinkCredentials>({ linkId: id, token: fragment?.token ?? '', proof: null });
  const [phase, setPhase] = useState<Phase>(valid ? { kind: 'checking' } : { kind: 'bad' });

  useEffect(() => {
    const lang = langFromAddress(window.location.search);
    // (Only for this page: nothing is saved and nothing goes to an account - a dentist who happens to be signed in here keeps their own language.)
    if (lang && lang !== i18n.language) {
      void i18n.changeLanguage(lang);
      applyDir(lang as Lang);
    }
  }, []);

  // The loading screen of the link pages (index.html) covers this address too: it follows the page, and goes away when the PIN question, the case or a calm message is on screen.
  useEffect(() => {
    loaderSet(LOADER_APP_PCT, 'app');
  }, []);
  useEffect(() => {
    if (phase.kind === 'checking') loaderSet(LOADER_DOWNLOAD_END - 10, 'download');
    else if (phase.kind === 'open') loaderSet(LOADER_DOWNLOAD_END, 'unlock');
    else if (phase.kind === 'pin') return afterPaint(loaderDone);
    else loaderFail();
    return undefined;
  }, [phase.kind]);

  /** What a refusal of the server means for the page. */
  const onRefused = useCallback(
    (e: ApiError): boolean => {
      if (e.code === TEAM_LINK_ERROR.pin) {
        forgetProof(id);
        cred.current.proof = null;
        const left = Number(e.fields.triesLeft);
        setPhase({ kind: 'pin', triesLeft: Number.isInteger(left) ? left : null });
        return true;
      }
      if (e.code === TEAM_LINK_ERROR.locked) {
        forgetProof(id);
        setPhase({ kind: 'locked' });
        return true;
      }
      if (e.status === 404) {
        forgetProof(id);
        setPhase({ kind: 'gone' });
        return true;
      }
      return false;
    },
    [id],
  );

  const raw = useMemo(() => createLinkApi(() => cred.current), []);
  // Every call the page makes passes through here, so a link that is stopped or locked while the page is open ends the page at once.
  const api = useMemo<LinkApi>(() => {
    const guard =
      <A extends unknown[], R>(fn: (...a: A) => Promise<R>) =>
      async (...a: A): Promise<R> => {
        try {
          return await fn(...a);
        } catch (e) {
          if (isApiError(e)) onRefused(e);
          throw e;
        }
      };
    return { open: guard(raw.open), getBody: guard(raw.getBody), getBlob: guard(raw.getBlob), addBlob: guard(raw.addBlob), appendEntry: guard(raw.appendEntry) };
  }, [raw, onRefused]);

  /** Ask the server whether the credentials in hand are good (one small call); moves the page to the right state. */
  const verify = useCallback(async (): Promise<boolean> => {
    try {
      await raw.open(id, Number.MAX_SAFE_INTEGER);
      setPhase({ kind: 'open' });
      return true;
    } catch (e) {
      if (isApiError(e) && onRefused(e)) return false;
      setPhase({ kind: 'offline' });
      return false;
    }
  }, [raw, id, onRefused]);

  // A browser that was let in before has the PIN's proof: it is tried first. Without one, the PIN is asked.
  useEffect(() => {
    if (!valid) return;
    const kept = readProof(id);
    if (!kept) return setPhase({ kind: 'pin', triesLeft: null });
    cred.current.proof = kept;
    void verify();
  }, [valid, id, verify]);

  const submitPin = async (pin: string): Promise<void> => {
    if (!fragment || !TEAM_LINK_PIN_RE.test(pin)) return;
    setPhase({ kind: 'checking' });
    cred.current.proof = await pinProof(fragment.token, pin, id);
    if (await verify()) keepProof(id, cred.current.proof);
  };

  const store = useMemo(() => (fragment ? new LinkTeamStore({ api, caseKey: fragment.caseKey, linkId: id }) : null), [api, fragment, id]);
  const frame = useMemo(() => (store ? { store, viewer: LINK_VIEWER } : null), [store]);

  // News from the lead's device: the page looks again every little while it is open and on screen, and when it comes back on screen.
  useEffect(() => {
    if (phase.kind !== 'open') return;
    const look = () => {
      if (document.visibilityState === 'visible') nudgeTeam();
    };
    const timer = setInterval(look, LINK_POLL_MS);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [phase.kind]);

  const shell = (children: React.ReactNode) => (
    <div className="min-h-dvh bg-bg text-ink">
      {children}
      <ToastHost />
      <ConfirmHost />
      <LightboxHost />
    </div>
  );
  const calm = (icon: React.ReactNode, title: string, body: string, action?: React.ReactNode) => shell(<div className="mx-auto max-w-md px-4 py-10"><EmptyState icon={icon} title={title} body={body} action={action} /></div>);

  switch (phase.kind) {
    case 'bad':
      return calm(<TriangleAlert className="size-7" aria-hidden />, t('team.link.bad.title'), t('team.link.bad.body'));
    case 'gone':
      return calm(<Lock className="size-7" aria-hidden />, t('team.link.gone.title'), t('team.link.gone.body'));
    case 'locked':
      return calm(<LockKeyhole className="size-7" aria-hidden />, t('team.link.locked.title'), t('team.link.locked.body'));
    case 'offline':
      return calm(
        <WifiOff className="size-7" aria-hidden />,
        t('team.link.offline.title'),
        t('team.link.offline.body'),
        <Button variant="primary" onClick={() => void verify()}>
          {t('common.retry')}
        </Button>,
      );
    case 'checking':
      return shell(
        <div role="status" aria-busy aria-label={t('team.link.pin.checking')} className="grid min-h-dvh place-items-center">
          <LoaderCircle className="size-8 animate-spin text-ink-3 motion-reduce:animate-none" aria-hidden />
        </div>,
      );
    case 'pin':
      return shell(<PinForm triesLeft={phase.triesLeft} onSubmit={submitPin} />);
    case 'open':
      return shell(frame ? <TeamFrameContext.Provider value={frame}><SharedCaseFrame id={id} onShown={() => afterPaint(loaderDone)} /></TeamFrameContext.Provider> : null);
  }
}

/** Four digits, once per browser. A phone shows the number pad; the button is a full touch target. */
export function PinForm({ triesLeft, onSubmit }: { triesLeft: number | null; onSubmit: (pin: string) => Promise<void> }) {
  const { t } = useTranslation();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = TEAM_LINK_PIN_RE.test(pin) && !busy;
  const wrong = triesLeft !== null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    try {
      await onSubmit(pin);
    } finally {
      setBusy(false);
      setPin('');
    }
  };
  return (
    <div className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-8">
      <Card className="flex flex-col gap-4 p-5" data-testid="link-pin">
        <span className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent-text">
          <LockKeyhole className="size-5" aria-hidden />
        </span>
        <div>
          <h1 className="text-[20px] font-bold leading-tight text-ink">{t('team.link.pin.title')}</h1>
          <p className="mt-1 text-[14px] leading-relaxed text-ink-2">{t('team.link.pin.body')}</p>
        </div>
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" noValidate>
          <label htmlFor="link-pin-input" className="text-[13px] font-semibold text-ink-2">
            {t('team.link.pin.label')}
          </label>
          <Input
            id="link-pin-input"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="one-time-code"
            maxLength={4}
            autoFocus
            dir="ltr"
            aria-invalid={wrong}
            aria-describedby={wrong ? 'link-pin-error' : undefined}
            className="text-center text-[22px] tracking-[0.4em]"
            data-testid="link-pin-input"
          />
          {wrong && (
            <p id="link-pin-error" role="alert" className="text-[13.5px] font-medium text-danger" data-testid="link-pin-error">
              {t('team.link.pin.wrong', { count: triesLeft })}
            </p>
          )}
          <Button type="submit" variant="primary" loading={busy} disabled={!ready} data-testid="link-pin-go">
            {t('team.link.pin.open')}
          </Button>
        </form>
      </Card>
    </div>
  );
}
