import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { PaymentsSettings } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { runTx } from '../db/tx.js';
import { files } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { audit, type AuditCtx } from './audit.js';
import { getSettingsGroup, writeSettingsGroup } from './consoleSettings.js';
import { detectReceiptType, newStorageKey } from './files.js';
import { qrUrlFor } from './settings.js';

/** The InstaPay QR image: at most 2 MB; PNG, JPEG or WebP decided by the file's real bytes (PDFs are not accepted). */
export const QR_MAX_BYTES = 2 * 1024 * 1024;

export type QrCheck = { ok: true; mime: 'image/png' | 'image/jpeg' | 'image/webp'; sha256: string } | { ok: false; reason: 'empty' | 'too_large' | 'unsupported_type' };

export function checkQrImage(bytes: Uint8Array): QrCheck {
  if (bytes.length === 0) return { ok: false, reason: 'empty' };
  if (bytes.length > QR_MAX_BYTES) return { ok: false, reason: 'too_large' };
  const detected = detectReceiptType(bytes);
  if (!detected || detected.mime === 'application/pdf') return { ok: false, reason: 'unsupported_type' };
  return { ok: true, mime: detected.mime, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/**
 * Store a new QR image and make it the current one in the payment settings (one transaction). The previous QR file is
 * deleted afterwards. Returns the new file id and its public URL.
 */
export async function replaceQrImage(
  deps: Pick<AppDeps, 'db' | 'storage'>,
  ctx: AuditCtx,
  image: { bytes: Uint8Array; mime: string; sha256: string },
): Promise<{ fileId: string; url: string; oldKey: string | null }> {
  const { db, storage } = deps;
  if (!ctx.actorId) throw new ApiError(401, 'unauthorized', 'Sign in first.');
  const storageKey = newStorageKey();
  await storage.put(storageKey, image.bytes, image.mime);

  let result: { fileId: string; oldKey: string | null };
  try {
    result = await runTx(db, async (tx) => {
      const [file] = await tx
        .insert(files)
        .values({ ownerUserId: ctx.actorId!, purpose: 'qr', mime: image.mime, size: image.bytes.length, sha256: image.sha256, storageKey, createdAt: new Date(ctx.now) })
        .returning({ id: files.id });
      const before = (await getSettingsGroup(tx, 'payments')) as PaymentsSettings;
      const after: PaymentsSettings = { ...before, instapay: { ...before.instapay, qrFileId: file!.id } };
      await writeSettingsGroup(tx, 'payments', after, ctx.now);

      let oldKey: string | null = null;
      if (before.instapay.qrFileId) {
        const [old] = await tx.delete(files).where(and(eq(files.id, before.instapay.qrFileId), eq(files.purpose, 'qr'))).returning({ key: files.storageKey });
        oldKey = old?.key ?? null;
      }
      await audit(tx, ctx, 'settings.update', { type: 'settings', id: 'payments' }, { qrFileId: before.instapay.qrFileId }, { qrFileId: file!.id }, { change: 'qr_image' });
      return { fileId: file!.id, oldKey };
    });
  } catch (err) {
    await storage.delete(storageKey).catch(() => undefined);
    throw err;
  }
  if (result.oldKey) await storage.delete(result.oldKey).catch((err) => console.error('Could not delete the old QR file', err));
  return { fileId: result.fileId, url: qrUrlFor(result.fileId)!, oldKey: result.oldKey };
}

/** The bytes of a public file. Only QR images are public; everything else (receipts) answers "not found". */
export async function getPublicQr(deps: Pick<AppDeps, 'db' | 'storage'>, id: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const [file] = await deps.db.select().from(files).where(and(eq(files.id, id), eq(files.purpose, 'qr'))).limit(1);
  if (!file) return null;
  const bytes = await deps.storage.get(file.storageKey);
  return bytes ? { bytes, mime: file.mime } : null;
}
