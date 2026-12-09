import type { TFunction } from 'i18next';
import { db } from '@/storage/db';
import { toast } from '@/ui/overlays';
import { celebrate, celebrationsEnabled, exportMoment } from './celebrate';
import { haptic } from './haptics';
import { recordExportWeek } from './weekStreak';

/**
 * Called after a successful export. Every export (new or a re-export) marks this week for the weekly streak. When this was the
 * dentist's first exported case, or the 10th / 25th / 50th / 100th / 250th / 500th / 1000th, show the confetti and a friendly toast. Never throws; the
 * celebration does nothing when the owner switched celebrations off.
 */
export async function celebrateExport(newlyExported: boolean, t: TFunction): Promise<void> {
  // The streak counts every successful export, whether or not celebrations are on.
  await recordExportWeek();
  try {
    if (!newlyExported || !celebrationsEnabled()) return;
    const total = await db.cases.filter((c) => !!c.exportedAt && !c.deletedAt).count();
    const moment = exportMoment(true, total);
    if (!moment) return;
    toast(moment === 'first' ? t('engage.firstExport') : t('engage.milestone', { count: moment }), { tone: 'ok' });
    void celebrate(moment === 'first' ? 'firstExport' : 'milestone');
    haptic('tick');
  } catch {
    /* a celebration must never get in the way of an export */
  }
}
