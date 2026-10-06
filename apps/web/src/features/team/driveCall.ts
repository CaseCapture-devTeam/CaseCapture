import { AuthExpired } from '@/features/drive/provider';
import { driveAuth } from '@/features/drive/auth';

/**
 * One Google Drive call for the sharing test, made with this device's own Drive sign-in (`driveAuth.getAccessToken`, the same source the
 * backup uses, and the same `drive.file` permission). It never throws: whatever happens comes back as a reply with the raw HTTP status and
 * Google's own reason word, because the test is about WHAT Google says. The access token goes into the request header and nowhere else: it
 * is not in the reply, not in a message and not logged.
 */

export interface DriveRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  url: string;
  /** A JSON body. */
  json?: unknown;
  /** A multipart upload (metadata + content), as `multipart()` builds it. */
  upload?: { body: Blob; contentType: string };
  /** False = no sign-in on the call (the "anyone with the link, no account" read). */
  auth?: boolean;
}

export interface DriveReply {
  /** The HTTP status, or 0 when no answer came (see `reason`). */
  status: number;
  ok: boolean;
  /** Google's reason word ("notFound", "insufficientFilePermissions"), or ours when nothing answered: "offline", "not_connected", "sign_in_failed". */
  reason: string | null;
  /** The answer, when it was JSON. */
  json: unknown;
}

export interface DriveCaller {
  call(req: DriveRequest): Promise<DriveReply>;
}

export interface CallerDeps {
  getToken?: () => Promise<string>;
  fetch?: typeof fetch;
  online?: () => boolean;
}

/** The reason word in a Google error answer: `error.errors[0].reason`, else `error.status`. */
export function reasonOf(json: unknown): string | null {
  const err = (json as { error?: { errors?: { reason?: unknown }[]; status?: unknown } } | null | undefined)?.error;
  const first = err?.errors?.[0]?.reason;
  if (typeof first === 'string') return first.slice(0, 80);
  return typeof err?.status === 'string' ? err.status.slice(0, 80) : null;
}

export function createDriveCaller(deps: CallerDeps = {}): DriveCaller {
  const getToken = deps.getToken ?? (() => driveAuth.getAccessToken());
  const doFetch = deps.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const online = deps.online ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  return {
    async call(req) {
      if (!online()) return { status: 0, ok: false, reason: 'offline', json: null };
      const headers: Record<string, string> = {};
      if (req.auth !== false) {
        try {
          headers.Authorization = `Bearer ${await getToken()}`;
        } catch (e) {
          return { status: 0, ok: false, reason: e instanceof AuthExpired ? 'not_connected' : 'sign_in_failed', json: null };
        }
      }
      let body: BodyInit | undefined;
      if (req.upload) {
        body = req.upload.body;
        headers['Content-Type'] = req.upload.contentType;
      } else if (req.json !== undefined) {
        body = JSON.stringify(req.json);
        headers['Content-Type'] = 'application/json';
      }
      let res: Response;
      try {
        res = await doFetch(req.url, { method: req.method, headers, body });
      } catch {
        return { status: 0, ok: false, reason: 'offline', json: null };
      }
      let json: unknown = null;
      try {
        json = await res.json();
      } catch {
        /* no body (204) or not JSON */
      }
      return { status: res.status, ok: res.ok, reason: res.ok ? null : (reasonOf(json) ?? 'error'), json };
    },
  };
}
