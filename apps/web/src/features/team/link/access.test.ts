import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/features/auth/api';
import { askForStorage, browserAccessDeps, tryAccess, type AccessDeps } from './access';

/**
 * The sign-in ladder for a page in a frame, with a fake browser: it must always end in one of five states and must never ask the browser for storage access without the person's tap.
 */

const none = () => new ApiError(401, 'invalid_refresh');
const offline = () => new ApiError(0, 'offline');

function deps(over: Partial<AccessDeps> = {}): AccessDeps {
  return { refresh: vi.fn(async () => undefined), framed: false, ...over };
}

describe('tryAccess', () => {
  it('a sign-in that works is "ok" - framed or not - and nothing else is asked', async () => {
    for (const framed of [false, true]) {
      const d = deps({ framed, requestStorageAccess: vi.fn(), hasStorageAccess: vi.fn() });
      await expect(tryAccess(d)).resolves.toBe('ok');
      expect(d.requestStorageAccess).not.toHaveBeenCalled();
      expect(d.hasStorageAccess).not.toHaveBeenCalled();
    }
  });

  it('no network is "offline", never "sign in"; so is a server that is down', async () => {
    await expect(tryAccess(deps({ refresh: vi.fn(async () => Promise.reject(offline())) }))).resolves.toBe('offline');
    await expect(tryAccess(deps({ refresh: vi.fn(async () => Promise.reject(new ApiError(503, 'unavailable'))) }))).resolves.toBe('offline');
    await expect(tryAccess(deps({ framed: true, requestStorageAccess: vi.fn(), refresh: vi.fn(async () => Promise.reject(offline())) }))).resolves.toBe('offline');
  });

  it('on a page of its own, no sign-in means "sign in first"', async () => {
    await expect(tryAccess(deps({ refresh: vi.fn(async () => Promise.reject(none())) }))).resolves.toBe('signin');
    // (any other refusal too: a suspended account is not let in)
    await expect(tryAccess(deps({ refresh: vi.fn(async () => Promise.reject(new ApiError(403, 'account_suspended'))) }))).resolves.toBe('signin');
    await expect(tryAccess(deps({ refresh: vi.fn(async () => Promise.reject(new Error('odd'))) }))).resolves.toBe('signin');
  });

  it('in a frame with no storage question at all (an app\'s own browser) it is "cannot"', async () => {
    await expect(tryAccess(deps({ framed: true, refresh: vi.fn(async () => Promise.reject(none())) }))).resolves.toBe('cannot');
  });

  it('in a frame that may already use its cookies, no sign-in means "sign in first"', async () => {
    const d = deps({ framed: true, refresh: vi.fn(async () => Promise.reject(none())), hasStorageAccess: vi.fn(async () => true), requestStorageAccess: vi.fn() });
    await expect(tryAccess(d)).resolves.toBe('signin');
    expect(d.requestStorageAccess).not.toHaveBeenCalled();
  });

  it('in a frame that may not, it is "storage" - the person is asked with a button, and the browser is NOT asked yet', async () => {
    const d = deps({ framed: true, refresh: vi.fn(async () => Promise.reject(none())), hasStorageAccess: vi.fn(async () => false), requestStorageAccess: vi.fn() });
    await expect(tryAccess(d)).resolves.toBe('storage');
    expect(d.requestStorageAccess).not.toHaveBeenCalled();
    // a browser whose "do I have access" question fails is asked the same way
    const odd = deps({ framed: true, refresh: vi.fn(async () => Promise.reject(none())), hasStorageAccess: vi.fn(async () => Promise.reject(new Error('x'))), requestStorageAccess: vi.fn() });
    await expect(tryAccess(odd)).resolves.toBe('storage');
  });
});

describe('askForStorage (the tap)', () => {
  it('asks the browser once, then tries the sign-in again', async () => {
    let allowed = false;
    const d = deps({
      framed: true,
      refresh: vi.fn(async () => {
        if (!allowed) throw none();
      }),
      requestStorageAccess: vi.fn(async () => {
        allowed = true;
      }),
    });
    await expect(askForStorage(d)).resolves.toBe('ok');
    expect(d.requestStorageAccess).toHaveBeenCalledTimes(1);
  });

  it('a refusal is "cannot" and the sign-in is not even tried', async () => {
    const d = deps({ framed: true, requestStorageAccess: vi.fn(async () => Promise.reject(new DOMException('no', 'NotAllowedError'))) });
    await expect(askForStorage(d)).resolves.toBe('cannot');
    expect(d.refresh).not.toHaveBeenCalled();
  });

  it('allowed but still not signed in is "sign in first"; allowed but no network is "offline"; no API is "cannot"', async () => {
    await expect(askForStorage(deps({ framed: true, requestStorageAccess: vi.fn(async () => undefined), refresh: vi.fn(async () => Promise.reject(none())) }))).resolves.toBe('signin');
    await expect(askForStorage(deps({ framed: true, requestStorageAccess: vi.fn(async () => undefined), refresh: vi.fn(async () => Promise.reject(offline())) }))).resolves.toBe('offline');
    await expect(askForStorage(deps({ framed: true }))).resolves.toBe('cannot');
  });
});

describe('browserAccessDeps', () => {
  it('uses the document\'s own storage-access calls where the browser has them, and none where it has not', () => {
    const doc = document as Document & { hasStorageAccess?: unknown; requestStorageAccess?: unknown };
    expect(browserAccessDeps(async () => undefined, true).requestStorageAccess).toBeUndefined();
    const had = vi.fn(async () => true);
    const asked = vi.fn(async () => undefined);
    doc.hasStorageAccess = had;
    doc.requestStorageAccess = asked;
    try {
      const d = browserAccessDeps(async () => undefined, true);
      expect(d.framed).toBe(true);
      void d.requestStorageAccess!();
      void d.hasStorageAccess!();
      expect(asked).toHaveBeenCalledTimes(1);
      expect(had).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(doc, 'hasStorageAccess');
      Reflect.deleteProperty(doc, 'requestStorageAccess');
    }
  });
});
