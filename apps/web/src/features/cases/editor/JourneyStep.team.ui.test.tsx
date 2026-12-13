import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { blankCase } from '../repo';
import { JourneyStep } from './JourneyStep';
import { plugSampleStore, resetTeamTest, setTeams } from '@/features/team/testKit';

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const wait = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  userId = `journey-team-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  Element.prototype.scrollIntoView = vi.fn();
  plugSampleStore();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  resetTeamTest();
  closeUserDb();
  await deleteUserDb(userId);
});

async function show(team: boolean): Promise<CaseRecord> {
  let c = blankCase(getSpecialty('ortho'));
  if (team) c = { ...c, team: { id: 'TTTTTTTTTTTTTTTT', key: 'A'.repeat(43), showPatient: false, allowExport: true, sharedAt: 1, publishedAt: Date.now(), hash: '', appliedSeq: 0 } };
  await db.cases.put(c);
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><JourneyStep /></MemoryRouter>));
  await wait(60);
  return c;
}
const teamBtn = () => host!.querySelector<HTMLButtonElement>('[data-testid="team-page-open"], [data-testid="team-share-open"]');

describe('the team button in the treatment journey', () => {
  it('is "Team page" on a shared case, in the same row as the patient page button', async () => {
    setTeams(true);
    await show(true);
    expect(teamBtn()!.textContent).toBe('Team page');
    expect(teamBtn()!.getAttribute('data-testid')).toBe('team-page-open');
    const patientPage = host!.querySelector('[data-testid="pp-open"]');
    if (patientPage) expect(teamBtn()!.parentElement).toBe(patientPage.parentElement);
  });

  it('is "Share with colleagues" on a case that is not shared yet', async () => {
    setTeams(true);
    await show(false);
    expect(teamBtn()!.textContent).toBe('Share with colleagues');
  });

  it('is not there while the owner team switch is off', async () => {
    setTeams(false);
    await show(true);
    expect(teamBtn()).toBeNull();
  });
});
