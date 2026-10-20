import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSession } from '@/features/auth/session';
import { toast } from '@/ui/overlays';
import { readChartCore } from './charts/read';
import type { ChartEditDraft } from './charts/types';
import { uid } from '@/lib/text';
import { applyDecision, makeEntry, mergeJournals, teamView, type Author, type EntryDraft, type JournalEntry, type ProposalView, type TeamView } from './journal';
import { TeamChartError, TeamLocked, TeamNotFound, type SharedCase, type SharedCaseSummary, type TeamStore } from './store';
import { useTeamNudge } from './cache';
import { ServerTeamStore } from './serverStore';
import { announceTurn, stageCompletedBy } from './turn';

/** Where the team screens get their data: the real store of the signed-in dentist, unless `setTeamStore` plugs another in (what the tests do, with the sample store). */
let override: TeamStore | null = null;
export function setTeamStore(store: TeamStore | null): void {
  override = store;
}

const stores = new Map<string, ServerTeamStore>();

/**
 * Inside another company's system (the link for another app, route `/e/:id`) the screens below this provider talk to the link's own store and speak as the link's pseudo colleague - also when a
 * dentist happens to be signed in in the same browser (the link is still just the link there).
 */
export const TeamFrameContext = createContext<{ store: TeamStore; viewer: Author } | null>(null);

/** The signed-in dentist, as the team sees them. */
export function useViewer(): Author {
  const user = useSession((s) => s.user);
  const frame = useContext(TeamFrameContext);
  return useMemo(() => frame?.viewer ?? { userId: user?.id ?? 'local', name: user?.name?.trim() || 'Dr. You' }, [frame, user?.id, user?.name]);
}

export function useTeamStore(): TeamStore {
  const viewer = useViewer();
  const frame = useContext(TeamFrameContext);
  return useMemo(() => {
    if (frame) return frame.store;
    if (override) return override;
    const key = `${viewer.userId}|${viewer.name}`;
    let s = stores.get(key);
    if (!s) stores.set(key, (s = new ServerTeamStore({ viewer })));
    return s;
  }, [viewer, frame]);
}

export type Loaded<T> = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; data: T };

/** The list of shared cases, with loading and error states and a way to try again. With `enabled` false (a screen that wants it only while the team switch is on) the store is never asked. */
export function useSharedList(enabled = true): { state: Loaded<SharedCaseSummary[]>; reload: () => void } {
  const store = useTeamStore();
  const [state, setState] = useState<Loaded<SharedCaseSummary[]>>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // The pulse, the network coming back, an accepted invitation or a stored key moves this: the list looks again without going back to "loading".
  const nudge = useTeamNudge((s) => s.n);
  const ask = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let busy = false;
    let again = false;
    // Only the first load and an explicit retry show the loading state: a quiet refresh keeps what is on screen until the new list arrives.
    setState((s) => (s.kind === 'ready' && attempt === 0 ? s : { kind: 'loading' }));
    // One look at a time. A nudge that comes while a look runs asks for exactly one more after it, and a look that finished is ALWAYS shown. (Every nudge
    // used to throw the running look's answer away and start another on top of it: on a slow phone with several nudges in a row the answer never came,
    // and the page stayed on its grey cards.)
    const look = async (): Promise<void> => {
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        const data = await store.listShared();
        if (alive) setState({ kind: 'ready', data });
      } catch {
        if (alive) setState((s) => (s.kind === 'ready' ? s : { kind: 'error' }));
      } finally {
        busy = false;
        if (alive && again) {
          again = false;
          void look();
        }
      }
    };
    ask.current = () => void look();
    // What this device already knows is shown at once (nothing is asked from the server for it); the look that follows replaces it.
    void store
      .knownShared?.()
      .then((known) => {
        if (alive && known.length) setState((s) => (s.kind === 'loading' ? { kind: 'ready', data: known } : s));
      })
      .catch(() => undefined);
    void look();
    return () => {
      alive = false;
      ask.current = null;
    };
  }, [store, attempt, enabled]);
  const firstNudge = useRef(nudge);
  useEffect(() => {
    if (nudge === firstNudge.current) return;
    firstNudge.current = nudge;
    ask.current?.();
  }, [nudge]);
  return { state, reload: () => setAttempt((n) => n + 1) };
}

