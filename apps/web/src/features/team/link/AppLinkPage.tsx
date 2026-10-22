import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AppWindow, ExternalLink, Lock, LogIn, RefreshCw, ShieldCheck, Smartphone, TriangleAlert, WifiOff } from 'lucide-react';
import { isApiError, onAuthPayload, refreshSession } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { ShareDecryptError, ShareFormatError } from '@/features/share/crypto';
import { LinkLangGate, LinkLangSwitch, chooseLinkLang } from '@/features/linkLang/LinkLangUi';
import { deriveJourney, type StageView } from '@/features/cases/journey';
import { isFramed } from '@/app/appUpdate';
import { LOADER_APP_PCT, LOADER_DOWNLOAD_END, afterPaint, loaderDone, loaderFail, loaderSet } from '@/lib/bootLoader';
import { useRelativeTime } from '@/lib/hooks';
import { uid } from '@/lib/text';
import { Button, EmptyState } from '@/ui/primitives';
import { ToastHost, toast } from '@/ui/overlays';
import { DIAGNOSIS_STAGE, makeEntry, type EntryDraft } from '../journal';
import { TeamNotFound, type SharedCase } from '../store';
import { AddPhotoSheet } from '../view/AddPhotoSheet';
import { askForStorage, browserAccessDeps, tryAccess, type AccessDeps, type AccessResult } from './access';
import { createLinkApi } from './api';
import { lookWithStorage } from './dbReady';
import { buildLinkPage, changedAtOf, type LinkPageMap } from './buildPage';
import { readLinkAddress } from './crypto';
import { inversePlan, planDraft, readEditMessage, readPosMessage, tickDraft, type EditRequest } from './editMessages';
import { PlanLineSheet } from './PlanLineSheet';
import { recoverLinkKey } from './service';
import { LINK_VIEWER, LinkTeamStore } from './store';

/**
 * The page the LINK FOR ANOTHER APP opens (`/e/<linkId>#<caseKey>`), meant to sit inside a frame in another company's system (VERSION 2).
 *
 * WHO CAN SEE IT: only a device signed in to the dentist's own CaseCapture account. There is no PIN. The page first looks for the sign-in (the silent refresh; inside a frame the browser may need
 * one tap to allow it, see access.ts); a device that is not signed in is told to sign in, a browser that can never allow it is sent to the app itself, and an account that is not the link's
 * owner gets the one "does not open on this account" page (the server answers every such request with the same 404). Every way the page can fail ends in a calm, worded state, never a blank one,
 * and a framed page never reloads itself (appUpdate.ts, boot-guard.js).
 *
 * WHAT IT SHOWS: the shared case PAGE, the very page a share link shows, built here on the device from the team copy (buildPage.ts), in a sandboxed frame of its own (scripts only; it can reach
 * nothing of ours). Small buttons on the page ask for changes by posting a message; this page checks every message strictly (editMessages.ts) and writes the change as an entry of the team
 * journal through the link store. The lead's device folds it into the real case. After a change the page is rebuilt (the old one stays on screen until the new one is drawn, and keeps its
 * scroll place), a message offers Undo, and the page looks for news by itself every 20 seconds while it is on screen.
 *
 * LANGUAGE: the page opens in ENGLISH and the top bar has an `EN | العربية` switch (remembered in this browser; see features/linkLang). `?lang=ar` or `?lang=en` in the address wins (the clinic's system can
 * set it). A switch rebuilds the case page in the other language (the page is made here, on the device, in either).
 *
 * THE KEY: it travels after the `#` of the address, but another company's system may store or show the address a little differently (a `&…` glued on, a trailing slash, the `#` written `%23`, or no `#` part at
 * all). The address is read forgivingly (crypto.ts). When the key still did not arrive, the OWNER'S device finds it itself: the key is also kept locked for the dentist's account, and a device signed in to
 * that account opens it (service.ts `recoverLinkKey`). That search first opens the account's on-device storage itself and looks a second time after a short pause (dbReady.ts): the app's own sign-in opens that
 * storage a moment after the sign-in answers, and a page that looked too early used to tell a signed-in owner to use another device. Only a device that cannot do that is told, in plain words, to open the case on a device signed in to the account. The address is never rebuilt
 * without its `#` part by this page, and a link page is never reloaded by an update (appUpdate.ts, boot-guard.js).
 */

