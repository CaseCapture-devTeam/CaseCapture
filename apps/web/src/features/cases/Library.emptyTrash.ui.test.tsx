import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims, type ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useReferral } from '@/features/referral/store';
import { DRIVE_IDLE, useDrive } from '@/features/drive/store';
import { ConfirmHost, dismissAllConfirms } from '@/ui/overlays';
import { blankCase } from './repo';
import Library from './Library';

const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ online: true, licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true } } as unknown as LicenceClaims });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status: 'idle' });
  await openUserDb('library-empty-trash-test');
  await db.cases.clear();
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
});
afterEach(async () => {
  dismissAllConfirms();
  await act(async () => void (await new Promise((r) => setTimeout(r, 80))));
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useDrive.setState({ ...DRIVE_IDLE });
  useReferral.getState().reset();
});

const settle = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const buttonByText = (re: RegExp) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent ?? ''))!;

describe('Empty trash', () => {
  it('asks about EVERY case in the trash (the real number), also when a search shows only some of them: the question and the Drive choice agree', async () => {
    const mk = (name: string, trashed: boolean) => ({ ...blankCase(getSpecialty('endo')), patient: { ...blankCase(getSpecialty('endo')).patient, name }, deletedAt: trashed ? Date.now() : null });
    await db.cases.bulkPut([mk('Ali', true), mk('Alia', true), mk('Mona', true), mk('Sara', true), mk('Live', false)]);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<MemoryRouter initialEntries={['/cases']}><ConfirmHost /><Library /></MemoryRouter>));
    await settle(300);
    await act(async () => buttonByText(/^Trash$/).click());
    await settle();
    // The search box narrows the list to the two Ali cases.
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Ali');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle();
    await act(async () => buttonByText(/^Empty trash$/).click());
    await settle();
    expect(document.body.textContent).toContain('(4)');
    expect(document.body.textContent).toContain("Also move these 4 patients' folders in Google Drive to the bin");
    await act(async () => buttonByText(/^Cancel$/).click());
    await settle();
    expect(await db.cases.count()).toBe(5); // nothing was deleted
  });
});