export type CaseState = { kind: 'loading' } | { kind: 'error' } | { kind: 'missing' } | { kind: 'ready'; data: SharedCase };

export interface SharedCaseApi {
  state: CaseState;
  view: TeamView | null;
  viewer: Author;
  reload: () => void;
  /**
   * Write an entry of the viewer's own: shown at once, taken back (with a message) when it could not be saved. A comment draft may carry `mentions` (account ids):
   * they travel beside the sealed entry, never inside the entry's own words. A tick that finishes a stage tells the colleagues who are next (quietly, once).
   */
  write: (draft: EntryDraft) => Promise<boolean>;
  /** The lead decides on a suggestion; when accepted, the case itself is changed on this device. */
  decide: (proposal: ProposalView, decision: 'accepted' | 'declined', note?: string) => Promise<boolean>;
  /**
   * A colleague the lead allowed to edit the tooth charts writes ONE batch (everything of one pop-up session). It shows at once as waiting for the lead, and is taken
   * back (with a message) when it could not be saved (no permission included). Resolves the batch's `chartId`, or null.
   */
  writeChart: (batch: ChartEditDraft) => Promise<string | null>;
  /** The lead approves or refuses a batch: the real case changes on this device (approve), and the colleague is told. Resolves whether it worked. */
  decideChart: (chartId: string, decision: 'accepted' | 'declined', note?: string) => Promise<boolean>;
  /** The moment the viewer last opened this case before now (ms; 0 = never): what is newer than this is "new". */
  since: number;
  /** Comments, suggestions and decisions by others since `since`. */
  unread: number;
  /** The case could not be opened because this device has no key for it (the invite link was never opened here): `state` is 'error' then. */
  locked: boolean;
}

/**
 * One shared case, read through the store and folded into the team's view. Every write is optimistic and never blocks the screen. The case reloads on its
 * own (quietly, nothing flickers) when the pulse says something changed, and what the viewer wrote while a reload was running is never lost from the screen.
 * `since` (when given) overrides the store's own "last opened" moment.
 */
