import type { UsageFeature } from '@casecapture/shared';

/**
 * Which FEATURE GROUP a request belongs to, from its method and path only. The usage meter keeps this word - never the path itself (a path can carry the
 * id of a case, a page or a person). A route nobody listed lands in `other`, so a new route still counts and shows up as a reason to give it a group.
 */
export function featureOf(method: string, path: string): UsageFeature {
  void method; // kept in the signature: a group may one day depend on the verb
  const parts = path.split('?')[0]!.split('/').filter(Boolean);
  if (parts[0] !== 'v1') return 'other';
  const [, a, b] = parts;
  switch (a) {
    case 'me':
      return meFeature(b);
    case 'auth':
    case 'mfa':
    case 'licence':
    case 'sync':
    case 'drive':
      return 'account';
    case 'team-cases':
    case 'team-link':
    case 'team-invites':
    case 'dentists':
      return 'shared_cases';
    case 'patient-pages':
      return 'patient_pages';
    case 'share':
      return 'share_links';
    case 'charges':
    case 'subscription':
    case 'plans':
    case 'wallet':
    case 'payment-requests':
    case 'referral':
      return 'payments';
    case 'notifications':
    case 'push':
    case 'announcements':
      return 'notifications';
    case 'support':
      return 'support';
    case 'admin':
      return 'console';
    case 'public':
      return b === 'patient-page' ? 'patient_pages' : b === 'share' ? 'share_links' : 'public';
    case 'app-config':
    case 'content':
    case 'legal':
      return 'public';
    default:
      return 'other';
  }
}

/** `/v1/me/...`: what the open app asks all day is `live`; the synced library has its own group; the team and phone-notification pieces belong to their features; the rest is the account. */
function meFeature(second: string | undefined): UsageFeature {
  if (second === undefined) return 'account';
  if (second === 'pulse' || second === 'live' || second === 'drive-beat') return 'live';
  if (second === 'library') return 'library';
  if (second === 'team-account' || second === 'team-device') return 'shared_cases';
  if (second === 'push') return 'notifications';
  return 'account';
}
