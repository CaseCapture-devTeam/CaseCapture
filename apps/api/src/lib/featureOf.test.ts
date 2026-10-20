import { describe, expect, it } from 'vitest';
import { USAGE_FEATURES } from '@casecapture/shared';
import { featureOf } from './featureOf.js';

const cases: [string, string, string][] = [
  ['GET', '/v1/me/pulse', 'live'],
  ['POST', '/v1/me/drive-beat', 'live'],
  ['GET', '/v1/me/live', 'live'],
  ['GET', '/v1/me/live/anything/deeper', 'live'],
  ['GET', '/v1/me/library', 'library'],
  ['PUT', '/v1/me/library', 'library'],
  ['GET', '/v1/me', 'account'],
  ['GET', '/v1/me/prefs', 'account'],
  ['PATCH', '/v1/me/profile', 'account'],
  ['PUT', '/v1/me/logo', 'account'],
  ['GET', '/v1/me/devices', 'account'],
  ['POST', '/v1/auth/login', 'account'],
  ['POST', '/v1/auth/refresh', 'account'],
  ['GET', '/v1/licence', 'account'],
  ['POST', '/v1/sync', 'account'],
  ['GET', '/v1/mfa/status', 'account'],
  ['PUT', '/v1/me/drive', 'account'],
  ['POST', '/v1/drive/token', 'account'],
  ['GET', '/v1/team-cases', 'shared_cases'],
  ['GET', '/v1/team-link/AbCdEfGh12345678', 'shared_cases'],
  ['PUT', '/v1/team-cases/AbCdEfGh12345678/body', 'shared_cases'],
  ['POST', '/v1/team-invites/AbCdEfGh12345678/accept', 'shared_cases'],
  ['GET', '/v1/dentists/search', 'shared_cases'],
  ['PUT', '/v1/me/team-device', 'shared_cases'],
  ['GET', '/v1/patient-pages', 'patient_pages'],
  ['PUT', '/v1/patient-pages/AbCdEfGh12345678', 'patient_pages'],
  ['GET', '/v1/public/patient-page/AbCdEfGh12345678', 'patient_pages'],
  ['POST', '/v1/share', 'share_links'],
  ['DELETE', '/v1/share/AbCdEfGh12345678', 'share_links'],
  ['GET', '/v1/public/share/AbCdEfGh12345678', 'share_links'],
  ['POST', '/v1/public/share/AbCdEfGh12345678/beacon', 'share_links'],
  ['POST', '/v1/charges', 'payments'],
  ['GET', '/v1/subscription', 'payments'],
  ['GET', '/v1/wallet', 'payments'],
  ['GET', '/v1/plans', 'payments'],
  ['POST', '/v1/payment-requests', 'payments'],
  ['GET', '/v1/referral', 'payments'],
  ['GET', '/v1/notifications', 'notifications'],
  ['POST', '/v1/notifications/read', 'notifications'],
  ['GET', '/v1/push/key', 'notifications'],
  ['PUT', '/v1/me/push', 'notifications'],
  ['POST', '/v1/announcements/x/event', 'notifications'],
  ['GET', '/v1/support', 'support'],
  ['POST', '/v1/support/messages', 'support'],
  ['GET', '/v1/admin/overview', 'console'],
  ['PUT', '/v1/admin/settings/rules', 'console'],
  ['GET', '/v1/public/files/abc', 'public'],
  ['GET', '/v1/public/team-invite/abc', 'public'],
  ['GET', '/v1/public/unsubscribe', 'public'],
  ['GET', '/v1/app-config', 'public'],
  ['GET', '/v1/content', 'public'],
  ['GET', '/v1/legal/terms', 'public'],
  ['GET', '/health', 'other'],
  ['GET', '/v1/something-new', 'other'],
  ['GET', '/', 'other'],
  ['GET', '/v1', 'other'],
];

describe('featureOf', () => {
  it.each(cases)('%s %s -> %s', (method, path, expected) => {
    expect(featureOf(method, path)).toBe(expected);
  });

  it('ignores a query string and a trailing slash', () => {
    expect(featureOf('GET', '/v1/me/pulse?x=1')).toBe('live');
    expect(featureOf('GET', '/v1/me/library/')).toBe('library');
  });

  it('never answers with anything but a listed group, and uses every group at least once in this table', () => {
    const answers = new Set(cases.map(([m, p]) => featureOf(m, p)));
    for (const answer of answers) expect(USAGE_FEATURES).toContain(answer);
    expect([...answers].sort()).toEqual([...USAGE_FEATURES].sort());
  });

  it('does not take a lookalike prefix for a group (/v1/shared, /v1/team-casesX)', () => {
    expect(featureOf('GET', '/v1/shared')).toBe('other');
    expect(featureOf('GET', '/v1/team-casesX')).toBe('other');
    expect(featureOf('GET', '/v1/me/pulses')).toBe('account');
  });
});
