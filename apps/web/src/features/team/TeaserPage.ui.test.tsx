import { StrictMode, type ReactElement } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { openUserDb } from '@/storage/db';
import { INVITE_STASH_KEY, forgetTakenInviteKey } from './stash';
import { flush, harness, resetTeamTest, setLanguage } from './testKit';
import { leadWorld, signInAs } from './uiWorld';
import { setTeamStore } from './useTeam';
import type { Person, World } from './teamHarness';
import TeaserPage from './TeaserPage';

const h = harness();
let w: World | null = null;
/** What localStorage held at the moment each page was drawn: proves the invitation was kept BEFORE the visitor was sent on. */
const stashAt: Record<string, string | null> = {};

function Where({ name }: { name: string }) {
  const l = useLocation();
  stashAt[name] = localStorage.getItem(INVITE_STASH_KEY);
  return <div data-where={name}>{`${name}${l.search}`}</div>;
}
const page = (
  <Routes>
    <Route path="/j/:inviteId" element={<TeaserPage />} />
    <Route path="/register" element={<Where name="register" />} />
    <Route path="/login" element={<Where name="login" />} />
    <Route path="/cases/shared/:id" element={<Where name="case" />} />
  </Routes>
);
/** A visitor: nobody signed in, no licence card; only the public settings. */
const visitor = (teams: boolean | null) => {
  useSession.setState({ status: 'signedOut', user: null, licence: null, online: true });
  useAppConfig.setState(teams === null ? { config: null, loaded: false } : { config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams } } as never, loaded: true });
};

let lead: Person;
let url = '';
let inviteId = '';
let teamId = '';
let key = '';
const link = (id = inviteId, k: string | null = key) => `/j/${id}${k ? `#k=${k}` : ''}`;
/** Open the teaser the way a browser would: the address (with the fragment) is what the page reads. */
async function visit(path: string, wrap: (n: ReactElement) => ReactElement = (n) => n) {
  window.history.replaceState(null, '', path);
  await h.mount(wrap(page), path.split('#')[0]);
  await flush(120);
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  localStorage.clear();
  for (const k of Object.keys(stashAt)) delete stashAt[k];
  const world = await leadWorld();
  w = world.w;
  lead = world.lead;
  teamId = (await world.w.as(lead, () => lead.store.share(world.c.id, { showPatient: false, allowExport: true }))).teamCaseId;
  const inv = await world.w.as(lead, () => lead.store.invite(world.c.id, { role: 'contributor', stageIds: [] }));
  url = inv.url;
  inviteId = inv.inviteId;
  key = url.split('#k=')[1]!;
  visitor(true);
  setTeamStore(lead.store);
});
afterEach(async () => {
  await h.unmount();
  resetTeamTest();
  forgetTakenInviteKey();
  await w?.cleanup();
  w = null;
  window.history.replaceState(null, '', '/');
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  useSession.setState({ status: 'signedOut', user: null });
  await setLanguage('en');
});

