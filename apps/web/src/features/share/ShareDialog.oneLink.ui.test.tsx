import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { setAccessToken } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { makeCase } from '@/features/drive/fakeDrive';
import { openSealed } from '@/features/team/device';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';

/**
 * ONE CASE = ONE LINK on every device, through the real dialog: a stand-in server that behaves like the real one (links by case, a locked key it cannot read, "replace" stopping the
 * case's other links, dead links no longer listed) and REAL Web Crypto, including a real account lock (an RSA pair whose public half locks the link key). A "device" is its own
 * on-device database, so the phone and the tablet share nothing but the server and the account lock.
 */

vi.setConfig({ testTimeout: 30000 });

const mocks = vi.hoisted(() => ({
  build: vi.fn(),
  track: vi.fn(async () => undefined),
  toast: vi.fn(),
  confirm: vi.fn(async () => true),
  ensureFullPhotos: vi.fn(async () => undefined),
}));
vi.mock('./build', () => ({ buildShareHtml: mocks.build }));
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: mocks.ensureFullPhotos }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: mocks.track }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));

/** The account lock of this device: a real RSA-OAEP pair (or none, like a device that has not unlocked the account yet). */
const lock = vi.hoisted(() => ({ pub: null as string | null, priv: null as CryptoKey | null, pair: null as { pub: string; priv: CryptoKey } | null }));
vi.mock('@/features/team/accountLock', () => ({
  accountPublicKey: async () => lock.pub,
  openAccountBox: async (box: string) => {
    if (!lock.priv) return null;
    const { openSealed: open } = await import('@/features/team/device');
    return open(lock.priv, box);
  },
}));
/** The password prompt is stubbed: "typing the password" gives this device the account lock. */
vi.mock('@/features/team/OpenWithPassword', async () => {
  const { createElement } = await import('react');
  return {
    OpenWithPassword: ({ onOpened }: { onOpened?: () => void }) =>
      createElement(
        'button',
        {
          'data-testid': 'unlock',
          onClick: () => {
            lock.pub = lock.pair!.pub;
            lock.priv = lock.pair!.priv;
            onOpened?.();
          },
        },
        'unlock',
      ),
  };
});

import { ShareDialog } from './ShareDialog';
import { loadShares } from './store';

const REF = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
const IDS = ['AAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBB', 'CCCCCCCCCCCCCCCC', 'DDDDDDDDDDDDDDDD'];
const DAY = 86_400_000;

interface Sent {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Uint8Array | null;
}
interface Link {
  id: string;
  ref: string | null;
  box: string | null;
  scope: string | null;
  hide: boolean | null;
  createdAt: number;
  alive: boolean;
}
let log: Sent[] = [];
let links: Link[] = [];
let nextId = 0;
let clock = 0;
/** Holds the case look-up back until released (to prove nothing is offered while the case is being looked up). */
let gate: Promise<void> | null = null;

const readBytes = (b: Blob) =>
  new Promise<Uint8Array>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(b);
  });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const dto = (l: Link): ShareDto => ({
  id: l.id,
  createdAt: l.createdAt,
  firstOpenedAt: null,
  diesAt: l.createdAt + 7 * DAY,
  size: 1,
  openCount: 0,
  lastOpenedAt: null,
  caseRef: l.ref,
  keyBox: l.box,
  scope: l.scope as ShareDto['scope'],
  hidePatient: l.hide,
});
const aliveLinks = () => links.filter((l) => l.alive).sort((a, b) => b.createdAt - a.createdAt);

