import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AppWindow, ExternalLink, Lock, LogIn, RefreshCw, ShieldCheck, TriangleAlert, WifiOff } from 'lucide-react';
import { TEAM_LINK_ID_RE } from '@casecapture/shared';
import i18n, { applyDir, type Lang } from '@/i18n';
import { isApiError, refreshSession } from '@/features/auth/api';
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
import { buildLinkPage, changedAtOf, type LinkPageMap } from './buildPage';
import { parseLinkFragment, teamCaseFromSearch } from './crypto';
import { inversePlan, planDraft, readEditMessage, readPosMessage, tickDraft, type EditRequest } from './editMessages';
import { PlanLineSheet } from './PlanLineSheet';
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
 * `?lang=ar` or `?lang=en` in the address picks the language (the clinic's system can set it); otherwise the browser's own.
 */

type Phase = 'bad' | 'checking' | 'signin' | 'storage' | 'cannot' | 'gone' | 'offline' | 'open';

/** The language the address asks for, if any. */
function langFromAddress(search: string): 'en' | 'ar' | null {
  const v = new URLSearchParams(search).get('lang');
  return v === 'ar' || v === 'en' ? v : null;
}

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

export default function AppLinkPage({ accessDeps }: AppLinkPageProps = {}) {
  const { id = '' } = useParams();
  const { t, i18n: i18 } = useTranslation();
  const rel = useRelativeTime();
  const fragment = useMemo(() => (typeof window === 'undefined' ? null : parseLinkFragment(window.location.hash)), []);
  const valid = TEAM_LINK_ID_RE.test(id) && fragment !== null;
  const lang: 'en' | 'ar' = i18.language.startsWith('ar') ? 'ar' : 'en';
  const [phase, setPhase] = useState<Phase>(valid ? 'checking' : 'bad');

  const store = useMemo(() => (fragment ? new LinkTeamStore({ api: createLinkApi(id), caseKey: fragment.caseKey, linkId: id }) : null), [fragment, id]);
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

  // The language comes first: the page is built in it, so nothing starts before the address's language (if it names one) is in place.
  const [langReady, setLangReady] = useState(() => {
    const want = langFromAddress(typeof window === 'undefined' ? '' : window.location.search);
    return !want || want === i18n.language;
  });
  useEffect(() => {
    const want = langFromAddress(window.location.search);
    // (Only for this page: nothing is saved and nothing goes to an account - a dentist who happens to be signed in here keeps their own language.)
    if (want && want !== i18n.language) {
      void i18n.changeLanguage(want).finally(() => {
        applyDir(want as Lang);
        setLangReady(true);
      });
    } else setLangReady(true);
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
    [store, id, render],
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
    [store, id, render],
  );

  /** The case is read for the first time and drawn. */
  const openCase = useCallback(async () => {
    try {
      await refresh(true);
      setPhase('open');
      if (sharedRef.current) void upgradePictures(sharedRef.current);
    } catch (e) {
      setPhase(fail(e));
    }
  }, [refresh, fail, upgradePictures]);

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
    if (valid && langReady) void begin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valid, langReady]);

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
    [store, id, refresh, fail, t],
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
    const c = teamCaseFromSearch(window.location.search);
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
          <div className="flex min-h-11 items-center justify-between gap-3 border-b border-line bg-surface px-3 text-[13px] text-ink-3">
            <span data-testid="link-updated">{changed !== null ? t('team.link.page.updated', { when: rel(changed) }) : ''}</span>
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
              className="grid size-11 place-items-center rounded-lg text-ink-2 hover:bg-surface-2 hover:text-ink"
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