type Phase = 'bad' | 'checking' | 'signin' | 'storage' | 'cannot' | 'device' | 'gone' | 'offline' | 'open';

/** Is this what a case key that does not open the case looks like (a key with something glued on, a damaged one)? */
const isWrongKey = (e: unknown): boolean => e instanceof ShareDecryptError || e instanceof ShareFormatError || (e instanceof Error && e.message === 'team_body_unreadable');

/** How often an open page looks for news by itself (the lead's device updates the shared copy within a minute while it is open). */
export const LINK_POLL_MS = 20_000;

/** The most pictures downloaded in parallel for the full-size upgrade of the page. */
const PICTURE_POOL = 3;

/** A short text that changes whenever anything the page shows changes (so a look for news that finds nothing new rebuilds nothing). */
export function signatureOf(s: SharedCase): string {
  return [
    s.body.updatedAt,
    s.journals.map((l) => l.map((e) => e.id).join(',')).join(';'),
    s.photos.map((p) => `${p.id}${p.waiting ? 'w' : ''}`).join(','),
    s.pointPhotos ? Object.entries(s.pointPhotos.points).map(([k, v]) => `${k}:${v.map((x) => x.id).join('+')}`).join(';') : '',
  ].join('|');
}

interface Frame {
  key: number;
  html: string;
}

export interface AppLinkPageProps {
  /** Tests only: the browser side of the sign-in ladder. */
  accessDeps?: AccessDeps;
}

export default function AppLinkPage(props: AppLinkPageProps = {}) {
  return (
    <LinkLangGate>
      <AppLink {...props} />
    </LinkLangGate>
  );
}

