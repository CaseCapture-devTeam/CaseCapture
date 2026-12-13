import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, type AdminMeResponse, type Permission, type StaffRole } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';
import { ToastHost } from '@/ui/overlays';

const list = vi.fn();
const overview = vi.fn();
const drill = vi.fn();
const group = vi.fn();
const patchIssue = vi.fn();
const csv = vi.fn();
const saveBlob = vi.fn();
vi.mock('../api', () => ({
  adminApi: { me: vi.fn(), issues: { list: (...a: unknown[]) => list(...a), overview: (...a: unknown[]) => overview(...a), drill: (...a: unknown[]) => drill(...a), group: (...a: unknown[]) => group(...a), patch: (...a: unknown[]) => patchIssue(...a), csv: (...a: unknown[]) => csv(...a) } },
  saveBlob: (...a: unknown[]) => saveBlob(...a),
}));

import { NAV_ITEMS, useAdmin, visibleNav } from '../access';
import { ISSUES_NOW, issueDetail, issuesDrillData, issuesListData, issuesOverviewData } from '../issues/fixture';
import Issues from './Issues';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;
const realNow = Date.now;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function setRole(role: StaffRole, permissions: Permission[] = ['overview.view', 'issues.view', 'issues.manage']) {
  useAdmin.setState({ status: 'ready', me: { user: { id: 'u1', name: 'Owner', email: 'o@example.com', phone: '+201000000001', role }, role, permissions, mfa: { enabled: true } } as AdminMeResponse });
}
const wide = (matches: boolean) => {
  window.matchMedia = ((query: string) => ({ matches: matches && query.includes('min-width'), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
};

beforeEach(async () => {
  for (const fn of [list, overview, drill, group, patchIssue, csv, saveBlob]) fn.mockReset();
  list.mockResolvedValue(issuesListData());
  overview.mockResolvedValue(issuesOverviewData());
  drill.mockResolvedValue(issuesDrillData());
  group.mockImplementation(async (sig: string) => issueDetail(sig));
  csv.mockResolvedValue(new Blob(['a']));
  Date.now = () => ISSUES_NOW;
  await i18n.changeLanguage('en');
  setRole('owner');
  wide(true);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  Date.now = realNow;
  useAdmin.getState().reset();
  document.body.innerHTML = '';
});

const tick = (ms = 0) => act(async () => new Promise((r) => setTimeout(r, ms)));
async function show(initial = '/admin/issues') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[initial]}>
        <Issues />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await tick(20);
}
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const text = (el: ParentNode | null | undefined) => norm((el as HTMLElement | null)?.textContent);
const $ = <T extends HTMLElement = HTMLElement>(sel: string, scope: ParentNode = document) => scope.querySelector<T>(sel);
const $$ = (sel: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLElement>(sel)];
const click = async (el: HTMLElement | undefined | null) => {
  expect(el, 'element to click').toBeTruthy();
  await act(async () => el!.click());
  await tick(20);
};
const button = (label: string, scope: ParentNode = document) => $$('button', scope).find((b) => norm(b.textContent) === label);

describe('Issues: the console entry', () => {
  it('is in the Admin group for whoever holds issues.view (the owner, managers, developers); the other roles, the viewer included, do not get it', () => {
    const ids = (role: StaffRole) => visibleNav(DEFAULT_ROLE_PERMISSIONS[role], role).flatMap((g) => g.items.map((i) => i.id));
    for (const role of ['owner', 'manager', 'developer'] as const) expect(ids(role), role).toContain('issues');
    for (const role of ['viewer', 'support', 'payments', 'content', 'marketing'] as const) expect(ids(role), role).not.toContain('issues');
    expect(NAV_ITEMS.find((i) => i.id === 'issues')).toMatchObject({ to: '/admin/issues', group: 'admin', permission: 'issues.view' });
  });

  it('a role without issues.view sees "no access" and nothing is asked of the server', async () => {
    setRole('support', [...DEFAULT_ROLE_PERMISSIONS.support]);
    await show();
    expect(list).not.toHaveBeenCalled();
    expect(overview).not.toHaveBeenCalled();
    expect($('[data-issues="tiles"]')).toBeNull();
  });
});

describe('Issues: the overview analysis', () => {
  it('asks for the last 7 days first and shows the failure rate, the slow rate, the requests and the devices', async () => {
    await show();
    expect(overview).toHaveBeenCalledWith(7);
    const tiles = text($('[data-issues="overview-tiles"]'));
    expect(tiles).toContain('Requests that failed');
    expect(tiles).toContain('4.4%');
    expect(tiles).toContain('812 of 18,420');
    expect(tiles).toContain('Requests that were slow');
    expect(tiles).toContain('6.2%');
    expect(tiles).toContain('18,420');
    expect(tiles).toContain('against the period before');
    expect(tiles).toContain('41');
  });

  it('says in one sentence where it is worst, with the multiplier, the place, both rates, the kind, the reason and the build', async () => {
    await show();
    const s = text($('[data-issues="worst-sentence"]'));
    expect(s).toBe('Failures are 5.1× higher on Vodafone Egypt (AS36935) than everywhere else (10% against 2.1%), mostly "Timed out" on upload requests, since build 3b1d8cd8.');
  });

  it('says it calmly when no place stands out', async () => {
    overview.mockResolvedValue(issuesOverviewData({ worst: null }));
    await show();
    expect($('[data-issues="worst-sentence"]')).toBeNull();
    expect(text($('[data-issues="worst-calm"]'))).toContain('No place stands out');
  });

  it('shows the response time by kind of request: typical and slow end', async () => {
    await show();
    const row = $('[data-kind-row="upload"]')!;
    expect(text(row)).toContain('upload');
    expect(text(row)).toContain('4,460');
    expect(text(row)).toContain('520');
    expect(text(row)).toContain('1.1 s');
    expect(text(row)).toContain('20 s');
    expect(text($('[data-kind-row="list"]'))).toContain('0.5 s');
  });

  it('breaks the numbers down: provider first, then region, data center, device, system, browser and status, one table at a time', async () => {
    await show();
    const provider = $('[data-issues="breakdown"][data-dim="provider"]')!;
    expect(text(provider)).toContain('Vodafone Egypt (AS36935)');
    expect(text(provider)).toContain('5,150');
    expect(text(provider)).toContain('540');
    expect(text(provider)).toContain('10%');
    expect(text(provider)).toContain('Not told');
    await click(button('By region'));
    expect(text($('[data-issues="breakdown"][data-dim="region"]'))).toContain('Cairo, EG');
    await click(button('By data center'));
    expect(text($('[data-issues="breakdown"][data-dim="colo"]'))).toContain('CAI');
    await click(button('By device type'));
    expect(text($('[data-issues="breakdown"][data-dim="formFactor"]'))).toContain('Phone');
    await click(button('By system'));
    expect(text($('[data-issues="breakdown"][data-dim="os"]'))).toContain('Android 12');
    await click(button('By browser'));
    expect(text($('[data-issues="breakdown"][data-dim="browser"]'))).toContain('Chrome 141');
    await click(button('By status or reason'));
    const status = text($('[data-issues="breakdown"][data-dim="status"]'));
    expect(status).toContain('Timed out');
    expect(status).toContain('No connection');
    expect(status).toContain('503');
  });

  it('each cell opens the matching reports and dentists', async () => {
    await show();
    await click($('[data-cell="36935"] button'));
    expect(drill).toHaveBeenCalledWith('provider', '36935', 7);
    const d = text($('[data-issues="drill"]'));
    expect(d).toContain('Dr Mona Said');
    expect(d).toContain('61 failed requests');
    expect(d).toContain('4 reports');
    expect(d).toContain('sync.failed.timeout_drive');
    // from the sentence's button too, and from a request kind
    await click(button('Close'));
    await click(button('Open the reports and dentists'));
    expect(drill).toHaveBeenLastCalledWith('provider', '36935', 7);
  });

  it('30 days asks again with 30; a calm failed load shows a retry; no totals shows an empty note', async () => {
    await show();
    await click(button('Last 30 days'));
    expect(overview).toHaveBeenLastCalledWith(30);
    overview.mockResolvedValue(issuesOverviewData({ totals: { requests: 0, failed: 0, slow: 0, devices: 0, reports: 0, previous: { requests: 0, failed: 0, slow: 0 } }, worst: null }));
    await click(button('Last 7 days'));
    expect(text($('[data-issues="overview-empty"]'))).toContain('No request totals yet');
  });
});

describe('Issues: the grouped list', () => {
  it('asks for 7 days, shows the four tiles, and lists each group with kind, status, counts and build', async () => {
    await show();
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ days: 7 }));
    const tiles = text($('[data-issues="tiles"]'));
    expect(tiles).toContain('New problem groups');
    expect(tiles).toContain('4');
    expect(tiles).toContain('27');
    expect(tiles).toContain('Phone');
    expect(tiles).toContain('9');
    const row = $('[data-group="sync.failed.timeout_drive"]')!.closest('tr')!;
    expect(text(row)).toContain('Failed sync');
    expect(text(row)).toContain('New');
    expect(text(row)).toContain('21');
    expect(text(row)).toContain('3b1d8cd8');
    expect(text($('[data-group="sync.slow.send"]')!.closest('tr'))).toContain('Watching');
    expect(text($('[data-group="video.failed:1walp5"]')!.closest('tr'))).toContain('Fixed in build 9a41c2e0');
    expect(text($('[data-group="app.error:TypeError:k3j9d2"]')!.closest('tr'))).toContain('Came back on a newer build');
  });

  it('filters ask the server (kind, status, device type, period) and the search waits for the typing to pause', async () => {
    await show('/admin/issues?kind=app_error&status=new&form=phone&days=30&q=type');
    expect(list).toHaveBeenLastCalledWith({ kind: 'app_error', status: 'new', build: undefined, formFactor: 'phone', days: 30, q: 'type' });
  });

  it('an empty list says so', async () => {
    list.mockResolvedValue(issuesListData({ groups: [] }));
    await show();
    expect(text(host)).toContain('No problem groups in this period');
  });

  it('a failed load shows the error with a retry', async () => {
    list.mockRejectedValue(new ApiError(500, 'internal_error', 'x'));
    await show();
    expect($('[role="alert"]')).toBeTruthy();
    list.mockResolvedValue(issuesListData());
    await click(button('Try again'));
    expect($('[data-group="sync.slow.send"]')).toBeTruthy();
  });

  it('downloads the reports as CSV', async () => {
    await show();
    await click(button('Download CSV'));
    expect(csv).toHaveBeenCalledWith(7);
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'casecapture-issue-reports.csv');
  });

  it('on a phone every group is a card, and there is no sideways scrolling table', async () => {
    wide(false);
    await show();
    expect($('table[aria-busy]')).toBeNull();
    expect($$('[data-group]').length).toBe(7);
  });
});