/** The server: what a real one answers to the share calls. */
async function serve(req: Sent): Promise<Response> {
  const url = new URL(req.url, 'http://x');
  const forCase = url.pathname.match(/\/share\/case\/(.+)$/)?.[1];
  if (req.method === 'GET' && forCase) {
    if (gate) await gate;
    return json({ shares: aliveLinks().filter((l) => l.ref === forCase.toLowerCase()).map(dto) });
  }
  if (req.method === 'GET' && /\/share$/.test(url.pathname)) return json({ shares: aliveLinks().map(dto), active: aliveLinks().length, max: 5 });
  if (req.method === 'POST' && /\/share$/.test(url.pathname)) {
    const ref = req.headers['x-share-case']?.toLowerCase() ?? null;
    if (ref && req.headers['x-share-replace'] === '1') for (const l of links) if (l.ref === ref) l.alive = false;
    const l: Link = {
      id: IDS[nextId++]!,
      ref,
      box: req.headers['x-share-key-box'] ?? null,
      scope: req.headers['x-share-scope'] ?? null,
      hide: req.headers['x-share-hide-patient'] === undefined ? null : req.headers['x-share-hide-patient'] === '1',
      createdAt: Date.now() + ++clock,
      alive: true,
    };
    links.push(l);
    return json({ share: dto(l) }, 201);
  }
  const boxFor = url.pathname.match(/\/share\/([^/]+)\/box$/)?.[1];
  if (req.method === 'PUT' && boxFor) {
    const l = links.find((x) => x.id === boxFor && x.alive);
    if (!l) return json({ error: { code: 'not_found', message: 'none' } }, 404);
    if (!l.box) {
      l.box = req.headers['x-share-key-box'] ?? null;
      l.ref ??= req.headers['x-share-case']?.toLowerCase() ?? null;
    }
    return json({ share: dto(l) });
  }
  if (req.method === 'DELETE') {
    const l = links.find((x) => x.id === url.pathname.split('/').pop() && x.alive);
    if (!l) return json({ error: { code: 'not_found', message: 'none' } }, 404);
    l.alive = false;
    return json({ ok: true });
  }
  return json({ ok: true });
}

async function newLock(): Promise<{ pub: string; priv: CryptoKey }> {
  const pair = (await webcrypto.subtle.generateKey({ name: 'RSA-OAEP', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, false, ['encrypt', 'decrypt'])) as CryptoKeyPair;
  const spki = new Uint8Array(await webcrypto.subtle.exportKey('spki', pair.publicKey));
  return { pub: Buffer.from(spki).toString('base64url'), priv: pair.privateKey };
}

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
let c: CaseRecord;

const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement).click());
const createBtn = () => q('[data-testid="share-create"]') as HTMLButtonElement;
const urlValues = () => all('[data-testid="share-url"]').map((i) => (i as HTMLInputElement).value);
const posts = () => log.filter((r) => r.method === 'POST');

async function unmount() {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
}
/** Switch to a device (its own on-device database) and open the Share dialog on it. */
async function openOn(device: string) {
  await unmount();
  closeUserDb();
  await openUserDb(`${userId}-${device}`);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<ShareDialog open onOpenChange={() => undefined} c={c} sp={getSpecialty(c.specialty)} photos={[]} />));
  await settle();
}
/** Make a link from the open dialog. */
async function makeLink() {
  await click(createBtn());
  await settle(200);
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  userId = `share-onelink-${++n}`;
  await i18n.changeLanguage('en');
  log = [];
  links = [];
  nextId = 0;
  clock = 0;
  gate = null;
  lock.pair = await newLock();
  lock.pub = lock.pair.pub;
  lock.priv = lock.pair.priv;
  c = makeCase('case-1', 5000, { exportedAt: 4000 });
  c.syncId = REF;
  Object.values(mocks).forEach((m) => 'mockClear' in m && m.mockClear());
  mocks.build.mockReset();
  mocks.build.mockImplementation(async (_c, _sp, _photos, o: { scope: string }) => ({ html: `<html>${o.scope}</html>`, bytes: 600_000, hasFacePhotos: false }));
  mocks.confirm.mockReset();
  mocks.confirm.mockImplementation(async () => true);
  mocks.ensureFullPhotos.mockReset();
  mocks.ensureFullPhotos.mockImplementation(async () => undefined);
  useSession.setState({ online: true, licence: null });
  setAccessToken('pass');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const body = init.body instanceof Blob ? await readBytes(init.body) : null;
      const req: Sent = { method: init.method ?? 'GET', url: String(url), headers: { ...(init.headers as Record<string, string>) }, body };
      log.push(req);
      return serve(req);
    }),
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  await unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setAccessToken(null);
  await i18n.changeLanguage('en');
  closeUserDb();
  for (const d of ['phone', 'tablet']) await deleteUserDb(`${userId}-${d}`);
});

