import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultContentDoc, type LicenceClaims, type ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useEditor, useSettings } from '@/app/stores';
import type { GeneratedFile } from '@/features/export/generate';
import { useContent } from '@/features/content/store';
import { useSession } from '@/features/auth/session';
import { useReferral } from '@/features/referral/store';
import { useInviteDialog } from '@/features/referral/inviteDialogStore';
import { makeCase } from '@/features/drive/fakeDrive';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ExportStep } from './ExportStep';

/** The picture for social media and the card after the fifth case, on the real "Your files are ready" screen. */

const mocks = vi.hoisted(() => ({ generateFiles: vi.fn(), authorise: vi.fn(async () => ({ ok: true as const, charge: null })), toast: vi.fn(), track: vi.fn(async () => undefined) }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({
  ...(await orig<typeof import('@/features/sync/caseEvents')>()),
  trackCaseExported: vi.fn(async () => undefined),
  trackStatusChanged: vi.fn(async () => undefined),
  trackFeature: mocks.track,
}));
vi.mock('@/features/export/generate', async (orig) => ({ ...(await orig<typeof import('@/features/export/generate')>()), generateFiles: mocks.generateFiles }));
vi.mock('@/features/sync/onlineCharge', () => ({ authoriseExport: mocks.authorise }));
vi.mock('@/features/engagement/exportMoments', () => ({ celebrateExport: vi.fn(async () => undefined) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: vi.fn(async () => true) }));
vi.setConfig({ testTimeout: 30000 });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
const file = (format: 'pptx' | 'pdf'): GeneratedFile => ({ format, name: `Jane_CaseCapture.${format}`, mime: 'application/octet-stream', data: new Blob(['x']) });
function licence(plan: string) {
  useSession.setState({
    licence: { plan: { id: plan, name: plan, billing: null }, features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true } } as unknown as LicenceClaims,
    online: true,
  });
}
async function show(opts: { plan?: string; lockSocial?: boolean; others?: number } = {}) {
  const f = fixtureCase('cosmetic');
  f.c.output = { ...f.c.output, formats: ['pptx', 'pdf'], style: 'social' };
  licence(opts.plan ?? 'pro');
  const doc = defaultContentDoc();
  if (opts.lockSocial) doc.exportAccess.exportStyles.social = ['pro'];
  useContent.setState({ doc: { ...doc, version: 3 } });
  await db.cases.put(f.c);
  for (let i = 0; i < (opts.others ?? 0); i++) await db.cases.put(makeCase(`other${i}`, 5000, { exportedAt: 1000 + i }));
  useEditor.setState({ c: f.c, photos: f.photos, loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ExportStep /></MemoryRouter>));
  return f;
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const waitFor = async (check: () => boolean, ms = 4000) => {
  for (let t = 0; t < ms && !check(); t += 25) await settle(25);
  expect(check()).toBe(true);
};
const $ = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const generate = () => [...host!.querySelectorAll('button')].find((b) => b.className.includes('w-full') && b.className.includes('h-12')) as HTMLButtonElement;
const generateNow = async () => {
  await act(async () => generate().click());
  await waitFor(() => !!$('export-results'));
  await settle(300);
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `export-social-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  URL.createObjectURL = vi.fn(() => `blob:ui-${++n}`);
  URL.revokeObjectURL = vi.fn();
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
  mocks.generateFiles.mockReset();
  mocks.generateFiles.mockImplementation(async () => ({ files: [file('pptx'), file('pdf')], errors: [], stories: [] }));
  mocks.track.mockClear();
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, clinic: 'Smile Clinic', logoDataUrl: null });
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  useEditor.setState({ c: null, photos: [] });
  useContent.setState({ doc: null });
  useReferral.getState().reset();
  useInviteDialog.getState().set(false);
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the picture for social media on the finished files', () => {
  it('is not there before the files are made, and comes with them: under "Share a link", inside the same card', async () => {
    await show();
    expect($('social-picture-card')).toBeNull();
    await generateNow();
    const results = $('export-results')!;
    const social = $('social-picture-card')!;
    expect(results.contains(social)).toBe(true);
    expect(host!.querySelector('[data-file="pdf"]')!.compareDocumentPosition(social) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect($('share-link-button')!.compareDocumentPosition(social) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(social.textContent).toContain('Picture for social media');
  });

  it('is only there where the plan has the stories look (the same gate the style picker uses)', async () => {
    await show({ plan: 'trial', lockSocial: true });
    await generateNow();
    expect($('export-results')).not.toBeNull();
    expect($('social-picture-card')).toBeNull();
  });

  it('is there on a plan that has the look, whatever look this case was exported in', async () => {
    const f = await show({ plan: 'pro', lockSocial: true });
    useEditor.getState().update((d) => {
      d.output = { ...d.output, style: 'dark' };
    });
    await settle();
    expect(f.c.id).toBeTruthy();
    await generateNow();
    expect($('social-picture-card')).not.toBeNull();
  });

  it('is not offered for a case in the bin', async () => {
    const f = fixtureCase('cosmetic');
    f.c.deletedAt = 5;
    f.c.output = { ...f.c.output, formats: ['pptx', 'pdf'] };
    licence('pro');
    useContent.setState({ doc: { ...defaultContentDoc(), version: 3 } });
    await db.cases.put(f.c);
    useEditor.setState({ c: f.c, photos: f.photos, loading: false, missing: false });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<MemoryRouter><ExportStep /></MemoryRouter>));
    expect($('social-picture-card')).toBeNull();
  });
});

describe('the card after the fifth case, on the real screen', () => {
  it('with four cases already exported, the fifth export shows the warm card in place of the invite line, once', async () => {
    await show({ others: 4 });
    await generateNow();
    await waitFor(() => !!$('fifth-export-card'));
    expect($('export-invite')).toBeNull();
    expect($('fifth-export-card')!.querySelector('h3')!.textContent).toBe('You have made 5 cases with CaseCapture');
    await settle(1800);
    expect(mocks.track).toHaveBeenCalledWith('fifth_export_card_shown');
  });

  it('"Share your work" takes the dentist to the picture card', async () => {
    await show({ others: 4 });
    await generateNow();
    await waitFor(() => !!$('fifth-export-card'));
    const scroll = vi.fn();
    $('social-picture-card')!.scrollIntoView = scroll;
    await act(async () => $('fifth-export-share')!.click());
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe($('social-picture-card'));
    expect($('social-picture-card')!.getAttribute('aria-labelledby')).toBeTruthy();
  });

  it('with the picture not on offer (the plan has no stories look) there is no "Share your work", only "Tell a colleague"', async () => {
    await show({ others: 4, plan: 'trial', lockSocial: true });
    await generateNow();
    await waitFor(() => !!$('fifth-export-card'));
    expect($('fifth-export-share')).toBeNull();
    expect($('fifth-export-tell')).not.toBeNull();
  });

  it('the very first cases show the normal invite line', async () => {
    await show({ others: 1 });
    await generateNow();
    await waitFor(() => !!$('export-invite'));
    expect($('fifth-export-card')).toBeNull();
  });
});
