import { TEAM_CASE_ID_RE } from '@casecapture/shared';
import type { CaseTeam, CaseTeamCharge } from '@/domain/types';
import { SHARE_KEY_CHARS, fromBase64Url, toBase64Url } from '@/features/share/crypto';

/**
 * Reading what a case says about its team sharing from anywhere (a backup file, Google Drive, another device): tolerant, never throws, and what comes out is
 * always a fresh, well-formed object. Small on purpose (no storage, no network): the backup reader and the merge rules import it.
 */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** A key as written in a link: exactly 43 base64url characters of a 32-byte key (the same test as `importKey`, without needing Web Crypto). */
export function isTeamKeyText(v: unknown): v is string {
  if (typeof v !== 'string' || v.length !== SHARE_KEY_CHARS) return false;
  try {
    const raw = fromBase64Url(v);
    return raw.length === 32 && toBase64Url(raw) === v;
  } catch {
    return false;
  }
}

/**
 * A case's team sharing. Anything without a valid id and key is "not shared": it can never become a pointer at somebody else's team case, because the id
 * and the key must both be well-formed. Switches that are missing read the safe way (the patient's details stay hidden).
 */
export function parseCaseTeam(raw: unknown): CaseTeam | undefined {
  if (!isObj(raw)) return undefined;
  if (typeof raw.id !== 'string' || !TEAM_CASE_ID_RE.test(raw.id) || !isTeamKeyText(raw.key)) return undefined;
  const sharedAt = isTime(raw.sharedAt) ? raw.sharedAt : 0;
  return {
    id: raw.id,
    key: raw.key,
    showPatient: raw.showPatient === true,
    allowExport: raw.allowExport !== false,
    sharedAt,
    publishedAt: isTime(raw.publishedAt) ? raw.publishedAt : 0,
    hash: typeof raw.hash === 'string' ? raw.hash.slice(0, 64) : '',
    appliedSeq: typeof raw.appliedSeq === 'number' && Number.isInteger(raw.appliedSeq) && raw.appliedSeq >= 0 ? raw.appliedSeq : 0,
  };
}

/** The memory that the case's team sharing was charged (only that it was, never money). Nothing readable is "no memory", which is safe: the server says "already charged". */
export function parseCaseTeamCharge(raw: unknown): CaseTeamCharge | undefined {
  if (!isObj(raw) || !isTime(raw.chargedAt)) return undefined;
  return { chargedAt: raw.chargedAt };
}

/**
 * Two copies of a case's team sharing, for the merge of a newer copy over the device's: the incoming one is kept when there is one, but the position in the
 * journal only ever moves forward (an older copy must never make this device replay what was absorbed), and the memory of having paid is never lost.
 */
export function mergeTeam(existing: CaseTeam | undefined, incoming: CaseTeam | undefined): CaseTeam | undefined {
  if (!incoming) return existing;
  if (!existing || existing.id !== incoming.id) return incoming;
  return { ...incoming, appliedSeq: Math.max(existing.appliedSeq, incoming.appliedSeq) };
}

export function mergeTeamCharge(existing: CaseTeamCharge | undefined, incoming: CaseTeamCharge | undefined): CaseTeamCharge | undefined {
  if (!incoming?.chargedAt) return existing?.chargedAt ? existing : incoming;
  if (!existing?.chargedAt) return incoming;
  return incoming.chargedAt >= existing.chargedAt ? incoming : existing;
}
