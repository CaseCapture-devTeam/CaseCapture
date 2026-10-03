import { resolveStrategy, strategyKey, type Platform } from '@/features/export/deliver';

/** One line of the check: a file kind built on this device (or not). */
export interface CheckRow {
  id: 'pptx' | 'pdf' | 'html' | 'story';
  label: string;
  status: 'waiting' | 'running' | 'pass' | 'fail';
  /** How long building took. */
  ms?: number;
  /** Size of the file in bytes. */
  size?: number;
  error?: string;
}

export type Answer = 'yes' | 'no';

export interface ReportInput {
  platform: Platform;
  userAgent: string;
  appVersion: string;
  now: Date;
  /** The language of the sample case. */
  lang: 'en' | 'ar';
  rows: readonly CheckRow[];
  /** What the dentist said about each file ("Did the file arrive?"), by row id. */
  answers: Readonly<Partial<Record<CheckRow['id'], Answer>>>;
}

const yesNo = (v: boolean) => (v ? 'yes' : 'no');
const OS = { ios: 'iPhone / iPad', android: 'Android', desktop: 'Computer' } as const;
const BROWSER = { chromium: 'Chrome / Edge type', safari: 'Safari', firefox: 'Firefox', other: 'Other' } as const;

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
export const formatSeconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/**
 * A short plain-text report the owner can paste into a message. Always in English (it is read by people helping with the app, not by the
 * patient or the dentist's own clients), and it never contains patient data: the check uses a made-up case.
 */
export function buildReport(i: ReportInput): string {
  const p = i.platform;
  const sample = { mime: 'application/pdf', name: 'sample.pdf' };
  const pptx = { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', name: 'sample.pptx' };
  const main = resolveStrategy(p, sample);
  const lines: string[] = [
    'CaseCapture export check',
    `App version: ${i.appVersion}`,
    `Date: ${i.now.toISOString()}`,
    '',
    `Device: ${OS[p.os]}`,
    `Browser: ${BROWSER[p.browser]}`,
    `Installed app (standalone): ${yesNo(p.standalone)}`,
    `Browser inside another app: ${p.inApp ?? 'no'}`,
    `Can share a PDF: ${yesNo(p.canShareFile(sample.mime, sample.name))}`,
    `Can share a PowerPoint: ${yesNo(p.canShareFile(pptx.mime, pptx.name))}`,
    `Can show a "Save as" window: ${yesNo(p.canSavePicker)}`,
    `Main button on this device: ${main.primary} (${strategyKey(p)})`,
    `User agent: ${i.userAgent}`,
    '',
    `Sample language: ${i.lang === 'ar' ? 'Arabic' : 'English'}`,
    'Built on this device:',
  ];
  for (const r of i.rows) {
    if (r.status === 'pass') lines.push(`- ${r.label}: OK, ${formatSeconds(r.ms ?? 0)}, ${formatBytes(r.size ?? 0)}`);
    else if (r.status === 'fail') lines.push(`- ${r.label}: FAILED${r.ms !== undefined ? `, ${formatSeconds(r.ms)}` : ''}${r.error ? ` (${r.error})` : ''}`);
    else lines.push(`- ${r.label}: not run`);
  }
  lines.push('', 'Did the file arrive?');
  for (const r of i.rows) {
    if (r.status !== 'pass') continue;
    const a = i.answers[r.id];
    lines.push(`- ${r.label}: ${a === 'yes' ? 'yes' : a === 'no' ? 'NO' : 'not answered'}`);
  }
  return lines.join('\n');
}
