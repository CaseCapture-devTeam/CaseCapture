import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useRouteError } from 'react-router-dom';
import { LifeBuoy, RefreshCw, TriangleAlert } from 'lucide-react';
import { isFramed, useAppUpdate } from '@/app/appUpdate';
import { isChunkLoadError, recoverFromChunkTrouble } from '@/app/chunkRecovery';
import { Button } from './primitives';
import { SectionFold } from './fold';
import { reportAppError } from '@/features/issues/reporting';
import { recordEvent } from '@/features/diagnostics/session';

const errorText = (e: unknown): string => {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
};

/**
 * What the dentist sees instead of a dead page when something breaks while drawing a screen. It says, in plain words,
 * that the cases are safe, and offers the two ways out. `inline` is for a single page inside the app shell (the side
 * menu stays), otherwise the whole window is used.
 */
export function ErrorScreen({ error, inline = false }: { error?: unknown; inline?: boolean }) {
  // A part of the app that is gone from the server (this page is older than the newest version) is not an error the dentist caused or should see.
  if (error !== undefined && isChunkLoadError(error)) return <UpdatingScreen error={error} inline={inline} />;
  return <ErrorScreenBody error={error} inline={inline} />;
}

/** After this long without a way to update, the plain error screen (with Reload) takes over so nobody is left waiting. */
export const UPDATING_GIVE_UP_MS = 20 * 1000;

/**
 * "Getting the latest version…": what the dentist sees instead of an error when this page is older than the server and a screen could not be
 * loaded. It switches the new version on at the first safe moment and the page comes back at the same address (see app/chunkRecovery.ts).
 */
export function UpdatingScreen({ error, inline = false }: { error?: unknown; inline?: boolean }) {
  const { t } = useTranslation();
  const problem = useAppUpdate((s) => s.problem);
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    const stop = recoverFromChunkTrouble();
    const giveUp = setTimeout(() => setGaveUp(true), UPDATING_GIVE_UP_MS);
    return () => {
      stop();
      clearTimeout(giveUp);
    };
  }, []);
  if (gaveUp) return <ErrorScreenBody error={error} inline={inline} />;
  return (
    <div className={inline ? 'grid min-h-[60dvh] place-items-center px-5 py-10' : 'grid min-h-dvh place-items-center bg-bg px-5 py-10 text-ink'}>
      <div role="status" aria-live="polite" className="flex flex-col items-center gap-3 text-center">
        <RefreshCw className="size-6 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
        <p className="text-[15px] font-semibold text-ink">{t('errorScreen.updating', 'Getting the latest version…')}</p>
        {problem === 'offline' && <p className="max-w-xs text-[13.5px] leading-snug text-ink-3">{t('errorScreen.updatingOffline', 'You are offline. Connect to the internet and this page will finish loading.')}</p>}
      </div>
    </div>
  );
}

function ErrorScreenBody({ error, inline = false }: { error?: unknown; inline?: boolean }) {
  const { t } = useTranslation();
  const detail = error === undefined ? '' : errorText(error);
  // (Inside a frame of another site - the link for another app - "Back to cases" would lead into the app's own sign-in inside the box: only Reload is offered there.)
  const framed = isFramed();
  return (
    <div className={inline ? 'grid min-h-[60dvh] place-items-center px-5 py-10' : 'grid min-h-dvh place-items-center bg-bg px-5 py-10 text-ink'}>
      <div role="alert" className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 text-center shadow-md sm:p-8">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-danger-soft text-danger">
          <TriangleAlert className="size-7" aria-hidden />
        </span>
        <h1 className="mt-4 text-[20px] font-bold tracking-[-0.01em] text-ink">{t('errorScreen.title', 'Something went wrong')}</h1>
        <p className="mt-2 text-[14.5px] leading-relaxed text-ink-2">
          {t('errorScreen.body', 'Your cases are safe on this device. Reload the page and carry on, or go back to your cases.')}
        </p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button variant="primary" size="lg" icon={<RefreshCw className="size-4" />} onClick={() => window.location.reload()}>
            {t('errorScreen.reload', 'Reload')}
          </Button>
          {!framed && (
            <Button size="lg" icon={<LifeBuoy className="size-4" />} onClick={() => window.location.assign('/cases')}>
              {t('errorScreen.back', 'Back to cases')}
            </Button>
          )}
        </div>
        {detail && (
          <SectionFold variant="plain" level={3} keepMounted="always" title={t('errorScreen.details', 'Technical details')} titleClassName="text-[13px] font-semibold text-ink-3" className="mt-5 text-start">
            <p dir="ltr" className="mt-1 break-words rounded-lg bg-surface-2 p-3 text-[12.5px] text-ink-2 [overflow-wrap:anywhere]">
              {detail}
            </p>
          </SectionFold>
        )}
      </div>
    </div>
  );
}

interface Props {
  children: ReactNode;
  inline?: boolean;
  /** When this changes (e.g. the page address), a boundary that caught an error tries to show its children again. */
  resetKey?: unknown;
}
interface State {
  error: unknown;
  failed: boolean;
}

/** Catches errors thrown while drawing anything below it and shows `ErrorScreen`. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: undefined, failed: false };

  static getDerivedStateFromError(error: unknown): State {
    return { error, failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('The screen crashed', error, info.componentStack);
    // A broken screen is reported (name, scrubbed message, the screen as a pattern, component names) when the dentist's switch allows it. A part of the app that is merely older than the server is not a crash.
    if (!isChunkLoadError(error)) {
      recordEvent({ name: 'app.crash', status: 'error', detail: error instanceof Error ? error.name : 'render' });
      reportAppError(error, info.componentStack);
    }
  }

  componentDidUpdate(prev: Props) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ error: undefined, failed: false });
  }

  render() {
    if (this.state.failed) return <ErrorScreen error={this.state.error} inline={this.props.inline} />;
    return this.props.children;
  }
}

/** A page-level boundary that recovers by itself when the dentist navigates somewhere else. */
export function PageBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary inline resetKey={pathname}>
      {children}
    </ErrorBoundary>
  );
}

/** The router's `errorElement`: an error thrown by a route (render, loader) lands here. */
export function RouteError() {
  const error = useRouteError();
  console.error('A route failed', error);
  useEffect(() => {
    if (!isChunkLoadError(error)) {
      recordEvent({ name: 'app.route_crash', status: 'error', detail: error instanceof Error ? error.name : 'route' });
      reportAppError(error);
    }
  }, [error]);
  return <ErrorScreen error={error} />;
}
