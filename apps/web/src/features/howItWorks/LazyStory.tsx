import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';

/**
 * The story on the sign-in screens, loaded on its own so the form never waits for it: the code is fetched only once the browser is
 * idle (after the form is up), and while it loads - or if it cannot load (offline) - the same-sized empty box stays, so nothing moves.
 * This file is tiny on purpose: it is the only part of the story that ships with the sign-in page.
 */
const StoryEmbed = lazy(() => import('./StoryEmbed'));

/**
 * What stands in the same place while the story loads: exactly the same boxes (so nothing moves when it arrives), no content.
 * The panel's picture is an empty hero-gradient frame; the strip is the empty card.
 */
function StoryEmbedSkeleton({ variant }: { variant: 'panel' | 'strip' }) {
  if (variant === 'panel') {
    return (
      <div data-testid="story-embed-skeleton" aria-hidden="true">
        <div className="aspect-[9/7] w-full rounded-[20px] bg-white/[0.06]" />
        <div className="mt-4 min-h-[8.75rem]" />
        <div className="-mt-1 h-11" />
      </div>
    );
  }
  return (
    <div data-testid="story-embed-skeleton" aria-hidden="true" className="flex gap-2.5 rounded-2xl bg-grad-hero p-1.5 shadow-md">
      <div className="h-[5rem] w-[6.5rem] shrink-0 rounded-xl bg-white/[0.06]" />
      <div className="h-[5.25rem] flex-1" />
    </div>
  );
}

/** True once the page has had a moment to become interactive (the browser is idle, or a short timer for browsers without idle callbacks). */
function useAfterIdle(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(() => setReady(true), { timeout: 1200 });
      return () => window.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(() => setReady(true), 200);
    return () => window.clearTimeout(id);
  }, []);
  return ready;
}

/** A story that fails to load must never break the sign-in page: it simply stays the empty box. */
export class Quiet extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function LazyStory({ variant }: { variant: 'panel' | 'strip' }) {
  const ready = useAfterIdle();
  const empty = <StoryEmbedSkeleton variant={variant} />;
  if (!ready) return empty;
  return (
    <Quiet fallback={empty}>
      <Suspense fallback={empty}>
        <StoryEmbed variant={variant} />
      </Suspense>
    </Quiet>
  );
}
