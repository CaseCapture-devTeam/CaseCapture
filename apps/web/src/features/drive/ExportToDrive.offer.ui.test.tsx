import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import type { OutputFormat } from '@/domain/types';
import type { GeneratedFile } from '@/features/export/generate';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { DriveSaveSection, useDriveExport } from './ExportToDrive';
import { setExportSource, takeStashedExports, useExportRecords } from './exports';
import { FakeDrive, makeCase, pic } from './fakeDrive';
import { OFFER_KEY, type OfferState } from './offer';
import { DRIVE_IDLE, useDrive, type DriveStatus } from './store';

const mocks = vi.hoisted(() => ({ confirm: vi.fn(async () => true), toast: vi.fn(), connect: vi.fn(async () => undefined) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), confirmDialog: mocks.confirm, toast: mocks.toast }));

const MIME = { pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pdf: 'application/pdf' } as const;
const file = (format: 'pptx' | 'pdf'): GeneratedFile => ({ format: format as OutputFormat, name: `Ali_CaseCapture.${format}`, mime: MIME[format], data: pic(2_000, MIME[format]) });
const theCase = () => makeCase('c1', 5000, { patient: { ...makeCase('x').patient, name: 'Ali Hassan', fileNo: '12' } });
const DAY = 86_400_000;

function Harness({ files }: { files: GeneratedFile[] }) {
  const d = useDriveExport();
  return <DriveSaveSection c={theCase()} files={files} drive={d} onSaved={() => undefined} />;
}

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

function setUp(status: DriveStatus, available = true) {
  useSession.setState({
    licence: { features: { formats: ['pptx', 'pdf'], watermark: false, branding: true, driveBackup: available, templates: true } } as unknown as LicenceClaims,
    online: true,
  });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status, connect: mocks.connect });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Harness files={[file('pptx'), file('pdf')]} />));
  await settle(60);
}
const settle = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const text = () => host!.textContent ?? '';
const buttons = () => [...host!.querySelectorAll('button')];
const button = (label: string) => buttons().find((b) => (b.textContent ?? '').includes(label));
const card = () => host!.querySelector('[data-drive-offer]');
const record = async () => (await db.kv.get(OFFER_KEY))?.value as OfferState | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `drive-export-offer-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  setExportSource({ provider: new FakeDrive(), db, isOnline: () => true });
  useExportRecords.setState({ records: {}, rootLink: null });
  mocks.confirm.mockClear();
  mocks.confirm.mockResolvedValue(true);
  mocks.connect.mockClear();
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  setExportSource(null);
  useDrive.setState({ ...DRIVE_IDLE });
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the offer in the export results', () => {
  it('is ONE clear card for "back up my cases" and "save these files": a title, one Connect button and "Not now"', async () => {
    setUp('disconnected');
    await render();
    expect(card()).not.toBeNull();
    expect(text()).toContain('Keep a copy of every case in your Google Drive');
    expect(text()).toContain('Your cases are backed up automatically, and these files are saved there too.');
    // One way to connect, not two.
    expect(buttons().filter((b) => (b.textContent ?? '').includes('Connect Google Drive'))).toHaveLength(1);
    expect(button('Not now')).toBeDefined();
    // Every button is a real, full-height touch target.
    for (const b of buttons()) expect(b.className).toMatch(/h-12/);
  });

  it('Connect keeps the exported files on this device, asks once, and then starts the connection (the files are still there afterwards)', async () => {
    setUp('disconnected');
    await render();
    await act(async () => button('Connect Google Drive to save')!.click());
    await settle();
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(((mocks.confirm.mock.calls as unknown[][])[0]![0] as { body: string }).body).toContain('Your files are kept on this device');
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    expect((await takeStashedExports('c1'))?.map((f) => f.format)).toEqual(['pptx', 'pdf']);
    // Connecting is not a "Not now".
    expect(await record()).toBeUndefined();
  });

  it('"Not now" hides the card at once and remembers it; the plain button stays so these files can still be saved', async () => {
    setUp('disconnected');
    await render();
    await act(async () => button('Not now')!.click());
    await settle(60);
    expect(card()).toBeNull();
    expect(text()).not.toContain('Keep a copy of every case');
    expect(button('Connect Google Drive to save')).toBeDefined();
    expect(mocks.connect).not.toHaveBeenCalled();
    const rec = (await record())!;
    expect(rec.dismissals).toBe(1);
    expect(rec.lastDismissedAt).toBeGreaterThan(0);
  });

  it('stays away for 14 days after a "Not now", then comes back', async () => {
    setUp('disconnected');
    await db.kv.put({ key: OFFER_KEY, value: { dismissals: 1, lastDismissedAt: Date.now() - 13 * DAY, welcomeAt: null, mirrorAt: null } satisfies OfferState });
    await render();
    expect(card()).toBeNull();
    expect(button('Connect Google Drive to save')).toBeDefined();
    await act(async () => root!.unmount());
    host!.remove();
    await db.kv.put({ key: OFFER_KEY, value: { dismissals: 1, lastDismissedAt: Date.now() - 15 * DAY, welcomeAt: null, mirrorAt: null } satisfies OfferState });
    await render();
    expect(card()).not.toBeNull();
  });

  it('never again after the third "Not now"', async () => {
    setUp('disconnected');
    await db.kv.put({ key: OFFER_KEY, value: { dismissals: 3, lastDismissedAt: Date.now() - 200 * DAY, welcomeAt: null, mirrorAt: null } satisfies OfferState });
    await render();
    expect(card()).toBeNull();
    expect(button('Connect Google Drive to save')).toBeDefined();
  });

  it('a card dismissed in the old Home nudge before counts too', async () => {
    setUp('disconnected');
    await db.kv.put({ key: 'drive.protectDismissedAt', value: Date.now() - DAY });
    await render();
    expect(card()).toBeNull();
  });

  it('no card when Drive is connected (the Save button is there instead), unavailable, or still being looked up', async () => {
    setUp('idle');
    await render();
    expect(card()).toBeNull();
    expect(button('Save to Google Drive')).toBeDefined();
    await act(async () => root!.unmount());
    host!.remove();
    setUp('disconnected', false);
    await render();
    expect(card()).toBeNull();
    expect(host!.querySelector('[data-drive-save]')).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    setUp('disconnected');
    useDrive.setState({ ready: false });
    await render();
    expect(card()).toBeNull();
    expect(host!.querySelector('[data-drive-save]')).toBeNull();
  });

  it('a Drive that needs reconnecting shows the plain Reconnect button, not the offer', async () => {
    setUp('error_auth');
    await render();
    expect(card()).toBeNull();
    expect(button('Reconnect Google Drive to save')).toBeDefined();
  });

  it('Arabic', async () => {
    await i18n.changeLanguage('ar');
    setUp('disconnected');
    await render();
    expect(text()).toContain('احتفظ بنسخة من كل حالة في جوجل درايف');
    expect(text()).toContain('تُنسخ حالاتك تلقائيًا، وتُحفظ هذه الملفات هناك أيضًا.');
    expect(button('ليس الآن')).toBeDefined();
    expect(button('اربط جوجل درايف للحفظ')).toBeDefined();
  });
});