export function useSharedCase(id: string, since?: number): SharedCaseApi {
  const { t } = useTranslation();
  const store = useTeamStore();
  const viewer = useViewer();
  const [state, setState] = useState<CaseState>({ kind: 'loading' });
  const [locked, setLocked] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const nudge = useTeamNudge((s) => s.n);
  const stateRef = useRef(state);
  stateRef.current = state;
  /** What the viewer wrote on this screen: kept until a reload brings it back from the store (so a reload that started before the write cannot take it off the screen). */
  const mine = useRef(new Map<string, JournalEntry>());
  const lastAttempt = useRef(attempt);

  const ask = useRef<(() => void) | null>(null);
  useEffect(() => {
    let alive = true;
    let busy = false;
    let again = false;
    // The first load, a retry and a change of case show "loading"; a nudge reloads quietly.
    const quietFirst = lastAttempt.current === attempt && stateRef.current.kind === 'ready' && stateRef.current.data.id === id;
    lastAttempt.current = attempt;
    if (!quietFirst) {
      setState({ kind: 'loading' });
      setLocked(false);
    }
    // One load at a time. A nudge that comes while a load runs asks for exactly one more after it, and a load that finished is ALWAYS shown. (Every nudge
    // used to throw the running load's answer away and start another on top of it; opening a case causes nudges itself, so on a slow phone or tablet the
    // answer never came and the page stayed on its empty loading frame.)
    const load = async (quiet: boolean): Promise<void> => {
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        const data = await store.open(id);
        if (alive) {
          const have = new Set(data.journals.flat().map((e) => e.id));
          for (const k of [...mine.current.keys()]) if (have.has(k)) mine.current.delete(k);
          const extra = [...mine.current.values()];
          setLocked(false);
          setState({ kind: 'ready', data: extra.length ? { ...data, journals: [...data.journals, extra] } : data });
        }
      } catch (e: unknown) {
        if (alive) {
          setLocked(e instanceof TeamLocked);
          // A quiet reload that fails keeps what is on screen.
          setState((cur) => (quiet && cur.kind === 'ready' && !(e instanceof TeamNotFound) ? cur : { kind: e instanceof TeamNotFound ? 'missing' : 'error' }));
        }
      } finally {
        busy = false;
        if (alive && again) {
          again = false;
          void load(true);
        }
      }
    };
    ask.current = () => void load(true);
    void load(quietFirst);
    return () => {
      alive = false;
      ask.current = null;
    };
  }, [store, id, attempt]);
  const caseNudge = useRef(nudge);
  useEffect(() => {
    if (nudge === caseNudge.current) return;
    caseNudge.current = nudge;
    ask.current?.();
  }, [nudge]);

  const seen = since ?? (state.kind === 'ready' ? (state.data.seenAt ?? 0) : 0);

  const view = useMemo(() => {
    if (state.kind !== 'ready') return null;
    const c = state.data;
    return teamView(c.body, c.specialty, c.members, mergeJournals(c.journals), viewer.userId, { since: seen });
  }, [state, viewer.userId, seen]);

  const patch = useCallback((fn: (c: SharedCase) => SharedCase) => setState((s) => (s.kind === 'ready' ? { kind: 'ready', data: fn(s.data) } : s)), []);

  const write = useCallback(
    async (draft: EntryDraft): Promise<boolean> => {
      // The mentions are not part of the entry (they are ids for the server's bell notices); the entry is what everyone reads.
      const { mentions, ...plain } = draft as EntryDraft & { mentions?: string[] };
      const entry: JournalEntry = makeEntry(viewer, plain as EntryDraft);
      const before = stateRef.current;
      mine.current.set(entry.id, entry);
      patch((c) => ({ ...c, journals: [...c.journals, [entry]] }));
      try {
        await store.append(id, entry, mentions?.length ? { mentions } : undefined);
        // A tick that finished a stage: the colleagues who are next hear about it. Fire and forget; it never blocks, toasts or fails the tick.
        if (before.kind === 'ready') {
          const done = stageCompletedBy(before.data, entry, viewer.userId);
          if (done) void announceTurn(store, id, done.stageId, done.recipients);
        }
        return true;
      } catch (e) {
        mine.current.delete(entry.id);
        patch((c) => ({ ...c, journals: c.journals.map((j) => j.filter((x) => x.id !== entry.id)) }));
        // A tooth-chart batch that was refused says why in plain words (no permission, too big); anything else is the general message.
        toast(e instanceof TeamChartError && (e.why === 'not_allowed' || e.why === 'too_big') ? t(`team.charts.err.${e.why}`) : t('team.error.write'), { tone: 'error' });
        return false;
      }
    },
    [store, id, viewer, patch, t],
  );

  const decide = useCallback(
    async (proposal: ProposalView, decision: 'accepted' | 'declined', note?: string): Promise<boolean> => {
      const before = stateRef.current;
      const ok = await write({ type: 'proposal_decision', proposalId: proposal.proposalId, decision, ...(note?.trim() ? { note: note.trim() } : {}) });
      if (!ok || decision !== 'accepted' || before.kind !== 'ready') return ok;
      const next = applyDecision(before.data.body, before.data.specialty, { ...proposal, state: 'accepted' }, Date.now());
      if (next === before.data.body) return true;
      patch((c) => ({ ...c, body: next }));
      try {
        await store.applyAccepted(id, proposal);
      } catch {
        patch((c) => ({ ...c, body: before.data.body }));
        toast(t('team.error.write'), { tone: 'error' });
        return false;
      }
      return true;
    },
    [write, patch, store, id, t],
  );

  const writeChart = useCallback(
    async (batch: ChartEditDraft): Promise<string | null> => {
      const core = readChartCore(batch as unknown as Record<string, unknown>, batch.side);
      if (!core) return null;
      const chartId = uid(12);
      return (await write({ type: 'chart_edit', chartId, side: batch.side, ...core })) ? chartId : null;
    },
    [write],
  );

  const decideChart = useCallback(
    async (chartId: string, decision: 'accepted' | 'declined', note?: string): Promise<boolean> => {
      try {
        await store.decideChartEdit(id, chartId, decision, note);
        return true;
      } catch {
        toast(t('team.error.write'), { tone: 'error' });
        return false;
      }
    },
    [store, id, t],
  );

  return { state, view, viewer, reload: () => setAttempt((n) => n + 1), write, decide, writeChart, decideChart, since: seen, unread: view?.unread ?? 0, locked };
}