function AppLink({ accessDeps }: AppLinkPageProps) {
  const { id: idParam = '' } = useParams();
  const { t, i18n: i18 } = useTranslation();
  const rel = useRelativeTime();
  // The address as it arrived: the link's id, the case key if it came with it (it may have to be found, see the note above), and the shared case's id.
  const address = useMemo(() => (typeof window === 'undefined' ? { linkId: null, caseKey: null, teamCaseId: null } : readLinkAddress(idParam, window.location.search, window.location.hash)), [idParam]);
  const id = address.linkId ?? '';
  const valid = address.linkId !== null;
  const lang: 'en' | 'ar' = i18.language.startsWith('ar') ? 'ar' : 'en';
  const [phase, setPhase] = useState<Phase>(valid ? 'checking' : 'bad');

  const makeStore = useCallback((caseKey: string) => new LinkTeamStore({ api: createLinkApi(id), caseKey, linkId: id }), [id]);
  /** The store of the case: from the key in the address, or, once the owner's device found it, from the account. */
  const storeRef = useRef<LinkTeamStore | null>(address.caseKey ? makeStore(address.caseKey) : null);
  /** Did the key come from the address (so a key that does not open the case may still be put right from the account)? */
  const keyFromAddress = useRef(!!address.caseKey);
  /** The shared case's id, from the address or from the server (the link tells it): where "open in my CaseCapture app" goes. */
  const caseIdRef = useRef<string | null>(address.teamCaseId);
  /** The account that signed in on this page (from any sign-in answer, the page's own or the app's): its on-device storage is opened before the key is looked for (dbReady.ts). */
  const userIdRef = useRef<string | null>(null);
  useEffect(
    () =>
      onAuthPayload((p) => {
        userIdRef.current = p.user.id;
      }),
    [],
  );
  const deps = useMemo(() => accessDeps ?? browserAccessDeps(() => refreshSession(), isFramed()), [accessDeps]);

  const [shared, setShared] = useState<SharedCase | null>(null);
  const sharedRef = useRef<SharedCase | null>(null);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [shown, setShown] = useState<number | null>(null);
  const shownRef = useRef<number | null>(null);
  const frameEls = useRef(new Map<number, HTMLIFrameElement>());
  const keyRef = useRef(0);
  const mapRef = useRef<LinkPageMap | null>(null);
  const posRef = useRef<{ top: number; left: number } | null>(null);
  const sigRef = useRef('');
  const buildSeq = useRef(0);
  /** The language the page on screen was built in: a switch of language builds it again. */
  const builtLang = useRef<'en' | 'ar' | null>(null);
  const full = useRef(new Map<string, Blob>());
  const mounted = useRef(true);
  const busy = useRef(false);
  const [photoFor, setPhotoFor] = useState<{ stageId: string; stepKey: string } | null>(null);
  const [dxFor, setDxFor] = useState<number | null>(null);
  const [planFor, setPlanFor] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The loading screen of the link pages (index.html) covers this address too: it follows the page, and goes away when the case or a calm message is on screen.
  useEffect(() => {
    loaderSet(LOADER_APP_PCT, 'app');
  }, []);
  useEffect(() => {
    if (phase === 'checking') loaderSet(LOADER_DOWNLOAD_END - 10, 'download');
    else if (phase === 'open') loaderSet(LOADER_DOWNLOAD_END, 'unlock');
    else loaderFail();
  }, [phase]);

  /* ------------------------------ building the page ------------------------------ */

  const render = useCallback(
    async (s: SharedCase) => {
      const seq = ++buildSeq.current;
      builtLang.current = lang;
      const { html, map } = await buildLinkPage({ shared: s, lang, full: (p) => full.current.get(p.id) ?? null, restore: posRef.current });
      if (seq !== buildSeq.current || !mounted.current) return;
      mapRef.current = map;
      setFrames((cur) => [...cur, { key: ++keyRef.current, html }]);
    },
    [lang],
  );

  /** Read the case again; rebuild the page only when something it shows changed (or `force`). Throws what the store throws. */
  const refresh = useCallback(
    async (force = false) => {
      const store = storeRef.current;
      if (!store) return;
      const s = await store.open(id);
      if (!mounted.current) return;
      sharedRef.current = s;
      setShared(s);
      const sig = signatureOf(s);
      if (!force && sig === sigRef.current) return;
      sigRef.current = sig;
      await render(s);
    },
    [id, render],
  );

  /** What a failed call means for the page. */
  const fail = useCallback((e: unknown): 'gone' | 'signin' | 'offline' => {
    if (e instanceof TeamNotFound || (isApiError(e) && e.status === 404)) return 'gone';
    if (isApiError(e) && e.status === 401) return 'signin';
    return 'offline';
  }, []);

  /** The full-size pictures, downloaded a few at a time in the background; the page is rebuilt once with them. */
  const upgradePictures = useCallback(
    async (s: SharedCase) => {
      const store = storeRef.current;
      if (!store) return;
      const todo = s.photos.filter((p) => !full.current.has(p.id));
      if (!todo.length) return;
      const { shrinkImage } = await import('@/features/photos/shrink');
      let got = 0;
      const queue = [...todo];
      const worker = async () => {
        for (let p = queue.shift(); p && mounted.current; p = queue.shift()) {
          try {
            const blob = await store.photo(id, p.id);
            const small = await shrinkImage(blob, 1024, 0.72);
            full.current.set(p.id, small?.blob ?? blob);
            got++;
          } catch {
            /* the small picture stays */
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(PICTURE_POOL, queue.length) }, worker));
      if (got && mounted.current && sharedRef.current) await render(sharedRef.current);
    },
    [id, render],
  );

  /** The case is read for the first time and drawn. */
  const openCase = useCallback(async () => {
    try {
      // The key: from the address; when it did not arrive (or does not open the case), this device asks the account for it. Only the owner's device can.
      const fromAccount = async (): Promise<string | null> => {
        const got = await lookWithStorage({ userId: () => userIdRef.current ?? useSession.getState().user?.id ?? null, look: () => recoverLinkKey({ linkId: id, teamCaseId: caseIdRef.current, api: createLinkApi(id) }) });
        if (got.teamCaseId) caseIdRef.current = got.teamCaseId;
        return got.caseKey;
      };
      if (!storeRef.current) {
        const key = await fromAccount();
        if (!key) return setPhase('device');
        storeRef.current = makeStore(key);
        keyFromAddress.current = false;
      }
      try {
        await refresh(true);
      } catch (e) {
        if (!keyFromAddress.current || !isWrongKey(e)) throw e;
        const key = await fromAccount();
        if (!key) return setPhase('device');
        storeRef.current = makeStore(key);
        keyFromAddress.current = false;
        await refresh(true);
      }
      setPhase('open');
      if (sharedRef.current) void upgradePictures(sharedRef.current);
    } catch (e) {
      setPhase(fail(e));
    }
  }, [id, makeStore, refresh, fail, upgradePictures]);

  /* ------------------------------ the sign-in ladder ------------------------------ */

  const settle = useCallback(
    (r: AccessResult) => {
      if (r === 'ok') void openCase();
      else setPhase(r);
    },
    [openCase],
  );
  const begin = useCallback(async () => {
    setPhase('checking');
    settle(await tryAccess(deps));
  }, [deps, settle]);
  const ask = useCallback(async () => {
    setPhase('checking');
    settle(await askForStorage(deps));
  }, [deps, settle]);

  useEffect(() => {
    if (valid) void begin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valid]);

  // A switch of language (the bar's `EN | العربية`) builds the page again in the other language; the old one stays on screen until the new one is drawn.
  useEffect(() => {
    if (phase !== 'open' || !sharedRef.current || builtLang.current === lang) return;
    void render(sharedRef.current);
  }, [phase, lang, render]);

  // A person who signed in in another tab comes back to this one: look again by itself.
  useEffect(() => {
    if (phase !== 'signin') return;
    const back = () => {
      if (document.visibilityState === 'visible') void begin();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [phase, begin]);

  /* ------------------------------ news ------------------------------ */

  useEffect(() => {
    if (phase !== 'open') return;
    const look = () => {
      if (document.visibilityState !== 'visible' || busy.current) return;
      refresh().catch((e) => {
        const next = fail(e);
        if (next !== 'offline') setPhase(next);
      });
    };
    const timer = setInterval(look, LINK_POLL_MS);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [phase, refresh, fail]);

  /* ------------------------------ what the frame asks ------------------------------ */

  /** Write one entry of the link, then read the case again and redraw. Resolves false (after saying so) when it could not be saved. */
  const commit = useCallback(
    async (draft: EntryDraft): Promise<boolean> => {
      const store = storeRef.current;
      if (!store) return false;
      busy.current = true;
      try {
        await store.append(id, makeEntry(LINK_VIEWER, draft));
        await refresh(true);
        return true;
      } catch (e) {
        const next = fail(e);
        if (next === 'gone' || next === 'signin') setPhase(next);
        else toast(t('team.link.page.failed'), { tone: 'error' });
        return false;
      } finally {
        busy.current = false;
      }
    },
    [id, refresh, fail, t],
  );

  const stepText = useCallback((stage: string, key: string): string => {
    const s = sharedRef.current;
    if (!s) return key;
    return deriveJourney(s.body, s.specialty).stages.find((x) => x.id === stage)?.steps.find((x) => x.key === key)?.text ?? key;
  }, []);

  const tick = useCallback(
    async (stage: string, step: string, to: 'done' | 'planned') => {
      const name = stepText(stage, step);
      if (!(await commit(tickDraft(stage, step, to, Date.now())))) return;
      const back = to === 'done' ? 'planned' : 'done';
      toast(t(to === 'done' ? 'team.link.page.tickDone' : 'team.link.page.tickUndone', { step: name }), {
        tone: 'ok',
        action: {
          label: t('team.link.page.undo'),
          run: () => void commit(tickDraft(stage, step, back, Date.now())).then((ok) => ok && toast(t('team.link.page.undone'), { tone: 'ok' })),
        },
      });
    },
    [commit, stepText, t],
  );

  const act = useCallback(
    (req: EditRequest) => {
      if (busy.current) return;
      switch (req.action) {
        case 'tick':
          void tick(req.stage, req.step, req.to);
          break;
        case 'stepPhoto':
          setPhotoFor({ stageId: req.stage, stepKey: req.step });
          break;
        case 'plan':
          setPlanFor(req.row);
          break;
        case 'dxPhoto':
          setDxFor(req.line);
          break;
      }
    },
    [tick],
  );

  // Messages from the page in the frame. Only from the frame on screen, only the exact shapes, only for buttons the page has.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const el = shownRef.current === null ? undefined : frameEls.current.get(shownRef.current);
      if (!el || !e.source || e.source !== el.contentWindow) return;
      const pos = readPosMessage(e.data);
      if (pos) {
        posRef.current = pos;
        return;
      }
      const map = mapRef.current;
      const req = map ? readEditMessage(e.data, map) : null;
      if (req) act(req);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [act]);

  /* ------------------------------ the sheets ------------------------------ */

  const stages = useMemo<StageView[]>(() => (shared ? deriveJourney(shared.body, shared.specialty).stages : []), [shared]);
  const photoStage = photoFor ? stages.find((x) => x.id === photoFor.stageId) : undefined;
  const planRow = planFor && shared ? shared.body.plan.find((r) => r.id === planFor) : undefined;
  const dxLine = dxFor !== null ? (mapRef.current?.dx[dxFor] ?? null) : null;
  const dxStage = useMemo(() => ({ id: DIAGNOSIS_STAGE, title: dxLine?.text ?? '', steps: [] }) as unknown as StageView, [dxLine?.text]);
  const leadName = shared?.lead.name ?? '';

  const sendPlan = async (rowId: string, change: { add: string[]; remove: string[] }): Promise<boolean> => {
    const row = shared?.body.plan.find((r) => r.id === rowId);
    const reason = t('team.link.sheet.reason');
    if (!(await commit(planDraft(uid(12), rowId, change, reason)))) return false;
    const label = row?.label ?? '';
    toast(t('team.link.page.planChanged', { row: label }), {
      tone: 'ok',
      action: {
        label: t('team.link.page.undo'),
        run: () => void commit(planDraft(uid(12), rowId, inversePlan({ add: change.add, remove: change.remove }), reason)).then((ok) => ok && toast(t('team.link.page.undone'), { tone: 'ok' })),
      },
    });
    return true;
  };

  const sendPhoto = async (input: { stageId: string; stepKey?: string; role: 'before' | 'during' | 'after'; file: File }, pointKey?: string): Promise<void> => {
    const store = storeRef.current;
    if (!store) return;
    busy.current = true;
    try {
      await store.addPhoto(id, { ...input, ...(pointKey ? { pointKey } : {}) });
      await refresh(true);
      toast(t('team.link.page.photoAdded'), { tone: 'ok' });
    } catch (e) {
      const next = fail(e);
      if (next === 'gone' || next === 'signin') setPhase(next);
      throw e;
    } finally {
      busy.current = false;
    }
  };

  /* ------------------------------ drawing ------------------------------ */

  const shell = (children: ReactNode) => (
    <div className="min-h-dvh bg-bg text-ink">
      {children}
      <ToastHost />
    </div>
  );
  const calm = (icon: ReactNode, title: string, body: string, action?: ReactNode) =>
    shell(
      <div className="mx-auto max-w-md px-4 py-10" data-testid={`link-state-${phase}`}>
        <EmptyState icon={icon} title={title} body={body} action={action} />
      </div>,
    );
  const openTop = (href: string) => window.open(href, '_blank', 'noopener');
  const wholeAddress = (): string => {
    const c = caseIdRef.current;
    return c ? `/cases/shared/${c}` : `${window.location.pathname}${window.location.search}${window.location.hash}`;
  };

  switch (phase) {
    case 'bad':
      return calm(<TriangleAlert className="size-7" aria-hidden />, t('team.link.bad.title'), t('team.link.bad.body'));
    case 'gone':
      return calm(
        <Lock className="size-7" aria-hidden />,
        t('team.link.gone.title'),
        t('team.link.gone.body'),
        <Button variant="primary" icon={<ExternalLink className="size-4" aria-hidden />} onClick={() => openTop('/')} data-testid="link-open-app">
          {t('team.link.gone.open')}
        </Button>,
      );
    case 'offline':
      return calm(
        <WifiOff className="size-7" aria-hidden />,
        t('team.link.offline.title'),
        t('team.link.offline.body'),
        <Button variant="primary" onClick={() => void begin()}>
          {t('common.retry')}
        </Button>,
      );
    case 'signin':
      return calm(
        <LogIn className="size-7" aria-hidden />,
        t('team.link.signin.title'),
        t('team.link.signin.body'),
        <div className="flex flex-col items-center gap-2">
          <Button variant="primary" icon={<ExternalLink className="size-4" aria-hidden />} onClick={() => openTop('/login')} data-testid="link-signin">
            {t('team.link.signin.open')}
          </Button>
          <Button variant="ghost" onClick={() => void begin()} data-testid="link-signin-again">
            {t('team.link.signin.again')}
          </Button>
        </div>,
      );
    case 'storage':
      return calm(
        <ShieldCheck className="size-7" aria-hidden />,
        t('team.link.storage.title'),
        t('team.link.storage.body'),
        <Button variant="primary" onClick={() => void ask()} data-testid="link-storage">
          {t('team.link.storage.go')}
        </Button>,
      );
    case 'cannot':
      return calm(
        <AppWindow className="size-7" aria-hidden />,
        t('team.link.cannot.title'),
        t('team.link.cannot.body'),
        <Button variant="primary" icon={<ExternalLink className="size-4" aria-hidden />} onClick={() => openTop(wholeAddress())} data-testid="link-open-in-app">
          {t('team.link.cannot.open')}
        </Button>,
      );
    case 'device':
      return calm(
        <Smartphone className="size-7" aria-hidden />,
        t('team.link.device.title'),
        t('team.link.device.body'),
        <div className="flex flex-col items-center gap-2">
          {caseIdRef.current ? (
            <Button variant="primary" icon={<ExternalLink className="size-4" aria-hidden />} onClick={() => openTop(wholeAddress())} data-testid="link-open-in-app">
              {t('team.link.cannot.open')}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={() => void begin()} data-testid="link-device-again">
            {t('common.retry')}
          </Button>
        </div>,
      );
    case 'checking':
      return shell(
        <div role="status" aria-busy aria-label={t('team.link.checking')} className="grid min-h-dvh place-items-center" data-testid="link-checking">
          <span className="size-8 animate-spin rounded-full border-2 border-line border-t-accent motion-reduce:animate-none" aria-hidden />
        </div>,
      );
    case 'open': {
      const changed = shared ? changedAtOf(shared) : null;
      return shell(
        <div className="flex h-dvh flex-col" data-testid="link-frame">
          <div className="flex min-h-11 items-center gap-2 border-b border-line bg-surface ps-3 pe-1 text-[13px] text-ink-3" data-link-bar>
            <span className="min-w-0 flex-1 truncate" data-testid="link-updated">
              {changed !== null ? t('team.link.page.updated', { when: rel(changed) }) : ''}
            </span>
            <LinkLangSwitch lang={lang} onChange={(l) => void chooseLinkLang(l)} />
            <button
              type="button"
              onClick={() => {
                refresh().catch((e) => {
                  const next = fail(e);
                  if (next !== 'offline') setPhase(next);
                  else toast(t('team.link.page.offline'), { tone: 'error' });
                });
              }}
              aria-label={t('team.link.page.refresh')}
              title={t('team.link.page.refresh')}
              className="grid size-11 shrink-0 place-items-center rounded-lg text-ink-2 hover:bg-surface-2 hover:text-ink"
              data-testid="link-refresh"
            >
              <RefreshCw className="size-4" aria-hidden />
            </button>
          </div>
          <div className="relative min-h-0 flex-1 bg-white">
            {frames.map((f) => (
              <iframe
                key={f.key}
                ref={(el) => {
                  if (el) frameEls.current.set(f.key, el);
                  else frameEls.current.delete(f.key);
                }}
                title={t('team.link.page.frame')}
                sandbox="allow-scripts"
                srcDoc={f.html}
                data-frame={f.key}
                className={`absolute inset-0 h-full w-full border-0 bg-white ${shown !== null && shown !== f.key ? 'invisible' : ''}`}
                onLoad={() => {
                  shownRef.current = f.key;
                  setShown(f.key);
                  setFrames((cur) => cur.filter((x) => x.key >= f.key));
                  afterPaint(loaderDone);
                }}
              />
            ))}
          </div>
          <PlanLineSheet
            open={!!planRow}
            onOpenChange={(o) => !o && setPlanFor(null)}
            label={planRow?.label ?? ''}
            values={planRow?.values ?? []}
            onSend={(change) => sendPlan(planFor!, change)}
          />
          <AddPhotoSheet
            open={!!photoFor && !!photoStage}
            onOpenChange={(o) => !o && setPhotoFor(null)}
            stage={photoStage}
            initialStepKey={photoFor?.stepKey ?? ''}
            lead={leadName}
            send={(input) => sendPhoto(input)}
          />
          <AddPhotoSheet
            open={dxFor !== null && !!dxLine}
            onOpenChange={(o) => !o && setDxFor(null)}
            stage={dxStage}
            title={t('team.link.dxPhoto.title', { what: dxLine?.text ?? '' })}
            hideWhen
            lead={leadName}
            send={(input) => sendPhoto({ ...input, stageId: DIAGNOSIS_STAGE, role: 'during' }, dxLine?.point)}
          />
        </div>,
      );
    }
  }
}
