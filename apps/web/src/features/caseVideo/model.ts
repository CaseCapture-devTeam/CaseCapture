import type { CaseVideoCharge } from '@/domain/types';

/**
 * What a case remembers about its VIDEO charge (the film made on the device costs one case, once per case; the dentist's first video is free). Only that it was
 * paid, never money. Tolerant like every reader of a case from a backup or another device: it never throws, and nothing readable is "no memory", which is safe
 * (the server answers "already charged").
 */
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

export function parseCaseVideoCharge(raw: unknown): CaseVideoCharge | undefined {
  if (!isObj(raw) || !isTime(raw.chargedAt)) return undefined;
  return { chargedAt: raw.chargedAt };
}

/** Two copies of the memory: it is never lost, and the later confirmation wins. */
export function mergeVideoCharge(existing: CaseVideoCharge | undefined, incoming: CaseVideoCharge | undefined): CaseVideoCharge | undefined {
  if (!incoming?.chargedAt) return existing?.chargedAt ? existing : incoming;
  if (!existing?.chargedAt) return incoming;
  return incoming.chargedAt >= existing.chargedAt ? incoming : existing;
}