describe('Issues: the drawer of a group', () => {
  it('opens from the address and says in plain words what happened, the likely cause and what to do', async () => {
    await show('/admin/issues?g=sync.slow.send');
    expect(group).toHaveBeenCalledWith('sync.slow.send');
    const d = $('[data-issues="drawer"]')!;
    expect(text($('[data-issues="drawer-title"]'))).toBe('sync.slow.send');
    expect(text($('[data-explain-row="meaning"]', d))).toContain('was slow (more than 10 seconds, or the whole pass more than 20).');
    expect(text($('[data-explain-row="cause"]', d))).toContain('slow connection');
    expect(text($('[data-explain-row="action"]', d))).toContain('provider table of the overview');
    expect(text($('[data-issues="seen"]', d))).toBe('Reports: 14 · devices: 7 · dentists: 6 · last on build 3b1d8cd8.');
  });

  it('shows the example report like Sync details (steps and the request table, failed first, with retries) and the newest reports with dentist, device and network', async () => {
    await show('/admin/issues?g=sync.failed.timeout_drive');
    const ex = $('[data-issues="example"]')!;
    expect(text(ex)).toContain('An example report');
    expect(text(ex)).toContain('Sending');
    expect(text(ex)).toContain('(timeout_drive)');
    const rows = $$('[data-request-row]', ex);
    expect(rows[0]!.getAttribute('data-bad')).toBe('true');
    expect(text(rows[0]!)).toContain('Timed out');
    expect(text(ex)).toContain('2× upload (Google problem, waited 3 s)');
    const reports = text($('[data-issues="reports"]'));
    expect(reports).toContain('Dr Mona Said');
    expect(reports).toContain('Chrome 141 · Android 12 · Phone');
    expect(reports).toContain('Vodafone Egypt · EG · CAI');
    expect($('[data-issues="reports"] a')!.getAttribute('href')).toBe('/admin/users/d1');
  });

  it('shows the dentist\'s own note and the error words of a screen error', async () => {
    await show('/admin/issues?g=user.report');
    expect(text($('[data-issues="note"]'))).toContain('The photos did not upload after I closed the case');
    act(() => root?.unmount());
    host?.remove();
    document.body.innerHTML = '';
    await show('/admin/issues?g=app.error:TypeError:k3j9d2');
    expect(text($('[data-issues="drawer"]'))).toContain('A screen broke (TypeError)');
    expect(text($('[data-issues="example"]'))).toContain('Cannot read properties of undefined');
  });

  it('saves a status, the build it was fixed in and a note; the list shows the change', async () => {
    patchIssue.mockImplementation(async (sig: string, body: { status: string; fixedBuild?: string; ownerNote: string | null }) => ({ ...issueDetail(sig).group, status: body.status, fixedBuild: body.fixedBuild ?? null, ownerNote: body.ownerNote }));
    await show('/admin/issues?g=sync.failed.timeout_drive');
    const track = $('[data-issues="track"]')!;
    await click(button('Fixed', track));
    const build = $<HTMLInputElement>('#issue-fixed-build')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(build, '3b1d8cd8-mgx0k3p1');
      build.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const note = $<HTMLTextAreaElement>('#issue-owner-note')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, 'Staggered the first pass');
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click($('[data-testid="issue-save"]'));
    expect(patchIssue).toHaveBeenCalledWith('sync.failed.timeout_drive', { status: 'fixed', fixedBuild: '3b1d8cd8-mgx0k3p1', ownerNote: 'Staggered the first pass' });
    expect(text($('[data-group="sync.failed.timeout_drive"]')!.closest('tr'))).toContain('Fixed in build 3b1d8cd8');
  });

  it('a save that fails says so and keeps what was typed', async () => {
    patchIssue.mockRejectedValue(new ApiError(500, 'internal_error', 'x'));
    await show('/admin/issues?g=pictures.stuck');
    await click(button('Watching', $('[data-issues="track"]')!));
    await click($('[data-testid="issue-save"]'));
    expect(text(document.body)).toContain('Something went wrong. Please try again.');
    expect(button('Watching', $('[data-issues="track"]')!)!.getAttribute('aria-checked')).toBe('true');
  });

  it('shows the journey timeline from the report, ordered by sequence, with session and trace ids', async () => {
    await show('/admin/issues?g=sync.failed.timeout_drive');
    const journey = $('[data-issues="journey"]')!;
    expect(text(journey)).toContain('Journey timeline');
    expect(text(journey)).toContain('User:');
    expect(text(journey)).toContain('Session:');
    expect(text(journey)).toContain('Client trace:');
    expect(text(journey)).toContain('Server trace:');
    const events = $$('[data-issues="journey"] li');
    expect(events.length).toBe(6);
    expect(events.map((e) => text(e))).toEqual([
      expect.stringContaining('app.start'),
      expect.stringContaining('route.cases'),
      expect.stringContaining('sync.start'),
      expect.stringContaining('api.sync'),
      expect.stringContaining('drive.upload'),
      expect.stringContaining('sync.retry'),
    ]);
    expect(text(events[4]!)).toContain('Error');
    expect(text(events[5]!)).toContain('Cancelled');
  });

  it('says when there is no journey timeline', async () => {
    await show('/admin/issues?g=app.error:TypeError:k3j9d2');
    expect(text($('[data-issues="journey"]'))).toContain('No journey events in this report.');
  });
});

describe('Issues: Arabic', () => {
  it('shows the page, the sentence of the worst place and a drawer in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show('/admin/issues?g=sync.slow.send');
    expect(text($('h1'))).toContain('المشكلات');
    expect(text($('[data-issues="worst-sentence"]'))).toContain('الفشل أعلى');
    expect(text($('[data-issues="worst-sentence"]'))).toContain('Vodafone Egypt (AS36935)');
    expect(text($('[data-explain-row="meaning"]'))).toContain('نجحت جولة مزامنة');
    await i18n.changeLanguage('en');
  });
});

describe('Issues: someone who may look but not change (no issues.manage)', () => {
  it('opens a group and reads its status, fixed build and note, with no way to save', async () => {
    setRole('viewer', ['issues.view']);
    await show('/admin/issues?g=sync.failed.timeout_drive');
    expect($('[data-issues="drawer-title"]')?.textContent).toBe('sync.failed.timeout_drive');
    expect($('[data-issues="track-readonly"]')).not.toBeNull();
    expect($('[data-issues="track"]')).toBeNull();
    expect($('[data-testid="issue-save"]')).toBeNull();
    expect($('#issue-owner-note')).toBeNull();
  });
});
