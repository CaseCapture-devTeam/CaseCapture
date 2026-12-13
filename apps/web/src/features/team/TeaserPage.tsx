import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Link2Off, LoaderCircle, Lock, ShieldCheck, TriangleAlert, UserRound, WifiOff } from 'lucide-react';
import { getSpecialty } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { BrandLogo } from '@/ui/BrandLogo';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { Button, cx } from '@/ui/primitives';
import { drName } from './names';
import { sharedCaseRoute } from './links';
import { stashInvite, takeInviteKey } from './stash';
import { LOADER_APP_PCT, afterPaint, loaderDone, loaderFail, loaderSet } from '@/lib/bootLoader';
import type { InvitePreview } from './store';
import { useTeamStore } from './useTeam';

const linkBtn = (variant: 'primary' | 'secondary') =>
  cx(
    'inline-flex h-12 select-none items-center justify-center whitespace-nowrap rounded-xl px-5 text-[15px] font-semibold',
    'transition-[background-color,border-color,color] duration-150 ease-out',
    variant === 'primary' ? 'bg-accent text-on-accent shadow-sm hover:bg-accent-hover' : 'border border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2',
  );

function StateScreen({ icon, title, body, action, kind }: { icon: ReactNode; title: string; body?: string; action?: ReactNode; kind: string }) {
  return (
    <main className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-6 py-10" data-teaser-state={kind}>
      <div className="flex max-w-sm flex-col items-center text-center">
        <span className="mb-4 grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent-text">{icon}</span>
        <h1 className="text-[19px] font-bold leading-snug text-ink">{title}</h1>
        {body && <p className="mt-2 text-[14.5px] leading-relaxed text-ink-3">{body}</p>}
        {action && <div className="mt-5">{action}</div>}
      </div>
    </main>
  );
}

/**
 * The photos of the case as they may be seen before sign-in: tiny, decrypted in this browser from the invitation's own lock, and ALWAYS blurred (a blurred
 * tile is never sharp: the blur is the picture's own style, not an overlay that could fail to load). Tiles without a picture are locked placeholders.
 */
