import { webcrypto } from 'node:crypto';
import type { BrowserContext, Page, Route } from '@playwright/test';
import { TEST_USER, authPayload } from '../fixtures/api';

/**
 * What the specs of the "link for another app" share (app-link.spec.ts, links-fit.spec.ts): a made-up case sealed the way the app seals it, the server's answers for the sign-in cookie's route and the
 * link's routes given inside the browser, a page on ANOTHER site that frames the link, and the browser's storage-access answers.
 */

export const LINK_ID = 'E2eLinkIdE2eLink';
export const TEAM_ID = 'CASEIDCASEIDCASE';
export const PASS = 'e2e-access-pass'; // the owner's pass (fixtures/api.ts)
const b64url = (u8: Uint8Array) => Buffer.from(u8).toString('base64url');
const KEY_BYTES = webcrypto.getRandomValues(new Uint8Array(32));
export const KEY = b64url(KEY_BYTES);

/** A shared copy of a made-up case, sealed with the case key ("CCS1" + iv + AES-GCM). */
export async function sealedBody(o: { rich?: boolean } = {}): Promise<Buffer> {
  const stage = (label: string, presets: string[]) => ({ label, presets });
  const body = {
    v: 1,
    showPatient: true,
    foldedSeq: 0,
    caseUpdatedAt: 1_700_000_000_000,
    content: {
      specialty: 'e2e',
      status: 'active',
      casetype: 'Root canal',
      doctor: 'Dr. Lead',
      patient: { gender: 'F', cc: 'Pain on chewing', name: 'Zainab E2E Patient', age: '34', dob: '', fileNo: 'F-77' },
      findings: o.rich ? [{ text: 'Deep caries on the lower left first molar', flag: true }, { text: 'Tender to percussion', flag: false }, { text: 'Widened ligament space', flag: false }] : [],
      problem: o.rich ? { '0': [{ text: 'Pain on chewing for three weeks, worse at night', hl: true }, { text: 'Lingering sensitivity to cold', hl: false }], '1': [{ text: 'Large distal-occlusal restoration with a leaking margin', hl: false }] } : {},
      steps: o.rich
        ? { '0': [{ text: 'Access cavity', hl: false }, { text: 'Locate and negotiate all four canals', hl: false }, { text: 'Working length radiograph', hl: false }], '1': [{ text: 'Shape the canals', hl: false }, { text: 'Irrigate and dry', hl: false }, { text: 'Obturate and seal the access', hl: false }] }
        : { '0': [{ text: 'Access cavity', hl: false }, { text: 'Locate canals', hl: false }], '1': [{ text: 'Shape the canals', hl: false }] },
      plan: o.rich
        ? [{ id: 'row-appliance', label: 'Appliance', values: ['Crown', 'Post and core'] }, { id: 'row-visits', label: 'Visits', values: ['Two visits, one week apart'] }]
        : [{ id: 'row-appliance', label: 'Appliance', values: ['Crown'] }],
      justify: {},
      notes: { include: false, rows: 12, date: false, wire: false, next: false },
      widgets: {},
      heroId: null,
      beforeIds: [],
      afterIds: [],
    },
    specialty: { id: 'e2e', name: 'Endodontics', nameAr: '', icon: '', desc: '', descAr: '', titles: { problem: 'Problems', steps: 'Steps', plan: 'Plan' }, problem: o.rich ? [{ label: 'Symptoms', presets: [] }, { label: 'Findings on examination', presets: [] }] : [], steps: [stage('Phase one', []), stage('Phase two', [])], plan: [], findings: [], cc: [], caseTypes: [], photoCats: [], shots: [], widgets: [] },
    photos: [],
  };
  const key = await webcrypto.subtle.importKey('raw', KEY_BYTES, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(body))));
  const out = new Uint8Array(16 + cipher.length);
  out.set([0x43, 0x43, 0x53, 0x31], 0);
  out.set(iv, 4);
  out.set(cipher, 16);
  return Buffer.from(out);
}

export interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

export interface Server {
  seen: Seen[];
  /** Who the sign-in cookie names right now: the owner, another account, or nobody. */
  signedAs: 'owner' | 'other' | null;
  /** The entries the link's page wrote. */
  entries: Seen[];
}

