import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { SampleTeamStore, type KvLike, type SharedCase, type TeamStore } from './store';
import type { TeamRole } from './journal';
import { setTeamStore } from './useTeam';

/** Shared helpers of the team screen tests (not part of the app: nothing imports this file but tests). */

export const NOW = Date.now();
export const ME = { userId: 'viewer-1', name: 'Dr. Viewer' };

/** The owner's team switch, as the app reads it: BOTH the licence card and the public config must say yes. */
export function setTeams(on: boolean, config = true): void {
  const g = { ...DEFAULT_GLOBAL_FEATURES, teams: on };
  useAppConfig.setState({ config: config ? ({ globalFeatures: g } as never) : null, loaded: config });
  useSession.setState({ licence: { globalFeatures: g, features: { driveBackup: true } } as never, user: { id: ME.userId, name: ME.name } as never, online: true });
}

export const memoryKv = (): KvLike & { rows: Map<string, unknown> } => {
  const rows = new Map<string, unknown>();
  return { rows, get: async (k) => rows.get(k), set: async (k, v) => void rows.set(k, structuredClone(v)) };
}

/** A store that behaves like `base` except where `over` says otherwise (a class instance cannot be spread, so every method is handed on by name). */
export function wrapStore(base: TeamStore, over: Partial<TeamStore> = {}): TeamStore {
  return {
    listShared: () => base.listShared(),
    open: (id) => base.open(id),
    append: (id, e, x) => base.append(id, e, x),
    applyAccepted: (id, p) => base.applyAccepted(id, p),
    share: (id, o) => base.share(id, o),
    stop: (id) => base.stop(id),
    stopRemote: (id) => base.stopRemote(id),
    setOptions: (id, o) => base.setOptions(id, o),
    invite: (id, o) => base.invite(id, o),
    inviteDentist: (id, o) => base.inviteDentist(id, o),
    inviteByEmail: (id, o) => base.inviteByEmail(id, o),
    listEmailInvites: (id) => base.listEmailInvites(id),
    revokeEmailInvite: (id, i) => base.revokeEmailInvite(id, i),
    turn: (id, u) => base.turn(id, u),
    suggest: (id, t) => base.suggest(id, t),
    declineSuggestion: (id, s) => base.declineSuggestion(id, s),
    listInvites: (id) => base.listInvites(id),
    revokeInvite: (id, i) => base.revokeInvite(id, i),
    listMembers: (id) => base.listMembers(id),
    revoke: (id, u) => base.revoke(id, u),
    updateMember: (id, u, ch) => base.updateMember(id, u, ch),
    writeChartEdit: (id, b) => base.writeChartEdit(id, b),
    decideChartEdit: (id, c, d, n) => base.decideChartEdit(id, c, d, n),
    ...(base.acceptStashed ? { acceptStashed: () => base.acceptStashed!() } : {}),
    ...(base.syncNow ? { syncNow: (id: string) => base.syncNow!(id) } : {}),
    leave: (id) => base.leave(id),
    photo: (id, p) => base.photo(id, p),
    addPhoto: (id, i) => base.addPhoto(id, i),
    previewInvite: (id, k) => base.previewInvite(id, k),
    ...over,
  };
}

/** A sample store that keeps its rows in memory, plugged in as THE team store. `over` changes what `open` hands out (for example the viewer's role). */
export function plugSampleStore(over?: (c: SharedCase) => SharedCase, kv = memoryKv()): { store: TeamStore; kv: ReturnType<typeof memoryKv> } {
  const base = new SampleTeamStore(ME, { now: () => NOW, kv });
  const store = over ? wrapStore(base, { open: async (id) => over(await base.open(id)) }) : wrapStore(base);
  setTeamStore(store);
  return { store, kv };
}

/** Make the viewer a given role in every case they are on (to see the screens the way a colleague would). */
export const asRole = (role: TeamRole) => (c: SharedCase): SharedCase => ({
  ...c,
  members: c.members.map((m) => (m.userId === ME.userId ? { ...m, role, ...(role === 'contributor' ? {} : { stageIds: undefined }) } : m)),
});

export const flush = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

export function harness() {
  let root: Root | null = null;
  let host: HTMLElement | null = null;
  return {
    async mount(ui: ReactElement, path = '/') {
      host = document.createElement('div');
      document.body.appendChild(host);
      root = createRoot(host);
      await act(async () => root!.render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>));
      await flush();
    },
    async unmount() {
      if (root) await act(async () => root!.unmount());
      host?.remove();
      root = host = null;
      document.body.innerHTML = '';
    },
    body: () => document.body.textContent ?? '',
    q: (sel: string) => document.body.querySelector<HTMLElement>(sel),
    all: (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)],
    btn(label: string | RegExp) {
      return [...document.body.querySelectorAll<HTMLElement>('button, a')].find((b) => {
        const text = (b.getAttribute('aria-label') ?? b.textContent ?? '').trim();
        return typeof label === 'string' ? text === label : label.test(text);
      }) as HTMLButtonElement | undefined;
    },
    click: (el: Element | null | undefined) => act(async () => void (el as HTMLElement).click()),
    /** Opens every closed fold (the page's blocks fold away; on a phone they start closed), also the ones inside a fold that has just opened. `within`: a selector of the part of the page to open (default: all of it). */
    async openFolds(within = 'body') {
      for (let round = 0; round < 5; round++) {
        const closed = [...document.querySelectorAll<HTMLElement>(`${within} [data-section-fold][data-open="false"] > :is(h2, h3, h4, h5, h6) > button[aria-expanded="false"], ${within}[data-section-fold][data-open="false"] > :is(h2, h3, h4, h5, h6) > button[aria-expanded="false"]`)];
        if (closed.length === 0) return;
        for (const b of closed) await act(async () => void b.click());
        await flush();
      }
    },
    async type(el: HTMLElement | null | undefined, value: string) {
      const input = el as HTMLInputElement | HTMLTextAreaElement;
      const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      await act(async () => {
        Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    },
  };
}

export async function setLanguage(lang: 'en' | 'ar'): Promise<void> {
  await i18n.changeLanguage(lang);
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.documentElement.lang = lang;
}

export function resetTeamTest(): void {
  setTeamStore(null);
  setTeams(false);
}

/**
 * Pretend the screen is `width` px wide for the media queries the page asks once (the chart folds start open from 1024px, the Track tab puts the mouth beside the stages from 1280px). `null` takes the pretend
 * screen away again. Only `(min-width: Npx)` queries are answered, every other one says no.
 */
export function setScreenWidth(width: number | null): void {
  const w = globalThis as unknown as { matchMedia?: unknown };
  if (width === null) {
    delete w.matchMedia;
    return;
  }
  w.matchMedia = (query: string) => {
    const m = /min-width:\s*(\d+)px/.exec(query);
    return { matches: m ? width >= Number(m[1]) : false, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false };
  };
}
