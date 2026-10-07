import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSession } from '@/features/auth/session';
import { toast } from '@/ui/overlays';
import { applyDecision, makeEntry, mergeJournals, teamView, type Author, type EntryDraft, type JournalEntry, type ProposalView, type TeamView } from './journal';
import { SampleTeamStore, TeamNotFound, type SharedCase, type SharedCaseSummary, type TeamStore } from './store';
import { getSpecialty } from '@/app/stores';

/** Where the team screens get their data. Today that is the sample store; `setTeamStore` is how a test (and, later, the real adapter) plugs in. */
let override: TeamStore | null = null;
export function setTeamStore(store: TeamStore | null): void {
  override = store;
}

const samples = new Map<string, SampleTeamStore>();

/** The signed-in dentist, as the team sees them. */
export function useViewer(): Author {
  const user = useSession((s) => s.user);
  return useMemo(() => ({ userId: user?.id ?? 'local', name: user?.name?.trim() || 'Dr. You' }), [user?.id, user?.name]);
}

export function useTeamStore(): TeamStore {
  const viewer = useViewer();
  return useMemo(() => {
    if (override) return override;
    const key = `${viewer.userId}|${viewer.name}`;
    let s = samples.get(key);
    if (!s) samples.set(key, (s = new SampleTeamStore(viewer)));
    return s;
  }, [viewer]);
}

export type Loaded<T> = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; data: T };

/** The list of shared cases, with loading and error states and a way to try again. */
export function useSharedList(): { state: Loaded<SharedCaseSummary[]>; reload: () => void } {
  const store = useTeamStore();
  const [state, setState] = useState<Loaded<SharedCaseSummary[]>>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setState({ kind: 'loading' });
    store.listShared().then(
      (data) => live && setState({ kind: 'ready', data }),
      () => live && setState({ kind: 'error' }),
    );
    return () => {
      live = false;
    };
  }, [store, attempt]);
  return { state, reload: () => setAttempt((n) => n + 1) };
}

export type CaseState = { kind: 'loading' } | { kind: 'error' } | { kind: 'missing' } | { kind: 'ready'; data: SharedCase };

export interface SharedCaseApi {
  state: CaseState;
  view: TeamView | null;
  viewer: Author;
  reload: () => void;
  /** Write an entry of the viewer's own: shown at once, taken back (with a message) when it could not be saved. */
  write: (draft: EntryDraft) => Promise<boolean>;
  /** The lead decides on a suggestion; when accepted, the case itself is changed on this device. */
  decide: (proposal: ProposalView, decision: 'accepted' | 'declined', note?: string) => Promise<boolean>;
}

/** One shared case, read through the store and folded into the team's view. Every write is optimistic and never blocks the screen. */
export function useSharedCase(id: string, since?: number): SharedCaseApi {
  const { t } = useTranslation();
  const store = useTeamStore();
  const viewer = useViewer();
  const [state, setState] = useState<CaseState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    let live = true;
    setState({ kind: 'loading' });
    store.open(id).then(
      (data) => live && setState({ kind: 'ready', data }),
      (e: unknown) => live && setState({ kind: e instanceof TeamNotFound ? 'missing' : 'error' }),
    );
    return () => {
      live = false;
    };
  }, [store, id, attempt]);

  const view = useMemo(() => {
    if (state.kind !== 'ready') return null;
    const c = state.data;
    return teamView(c.body, getSpecialty(c.body.specialty), c.members, mergeJournals(c.journals), viewer.userId, { since });
  }, [state, viewer.userId, since]);

  const patch = useCallback((fn: (c: SharedCase) => SharedCase) => setState((s) => (s.kind === 'ready' ? { kind: 'ready', data: fn(s.data) } : s)), []);

  const write = useCallback(
    async (draft: EntryDraft): Promise<boolean> => {
      const entry: JournalEntry = makeEntry(viewer, draft);
      patch((c) => ({ ...c, journals: [...c.journals, [entry]] }));
      try {
        await store.append(id, entry);
        return true;
      } catch {
        patch((c) => ({ ...c, journals: c.journals.map((j) => j.filter((e) => e.id !== entry.id)) }));
        toast(t('team.error.write'), { tone: 'error' });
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
      const next = applyDecision(before.data.body, getSpecialty(before.data.body.specialty), { ...proposal, state: 'accepted' }, Date.now());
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

  return { state, view, viewer, reload: () => setAttempt((n) => n + 1), write, decide };
}