describe('the invitation page for someone without an account', () => {
  it('says who invited them, the specialty and the photo count, and shows no patient detail', async () => {
    await visit(link());
    expect(h.q('h1')!.textContent).toBe('Dr. Lead invited you to follow a case');
    expect(h.body()).toContain('Endodontics');
    expect(h.body()).toContain('2 photos');
    expect(h.body()).toContain('Only people with this link can open it. CaseCapture cannot read it.');
    expect(h.body()).not.toMatch(/sample|demo|google|drive/i);
    expect(h.body()).not.toContain('PatientMarker');
    expect(document.title).toBe('A case shared with you: CaseCapture');
    expect(document.head.querySelector('meta[name="robots"]')!.getAttribute('content')).toBe('noindex, nofollow');
  });

  it('shows the real tiny pictures, always blurred, and never one sharp', async () => {
    await visit(link());
    const imgs = h.all('img');
    expect(imgs.length).toBeGreaterThan(0);
    expect(imgs.every((i) => i.className.includes('blur-xl') && i.hasAttribute('data-teaser-photo') && i.getAttribute('alt') === '')).toBe(true);
    expect(imgs.every((i) => (i as HTMLImageElement).src.startsWith('data:image/'))).toBe(true);
    const tiles = h.q('[data-teaser-tiles]')!;
    expect(tiles.getAttribute('role')).toBe('img');
    expect(tiles.getAttribute('aria-label')).toBe('Blurred preview of the photos in this case');
    expect([...tiles.children].every((t) => t.querySelector('svg.lucide-lock'))).toBe(true);
  });

  it('takes the key out of the address bar, the title and the page once it has been read', async () => {
    await visit(link());
    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain(key);
    expect(document.title).not.toContain(key);
    expect(document.documentElement.outerHTML).not.toContain(key);
  });

  it('still has the key when React draws the page twice (the address is already clean on the second drawing)', async () => {
    await visit(link(), (n) => <StrictMode>{n}</StrictMode>);
    expect(h.q('[data-teaser-state="incomplete"]')).toBeNull();
    expect(h.q('h1')!.textContent).toBe('Dr. Lead invited you to follow a case');
    expect(window.location.hash).toBe('');
  });

  it('keeps the invitation BEFORE sending the visitor to sign up: Create your free account goes to /register?src=team', async () => {
    await visit(link());
    expect(localStorage.getItem(INVITE_STASH_KEY)).toBeNull();
    const create = h.btn('Create your free account to open it')!;
    expect(create.getAttribute('href')).toBe('/register?src=team');
    await h.click(create);
    await flush(40);
    expect(h.q('[data-where="register"]')!.textContent).toBe('register?src=team');
    const kept = JSON.parse(stashAt.register!) as { inviteId: string; key: string };
    expect(kept).toMatchObject({ inviteId, key });
  });

  it('"I already have an account" keeps the invitation too, then goes to /login', async () => {
    await visit(link());
    await h.click(h.btn('I already have an account'));
    await flush(40);
    expect(h.q('[data-where="login"]')).not.toBeNull();
    expect((JSON.parse(stashAt.login!) as { inviteId: string }).inviteId).toBe(inviteId);
  });

  it('a link without its key is "incomplete" and asks for the whole link', async () => {
    await visit(link(inviteId, null));
    expect(h.q('[data-teaser-state="incomplete"]')!.textContent).toContain('This link is incomplete');
    expect(h.body()).toContain('Copy the whole link, including the part after the # sign, and open it again.');
    expect(h.all('a')).toHaveLength(0);
  });

  it('a key that does not open the invitation is also "incomplete"', async () => {
    await visit(link(inviteId, 'A'.repeat(43)));
    expect(h.q('[data-teaser-state="incomplete"]')).not.toBeNull();
  });

  it('a link that was already used says so and names who to ask', async () => {
    const col = w!.person('Dr. Colleague', 'perio');
    await w!.server.as(col.userId).acceptInvite(inviteId);
    await visit(link());
    expect(h.q('[data-teaser-state="gone"]')!.textContent).toBe('This invitation is no longer availableAsk Dr. Lead for a new link.');
  });

  it('an unknown or revoked link is "no longer available", without a name', async () => {
    await visit(link('ZZZZZZZZZZZZZZZZ'));
    expect(h.q('[data-teaser-state="gone"]')!.textContent).toBe('This invitation is no longer availableAsk your colleague for a new link.');
  });

  it('with no connection it says so and can try again', async () => {
    w!.server.offline.add('*');
    await visit(link());
    expect(h.q('[data-teaser-state="offline"]')!.textContent).toContain('You are offline');
    w!.server.offline.delete('*');
    await h.click(h.btn('Try again'));
    await flush(120);
    expect(h.q('h1')!.textContent).toContain('invited you to follow a case');
  });

  it('is "not available" while the team switch is off, exactly like a link nobody knows', async () => {
    visitor(false);
    await visit(link());
    expect(h.q('[data-teaser-state="off"]')!.textContent).toBe('This link is not availableIt may have expired, or it is not open yet. Ask your colleague to send it again.');
    expect(h.all('a')).toHaveLength(0);
    expect(h.q('[data-teaser-tiles]')).toBeNull();
  });

  it('waits for the public settings before saying anything', async () => {
    visitor(null);
    await visit(link());
    expect(h.q('[data-team-teaser="loading"]')).not.toBeNull();
  });

  it('reads in Arabic with the page mirrored, and the buttons are at least 44 px tall', async () => {
    await setLanguage('ar');
    await visit(link());
    expect(h.q('h1')!.textContent).toContain('دعاك');
    expect(h.body()).toContain('أنشئ حسابك المجاني لفتحها');
    expect(h.body()).not.toMatch(/\{\{|team\./);
    expect(h.btn('أنشئ حسابك المجاني لفتحها')!.className).toContain('h-12');
  });
});

describe('someone who is already signed in', () => {
  it('gets one button, "Open the case", which joins at once and opens the case', async () => {
    const col = w!.person('Dr. Colleague', 'perio');
    await openUserDb(col.dbId);
    signInAs(col);
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: true } } as never, loaded: true });
    setTeamStore(col.store);
    await visit(link());
    expect(h.btn('Open the case')).toBeDefined();
    expect(h.all('a')).toHaveLength(0);
    await h.click(h.btn('Open the case'));
    await flush(150);
    expect(h.q('[data-where="case"]')).not.toBeNull();
    expect(w!.server.peek(teamId)!.members.some((m) => m.userId === col.userId)).toBe(true);
    expect(localStorage.getItem(INVITE_STASH_KEY)).toBeNull();
  });

  it('says in words when the link cannot be used any more', async () => {
    const other = w!.person('Dr. Other', 'perio');
    await w!.server.as(other.userId).acceptInvite(inviteId);
    const col = w!.person('Dr. Colleague', 'perio');
    await openUserDb(col.dbId);
    signInAs(col);
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: true } } as never, loaded: true });
    setTeamStore(col.store);
    // The page itself sees "used" first.
    await visit(link());
    expect(h.q('[data-teaser-state="gone"]')).not.toBeNull();
  });
});