/** The sign-in cookie's route and the link's routes, answered in the browser the way the real server answers them. */
export async function routeServer(context: BrowserContext, bytes: Buffer, signedAs: Server['signedAs'] = 'owner'): Promise<Server> {
  const server: Server = { seen: [], signedAs, entries: [] };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await context.route('**/v1/**', (r) => json(r, { error: { code: 'not_found', message: 'e2e' } }, 404));
  await context.route('**/v1/auth/refresh', async (route) => {
    const req = route.request();
    const headers = await req.allHeaders();
    server.seen.push({ url: new URL(req.url()).pathname, method: req.method(), headers, body: null });
    if (headers['x-cc-auth'] !== '1') return json(route, { error: { code: 'forbidden_call', message: 'no' } }, 403);
    if (server.signedAs === null) return json(route, { error: { code: 'invalid_refresh', message: 'no sign-in' } }, 401);
    const owner = await authPayload();
    return json(route, server.signedAs === 'owner' ? owner : { ...owner, user: { ...TEST_USER, id: 'someone-else' }, accessToken: 'other-pass' });
  });
  await context.route(`**/v1/team-link/${LINK_ID}**`, async (route) => {
    const req = route.request();
    const headers = await req.allHeaders();
    const url = new URL(req.url());
    const seen: Seen = { url: url.pathname + url.search, method: req.method(), headers, body: req.postData() };
    server.seen.push(seen);
    const pass = /^Bearer (.+)$/.exec(headers.authorization ?? '')?.[1];
    if (!pass) return json(route, { error: { code: 'unauthorized', message: 'no pass' } }, 401);
    if (pass !== PASS) return json(route, { error: { code: 'team_link_gone', message: 'gone' } }, 404);
    const path = url.pathname.slice(`/v1/team-link/${LINK_ID}`.length);
    if (path === '/body') return route.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { ETag: '"1"' }, body: bytes });
    if (path === '/entries' && req.method() === 'POST') {
      server.entries.push(seen);
      return json(route, { seq: server.entries.length }, 201);
    }
    if (path === '') {
      const now = Date.now();
      return json(route, {
        case: { id: TEAM_ID, leadId: TEST_USER.id, leadName: 'Dr. Lead', role: 'contributor', allowExport: false, bodyRev: 1, bodySize: bytes.length, entryCount: 0, memberCount: 0, createdAt: now, activeAt: now, changedAt: now, endsAt: now + 90 * 86_400_000, lastSeq: 0 },
        role: 'contributor',
        members: [{ userId: TEST_USER.id, name: 'Dr. Lead', specialty: null, role: 'lead', stageGrant: null, joinedAt: now, removedAt: null }],
        entries: [],
        more: false,
      });
    }
    return json(route, { error: { code: 'not_found', message: 'e2e' } }, 404);
  });
  return server;
}

export const APP = 'https://casecapture-e2e.test';
export const PARENT = 'https://clinic-system.test';

/**
 * A page on another SITE that frames the link, the way a clinic system does. Both sites are made-up secure (https) addresses answered inside the browser: the app's files come from the real
 * preview server through a pass-through, the framing page is a few lines of HTML. (A page on a made-up address cannot frame the local address directly - Chromium's local-network check refuses
 * it - and a plain http address has no Web Crypto; this keeps the real cross-site situation: two different sites, the frame with a storage of its own.)
 */
export async function frameFromOtherSite(page: Page, context: BrowserContext, address: string, hold?: (url: URL) => Promise<void>, frameStyle = 'width:420px;height:760px;border:1px solid #888'): Promise<void> {
  const real = new URL(address);
  await context.route(`${APP}/**`, async (route) => {
    const url = new URL(route.request().url());
    // the server's answers come from the routes registered earlier
    if (url.pathname.startsWith('/v1/')) return route.fallback();
    if (hold) await hold(url);
    // Under heavy parallel load the preview server can refuse a connection; retry a few times before giving up.
    let lastErr: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const res = await route.fetch({ url: `${real.origin}${url.pathname}${url.search}` });
        return route.fulfill({ response: res });
      } catch (e) {
        lastErr = e;
        await new Promise((r) => setTimeout(r, 100 * (attempt + 1)));
      }
    }
    throw lastErr;
  });
  await context.route(`${PARENT}/**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><html><body><h1>Clinic system</h1><iframe title="case" src="${APP}${real.pathname}${real.search}${real.hash}" style="${frameStyle}"></iframe></body></html>`,
    }),
  );
  await page.goto(`${PARENT}/`);
}

/** The browser's storage-access questions, answered the way a given browser answers them (for the frame's pages only). */
export async function storageBrowser(context: BrowserContext, kind: 'has-access' | 'asks' | 'none'): Promise<{ granted: () => boolean; asked: () => number }> {
  let granted = false;
  let asked = 0;
  await context.exposeFunction('ccStorageGrant', () => {
    asked += 1;
    granted = true;
  });
  await context.addInitScript((k) => {
    if (location.hostname !== 'casecapture-e2e.test') return;
    const proto = Document.prototype as unknown as Record<string, unknown>;
    if (k === 'none') {
      proto.requestStorageAccess = undefined;
      proto.hasStorageAccess = undefined;
      return;
    }
    proto.hasStorageAccess = async () => k === 'has-access';
    proto.requestStorageAccess = async () => {
      await (window as unknown as { ccStorageGrant: () => Promise<void> }).ccStorageGrant();
    };
  }, kind);
  return { granted: () => granted, asked: () => asked };
}