describe('making the link tells the server which case it is for, and nothing readable', () => {
  it('sends the case, the key locked for the account, the scope and the choice - and the key itself is in no request', async () => {
    await openOn('phone');
    await makeLink();
    expect(posts()).toHaveLength(1);
    const post = posts()[0]!;
    expect(post.headers['x-share-case']).toBe(REF);
    expect(post.headers['x-share-scope']).toBe('highlights');
    expect(post.headers['x-share-hide-patient']).toBe('1');
    expect(post.headers['x-share-replace']).toBe('1');
    const box = post.headers['x-share-key-box']!;
    expect(box).toHaveLength(342);

    // The link on screen carries the key after the #; the box holds exactly that key, and only the account's private half opens it.
    const shown = urlValues();
    expect(shown).toHaveLength(1);
    const key = shown[0]!.split('#')[1]!;
    expect(await openSealed(lock.priv!, box)).toBe(key);

    // Privacy: the raw key is in no address, no header and not in the uploaded bytes (only the box is).
    const text = log.map((r) => `${r.url}\n${JSON.stringify(r.headers)}`).join('\n');
    expect(text).not.toContain(key);
    expect(Buffer.from(post.body!).toString('latin1')).not.toContain(key);
    expect(links[0]).toMatchObject({ ref: REF, box, scope: 'highlights', hide: true });
  });

  it('a device without the account lock still makes the link (no box is sent)', async () => {
    lock.pub = null;
    lock.priv = null;
    await openOn('phone');
    await makeLink();
    expect(posts()).toHaveLength(1);
    expect(posts()[0]!.headers['x-share-key-box']).toBeUndefined();
    expect(posts()[0]!.headers['x-share-case']).toBe(REF);
    expect(urlValues()).toHaveLength(1);
  });
});

describe('a second device', () => {
  it('shows the first device link - same id, same key, nothing created', async () => {
    await openOn('phone');
    await makeLink();
    const phoneUrl = urlValues()[0]!;
    expect(phoneUrl).toContain(`/s/${IDS[0]}#`);

    log = [];
    await openOn('tablet');
    expect(urlValues()).toEqual([phoneUrl]);
    expect(posts()).toHaveLength(0);
    expect(q('[data-testid="share-locked-card"]')).toBeNull();
    // It is kept on the tablet like a link the tablet made (Copy / WhatsApp / Open work from it).
    expect((await loadShares('case-1')).map((s) => ({ id: s.shareId, key: s.key, scope: s.scope, hidePatient: s.hidePatient }))).toEqual([
      { id: IDS[0], key: phoneUrl.split('#')[1], scope: 'highlights', hidePatient: true },
    ]);
    const buttons = all('button, a').map((b) => (b.textContent ?? '').trim());
    for (const word of ['Copy', 'WhatsApp', 'Open', 'Remove']) expect(buttons).toContain(word);
  });

  it('shows the link before it offers a new one: nothing can be created while the case is being looked up', async () => {
    await openOn('phone');
    await makeLink();
    let release!: () => void;
    gate = new Promise<void>((r) => (release = r));
    await unmount();
    closeUserDb();
    await openUserDb(`${userId}-tablet`);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<ShareDialog open onOpenChange={() => undefined} c={c} sp={getSpecialty(c.specialty)} photos={[]} />));
    await settle();
    expect(createBtn().disabled).toBe(true);
    expect(urlValues()).toEqual([]);
    release();
    await settle();
    await act(async () => vi.waitFor(() => expect(urlValues()).toHaveLength(1), { timeout: 10_000 }));
    expect(createBtn().disabled).toBe(false);
  });

  it('a link whose key cannot be opened here is still seen, with only Remove; typing the password shows the same link', async () => {
    await openOn('phone');
    await makeLink();
    const phoneUrl = urlValues()[0]!;

    lock.pub = null;
    lock.priv = null;
    log = [];
    await openOn('tablet');
    expect(posts()).toHaveLength(0);
    expect(urlValues()).toEqual([]);
    const locked = q('[data-testid="share-locked-card"]')!;
    expect(locked.textContent).toContain('Made on another device');
    const words = all('[data-testid="share-locked-card"] button').map((b) => (b.textContent ?? '').trim());
    expect(words).toContain('Remove');
    expect(words).not.toContain('Copy');
    expect(await loadShares('case-1')).toEqual([]);

    await click(q('[data-testid="unlock"]'));
    await settle(100);
    expect(q('[data-testid="share-locked-card"]')).toBeNull();
    expect(urlValues()).toEqual([phoneUrl]);
    expect(posts()).toHaveLength(0);
  });

  it('a link made without a locked key (an older link) can only be removed here, with no password prompt', async () => {
    links.push({ id: IDS[3]!, ref: REF, box: null, scope: 'full', hide: false, createdAt: Date.now(), alive: true });
    await openOn('tablet');
    expect(q('[data-testid="share-locked-card"]')).not.toBeNull();
    expect(q('[data-testid="unlock"]')).toBeNull();
    expect(urlValues()).toEqual([]);
  });

  it('removing a link that waits on another device stops it for everyone', async () => {
    await openOn('phone');
    await makeLink();
    lock.pub = null;
    lock.priv = null;
    await openOn('tablet');
    const remove = all('[data-testid="share-locked-card"] button').find((b) => (b.textContent ?? '').trim() === 'Remove')!;
    await click(remove);
    await settle(100);
    expect(links[0]!.alive).toBe(false);
    expect(q('[data-testid="share-locked-card"]')).toBeNull();
  });
});