function BlurredTiles({ count, thumbs }: { count: number; thumbs: readonly string[] }) {
  const { t } = useTranslation();
  const tiles = Math.min(6, Math.max(count, thumbs.length, 3));
  return (
    <div className="grid grid-cols-3 gap-2" data-teaser-tiles role="img" aria-label={t('team.teaser.thumbs')}>
      {Array.from({ length: tiles }, (_, i) => {
        const src = thumbs[i];
        return (
          <div key={i} className="relative aspect-[4/3] overflow-hidden rounded-xl bg-surface-3" aria-hidden>
            {src ? (
              <img src={src} alt="" draggable={false} className="absolute inset-0 size-full scale-125 select-none object-cover blur-xl" data-teaser-photo />
            ) : (
              <div className="absolute inset-0 blur-md">
                <span className="absolute start-[18%] top-[22%] size-1/2 rounded-full bg-surface-2" />
                <span className="absolute bottom-[14%] end-[12%] h-1/3 w-2/5 rounded-lg bg-line-strong" />
              </div>
            )}
            <span className="absolute inset-0 grid place-items-center">
              <span className="grid size-8 place-items-center rounded-full bg-surface text-ink-2 shadow-sm">
                <Lock className="size-4" />
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

type View =
  | { kind: 'loading' }
  | { kind: 'off' }
  | { kind: 'incomplete' }
  | { kind: 'offline' }
  | { kind: 'gone'; leadName?: string }
  /** The link was used up. Who the visitor is decides what they see: a member opens the case, another account is told, a visitor who is signed out is asked to sign in. */
  | { kind: 'used'; leadName: string }
  | { kind: 'usedOther'; leadName: string }
  | { kind: 'ready'; preview: InvitePreview };

/**
 * The page a colleague lands on from an invite link (`/j/<invite>#k=<key>`): who invited them, the specialty and how many photos there are, with the photos
 * blurred, and the way in. Public, outside the signed-in app, no patient detail on it at all. The key is read from the address fragment and then taken out
 * of the address bar; it is never sent anywhere (a browser does not send a fragment) and is kept only by `stashInvite`, on this device, to survive sign-up.
 * Someone who is already signed in gets one button that opens the case. It exists only while the team switch is on.
 */
export default function TeaserPage() {
  const { inviteId = '' } = useParams();
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const store = useTeamStore();
  // A visitor has no licence card, so only the owner's PUBLIC settings can speak here; a missing answer counts as off.
  const teams = useAppConfig((s) => s.config?.globalFeatures?.teams === true);
  const known = useAppConfig((s) => s.loaded || !!s.config);
  const signedIn = useSession((s) => s.status === 'signedIn' && !!s.user);
  const booting = useSession((s) => s.status === 'booting');
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [noStash, setNoStash] = useState(false);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  // The key, read once from the address and then forgotten by the address bar (`takeInviteKey` remembers it for this tab, so a second drawing still has it).
  const keyRef = useRef<string | null | undefined>(undefined);
  if (keyRef.current === undefined && typeof window !== 'undefined') keyRef.current = takeInviteKey(inviteId);

  // The tab says what this is, never who the patient is; search engines are asked to keep the page out.
  useEffect(() => {
    const prev = document.title;
    document.title = t('team.teaser.docTitle');
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      document.title = prev;
      meta.remove();
    };
  }, [t]);

  useEffect(() => {
    let live = true;
    if (!known) {
      setView({ kind: 'loading' });
      return;
    }
    if (!teams) {
      setView({ kind: 'off' });
      return;
    }
    const key = keyRef.current;
    if (!key) {
      setView({ kind: 'incomplete' });
      return;
    }
    setView({ kind: 'loading' });
    store.previewInvite(inviteId, key).then(
      (preview) => {
        if (!live) return;
        if (!preview) return setView({ kind: 'gone' });
        // A used link is not simply "gone": the colleague who used it may be opening it again. The next effect finds out who is here.
        if (preview.used) return setView({ kind: 'used', leadName: preview.leadName });
        // The invitation is there but its lock did not open with this key: the link was cut short or changed.
        if (preview.locked) return setView({ kind: 'incomplete' });
        setView({ kind: 'ready', preview });
      },
      () => live && setView({ kind: 'offline' }),
    );
    return () => {
      live = false;
    };
  }, [store, inviteId, known, teams, attempt]);

  // The loading screen of the link (index.html): the route is on screen (45), the invitation is being looked up (70), then the page is drawn (100) or steps aside.
  const checkingUsed = view.kind === 'used' && (booting || signedIn);
  useEffect(() => {
    loaderSet(LOADER_APP_PCT, 'app');
  }, []);
  useEffect(() => {
    if (view.kind === 'loading') loaderSet(known ? 70 : LOADER_APP_PCT, known ? 'download' : 'app');
    else if (checkingUsed) loaderSet(90, 'unlock');
    else if (view.kind === 'ready') return afterPaint(loaderDone);
    else loaderFail();
    return undefined;
  }, [view.kind, known, checkingUsed]);

  /** Accept the stashed invitation (for a member it only unlocks the case on this device) and walk into the case. */
  const acceptNow = useCallback(async () => {
    const out = store.acceptStashed ? await store.acceptStashed() : await import('./invite/acceptCore').then((m) => m.acceptStashedInvite());
    if (out.kind === 'joined') nav(sharedCaseRoute(out.teamCaseId), { replace: true });
    return out;
  }, [store, nav]);

  // A used link and somebody signed in: ask the server whether this account is a member of the case (accepting answers "already" for a member and "gone" for
  // everybody else, which tells a stranger nothing new). A member walks in; another account is told the link was used.
  const usedLead = view.kind === 'used' ? view.leadName : null;
  useEffect(() => {
    if (usedLead === null || !signedIn) return;
    let live = true;
    void (async () => {
      const key = keyRef.current;
      if (!key || !stashInvite(inviteId, key)) return live && setView({ kind: 'usedOther', leadName: usedLead });
      try {
        const out = await acceptNow();
        if (!live || out.kind === 'joined') return;
        if (out.kind === 'failed' && (out.why === 'offline' || out.why === 'error')) setView({ kind: 'offline' });
        else setView({ kind: 'usedOther', leadName: usedLead });
      } catch {
        if (live) setView({ kind: 'offline' });
      }
    })();
    return () => {
      live = false;
    };
  }, [usedLead, signedIn, inviteId, acceptNow]);

  /** Keep the invitation (and its key) on this device before the visitor leaves to sign up or sign in. */
  const keep = useCallback(
    (e: MouseEvent) => {
      if (!keyRef.current || !stashInvite(inviteId, keyRef.current)) {
        e.preventDefault();
        setNoStash(true);
      }
    },
    [inviteId],
  );

  const openNow = async () => {
    if (!keyRef.current || !stashInvite(inviteId, keyRef.current)) return setNoStash(true);
    setOpening(true);
    setOpenError(null);
    try {
      const out = await acceptNow();
      if (out.kind === 'failed') setOpenError(t(`team.accept.${out.why}`));
    } catch {
      setOpenError(t('team.accept.error'));
    } finally {
      setOpening(false);
    }
  };

  const sp = view.kind === 'ready' && view.preview.specialtyId ? getSpecialty(view.preview.specialtyId) : null;
  const lead = view.kind === 'ready' ? drName(view.preview.leadName, i18n.language) : '';
  return (
    <div className="flex h-dvh flex-col bg-bg" data-team-teaser={view.kind}>
      <header className="safe-top shrink-0 border-b border-line bg-surface">
        <div className="mx-auto flex min-h-14 w-full max-w-3xl items-center gap-3 px-4 py-1.5">
          <BrandLogo variant="full" className="h-7 w-auto" />
        </div>
      </header>
      {view.kind === 'loading' && (
        <div className="grid min-h-0 flex-1 place-items-center px-6" role="status" aria-live="polite">
          <p className="flex items-center gap-2.5 text-[14.5px] text-ink-2">
            <LoaderCircle className="size-5 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
            {t('team.teaser.loading')}
          </p>
        </div>
      )}
      {view.kind === 'off' && <StateScreen kind="off" icon={<Link2Off className="size-7" aria-hidden />} title={t('team.teaser.unavailableTitle')} body={t('team.teaser.unavailableBody')} />}
      {view.kind === 'incomplete' && <StateScreen kind="incomplete" icon={<Link2Off className="size-7" aria-hidden />} title={t('team.teaser.incompleteTitle')} body={t('team.teaser.incompleteBody')} />}
      {view.kind === 'gone' && (
        <StateScreen
          kind="gone"
          icon={<Link2Off className="size-7" aria-hidden />}
          title={t('team.teaser.goneTitle')}
          body={view.leadName ? t('team.teaser.goneBody', { name: drName(view.leadName, i18n.language) }) : t('team.teaser.goneBodyAnon')}
        />
      )}
      {view.kind === 'used' && (booting || signedIn) && (
        <div className="grid min-h-0 flex-1 place-items-center px-6" role="status" aria-live="polite" data-teaser-state="used-checking">
          <p className="flex items-center gap-2.5 text-[14.5px] text-ink-2">
            <LoaderCircle className="size-5 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
            {t('team.teaser.usedChecking')}
          </p>
        </div>
      )}
      {view.kind === 'used' && !booting && !signedIn && (
        <StateScreen
          kind="used-signed-out"
          icon={<UserRound className="size-7" aria-hidden />}
          title={t('team.teaser.usedTitle')}
          body={t('team.teaser.usedSignedOutBody')}
          action={
            <div className="flex flex-col items-center gap-2.5">
              {noStash && (
                <p role="alert" className="text-[13.5px] leading-snug text-danger">
                  {t('team.teaser.stashFailed')}
                </p>
              )}
              <Link to="/login" onClick={keep} className={linkBtn('primary')} data-testid="teaser-used-signin">
                {t('team.teaser.usedSignIn')}
              </Link>
            </div>
          }
        />
      )}
      {view.kind === 'usedOther' && (
        <StateScreen
          kind="used-other"
          icon={<Link2Off className="size-7" aria-hidden />}
          title={t('team.teaser.usedTitle')}
          body={view.leadName ? t('team.teaser.usedOtherBody', { name: drName(view.leadName, i18n.language) }) : t('team.teaser.usedOtherBodyAnon')}
        />
      )}
      {view.kind === 'offline' && (
        <StateScreen
          kind="offline"
          icon={<WifiOff className="size-7" aria-hidden />}
          title={t('team.teaser.offlineTitle')}
          body={t('team.teaser.offlineBody')}
          action={
            <Button variant="primary" onClick={() => setAttempt((n) => n + 1)}>
              {t('team.teaser.retry')}
            </Button>
          }
        />
      )}
      {view.kind === 'ready' && (
        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:py-12">
          <div className="mx-auto flex w-full max-w-lg flex-col gap-6">
            <div className="flex flex-col gap-3">
              {sp && (
                <div className="flex items-center gap-2">
                  <SpecialtyIcon id={sp.id} />
                  <span className="text-[13.5px] font-semibold text-ink-2">{i18n.language === 'ar' && sp.nameAr ? sp.nameAr : sp.name}</span>
                </div>
              )}
              <h1 className="text-[24px] font-bold leading-tight tracking-[-0.02em] text-ink sm:text-[28px]">{t('team.teaser.title', { name: lead })}</h1>
              <p className="text-[14.5px] leading-relaxed text-ink-3">{t('team.teaser.photos', { count: view.preview.photoCount })}</p>
            </div>
            <BlurredTiles count={view.preview.photoCount} thumbs={view.preview.thumbs ?? []} />
            <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink-3">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
              {t('team.teaser.privacy')}
            </p>
            {noStash && (
              <p role="alert" className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-[13.5px] leading-snug text-ink">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
                {t('team.teaser.stashFailed')}
              </p>
            )}
            {openError && (
              <p role="alert" className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-[13.5px] leading-snug text-ink">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
                {openError}
              </p>
            )}
            {signedIn ? (
              <div className="flex flex-col gap-2.5">
                <p className="text-[13.5px] text-ink-2">{t('team.teaser.signedIn')}</p>
                <Button variant="primary" size="lg" loading={opening} onClick={() => void openNow()} data-testid="teaser-open">
                  {t('team.teaser.open')}
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <Link to="/register?src=team" onClick={keep} className={cx(linkBtn('primary'), 'sm:flex-1')}>
                  {t('team.teaser.create')}
                </Link>
                <Link to="/login" onClick={keep} className={cx(linkBtn('secondary'), 'sm:flex-1')}>
                  {t('team.teaser.login')}
                </Link>
              </div>
            )}
          </div>
        </main>
      )}
    </div>
  );
}
