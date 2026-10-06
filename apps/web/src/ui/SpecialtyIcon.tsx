import { Activity, Anchor, Baby, Bone, Brush, Crown, Layers, Microscope, Moon, Scissors, ShieldCheck, Smile, Sparkles, Sprout, Stethoscope, type LucideIcon } from 'lucide-react';
import type { CSSProperties } from 'react';
import { cx } from './primitives';
import { getSpecialty } from '@/app/stores';
import { CONTENT_ICON_COMPONENTS } from '@/features/content/icons';

const MAP: Record<string, [LucideIcon, number]> = {
  ortho: [Smile, 174],
  aligner: [Layers, 196],
  endo: [Activity, 352],
  perio: [Sprout, 140],
  prostho: [Crown, 40],
  fullrehab: [ShieldCheck, 12],
  implant: [Anchor, 222],
  surgery: [Scissors, 8],
  pedo: [Baby, 28],
  cosmetic: [Sparkles, 318],
  resto: [Brush, 262],
  oralmed: [Microscope, 280],
  tmd: [Bone, 32],
  sleep: [Moon, 238],
  general: [Stethoscope, 200],
};

/** A steady colour for a specialty that has no fixed one (a specialty the owner added). */
function hashHue(id: string): number {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

export function specialtyHue(id: string) {
  return (MAP[id] ?? [null, hashHue(id)])[1] as number;
}

export function SpecialtyIcon({ id, size = 'md', className }: { id: string; emoji?: string; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const base = id.includes('~') ? id.split('~')[0] : id;
  // The owner may change a specialty's icon; a specialty added by the owner has no fixed icon of its own.
  const chosen = (CONTENT_ICON_COMPONENTS as Record<string, LucideIcon | undefined>)[getSpecialty(base).icon];
  const Icon = chosen ?? MAP[base]?.[0] ?? MAP.general[0];
  const hue = specialtyHue(base);
  const dim = size === 'sm' ? 'size-7 rounded-lg [&>svg]:size-4' : size === 'lg' ? 'size-12 rounded-2xl [&>svg]:size-6' : 'size-10 rounded-xl [&>svg]:size-5';
  return (
    <span
      style={{ '--h': hue } as CSSProperties}
      className={cx(
        'grid shrink-0 place-items-center',
        'bg-[hsl(var(--h)_75%_94%)] text-[hsl(var(--h)_62%_30%)]',
        'dark:bg-[hsl(var(--h)_35%_17%)] dark:text-[hsl(var(--h)_70%_72%)]',
        dim,
        className,
      )}
    >
      <Icon strokeWidth={2} />
    </span>
  );
}