describe('every device can show every link, also the ones made before links kept a locked key', () => {
  it('the device that holds the key locks it for the account once (only the box goes up); the tablet then shows the same link', async () => {
    // The phone made the link while it had no account lock yet: the server holds no box.
    lock.pub = null;
    lock.priv = null;
    await openOn('phone');
    await makeLink();
    const phoneUrl = urlValues()[0]!;
    const key = phoneUrl.split('#')[1]!;
    expect(links[0]!.box).toBeNull();

    // Later the phone has the account lock: opening the dialog lights the box up on the server, once.
    lock.pub = lock.pair!.pub;
    lock.priv = lock.pair!.priv;
    log = [];
    await openOn('phone');
    const puts = log.filter((r) => r.method === 'PUT');
    expect(puts).toHaveLength(1);
    expect(puts[0]!.url).toContain(`/share/${IDS[0]}/box`);
    expect(puts[0]!.headers['x-share-case']).toBe(REF);
    expect(await openSealed(lock.priv!, puts[0]!.headers['x-share-key-box']!)).toBe(key);
    expect(puts[0]!.body).toBeNull();
    // The raw key is in no address, no header and no body of any request.
    const text = log.map((r) => `${r.url} ${JSON.stringify(r.headers)}`).join(' ');
    expect(text).not.toContain(key);
    expect(links[0]!.box).not.toBeNull();

    // A second opening has nothing left to send.
    log = [];
    await openOn('phone');
    expect(log.filter((r) => r.method === 'PUT')).toHaveLength(0);

    // The tablet shows the very same link, with no "made on another device" card.
    await openOn('tablet');
    expect(urlValues()).toEqual([phoneUrl]);
    expect(q('[data-testid="share-locked-card"]')).toBeNull();
    expect(log.filter((r) => r.method === 'POST')).toHaveLength(0);
  });

  it('a device without the account lock sends nothing and the link stays as it was', async () => {
    lock.pub = null;
    lock.priv = null;
    await openOn('phone');
    await makeLink();
    log = [];
    await openOn('phone');
    expect(log.filter((r) => r.method === 'PUT')).toHaveLength(0);
    expect(links[0]!.box).toBeNull();
    expect(urlValues()).toHaveLength(1);
  });
});

describe('a new link replaces the old one on every device', () => {
  it('the tablet makes a new link: the phone link is dead on the server and gone from the phone', async () => {
    await openOn('phone');
    await makeLink();
    expect(urlValues()[0]).toContain(IDS[0]!);

    await openOn('tablet');
    log = [];
    await makeLink();
    expect(posts()).toHaveLength(1);
    expect(posts()[0]!.headers['x-share-replace']).toBe('1');
    expect(links.map((l) => [l.id, l.alive])).toEqual([
      [IDS[0], false],
      [IDS[1], true],
    ]);
    // The tablet's own copy of the old link is forgotten too.
    expect((await loadShares('case-1')).map((s) => s.shareId)).toEqual([IDS[1]]);

    // Back on the phone: only the new link, and the old key is dropped from the phone.
    await openOn('phone');
    expect(urlValues()).toHaveLength(1);
    expect(urlValues()[0]).toContain(`/s/${IDS[1]}#`);
    expect((await loadShares('case-1')).map((s) => s.shareId)).toEqual([IDS[1]]);
  });

  it('with "Keep the old link too" ticked nothing is stopped and both links show', async () => {
    await openOn('phone');
    await makeLink();
    await openOn('tablet');
    log = [];
    await click(q('[data-testid="share-keep"]'));
    await makeLink();
    expect(posts()[0]!.headers['x-share-replace']).toBeUndefined();
    expect(links.every((l) => l.alive)).toBe(true);
    await openOn('phone');
    expect(urlValues().map((u) => u.split('#')[0]!.split('/s/')[1]).sort()).toEqual([IDS[0], IDS[1]].sort());
  });
});

describe('a link that is no longer alive', () => {
  it('is not shown and its key is dropped from the device that held it', async () => {
    await openOn('phone');
    await makeLink();
    expect(await loadShares('case-1')).toHaveLength(1);
    links[0]!.alive = false; // expired, or removed from another device
    await openOn('phone');
    expect(urlValues()).toEqual([]);
    expect(q('[data-testid="share-locked-card"]')).toBeNull();
    expect(await loadShares('case-1')).toEqual([]);
  });
});
