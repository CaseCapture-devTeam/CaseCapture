import { useAppConfig } from '@/features/appconfig/store';

/**
 * Light celebrations (confetti) for happy moments: credits arrived, a first export, 10 / 25 / 50 / 100 / 250 / 500 / 1000 exports, a new level.
 * The confetti library loads only when a celebration actually runs (its own chunk). Nothing runs when the owner switched
 * celebrations off, or when the device asks for reduced motion.
 */

export type CelebrationKind = 'credits' | 'firstExport' | 'milestone' | 'level';

export const EXPORT_MILESTONES = [10, 25, 50, 100, 250, 500, 1000] as const;

/** Is the owner's celebrations switch on? On until the app learns otherwise (offline first start). */
export function celebrationsEnabled(): boolean {
  return useAppConfig.getState().config?.engagement?.celebrations ?? true;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * What an export deserves: 'first' (the dentist's very first exported case), a milestone number (10 / 25 / 50 / 100 / 250 / 500 / 1000
 * exported cases), or null. Only a case exported for the first time counts (re-exporting an old case adds nothing).
 */
export function exportMoment(newlyExported: boolean, totalExported: number): 'first' | (typeof EXPORT_MILESTONES)[number] | null {
  if (!newlyExported) return null;
  if (totalExported === 1) return 'first';
  return (EXPORT_MILESTONES as readonly number[]).includes(totalExported) ? (totalExported as (typeof EXPORT_MILESTONES)[number]) : null;
}

/** Brand navy and cyan, with reward amber only for money moments (credits, a gift). */
const BRAND = ['#0b3c7d', '#0780a6', '#35c3ea', '#22d3ee'];
const REWARD = ['#f59e0b', '#fbbf24', '#f97316', '#35c3ea'];

export interface BurstPlan {
  particleCount: number;
  spread: number;
  startVelocity: number;
  colors: string[];
  origin: { x: number; y: number };
  ticks: number;
}

/** How big and which colours, per kind (pure, so it can be tested). */
export function burstPlan(kind: CelebrationKind): BurstPlan {
  switch (kind) {
    case 'credits':
      return { particleCount: 70, spread: 70, startVelocity: 38, colors: REWARD, origin: { x: 0.5, y: 0.75 }, ticks: 140 };
    case 'level':
      return { particleCount: 130, spread: 100, startVelocity: 45, colors: REWARD, origin: { x: 0.5, y: 0.65 }, ticks: 180 };
    case 'milestone':
      return { particleCount: 100, spread: 85, startVelocity: 42, colors: BRAND, origin: { x: 0.5, y: 0.7 }, ticks: 160 };
    default:
      return { particleCount: 60, spread: 65, startVelocity: 36, colors: BRAND, origin: { x: 0.5, y: 0.75 }, ticks: 130 };
  }
}

/** Fire the confetti for a happy moment. Never throws and never blocks the screen. Returns true when confetti was shown. */
export async function celebrate(kind: CelebrationKind): Promise<boolean> {
  if (!celebrationsEnabled() || prefersReducedMotion()) return false;
  try {
    const { default: confetti } = await import('canvas-confetti');
    const plan = burstPlan(kind);
    await confetti({ ...plan, disableForReducedMotion: true, zIndex: 1000, gravity: 1.1, scalar: 0.95 });
    return true;
  } catch {
    return false;
  }
}

/** Levels already celebrated in this session, so the charge answer and the notification never celebrate the same level twice. */
const celebratedLevels = new Set<string>();
export function markLevelCelebrated(id: string): boolean {
  if (celebratedLevels.has(id)) return false;
  celebratedLevels.add(id);
  return true;
}
