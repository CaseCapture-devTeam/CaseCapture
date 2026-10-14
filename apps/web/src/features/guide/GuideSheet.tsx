import { lazy, Suspense, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { Dialog } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import { useMotionMode } from '@/features/motion/motion';
import { useEditor } from '@/app/stores';
import { Quiet } from '@/features/howItWorks/LazyStory';
import { GUIDES, moreAddress, type GuideDef, type GuideId } from './guides';


/**
 * The moving tutorial is a scene of the "How it works" story, fetched only when a sheet opens (the story's drawings are big and the editor must not carry
 * them). A failed fetch is forgotten, so opening the sheet again tries again.
 */
let sceneChunk: Promise<typeof import('./GuideScene')> | null = null;
const loadScene = () =>
  (sceneChunk ??= import('./GuideScene').catch((e: unknown) => {
    sceneChunk = null;
    throw e;
  }));

/** The picture's box: one fixed shape for the skeleton, the scene and the still, so nothing jumps when the drawing arrives. */
const BOX = 'relative aspect-[16/11] w-full';

function SceneSkeleton() {
  const { t } = useTranslation();
  return <div role="status" aria-label={t('common.loading')} data-guide-skeleton className={cx(BOX, 'rounded-2xl bg-surface-2 motion-safe:animate-pulse')} />;
}

function Scene({ def, name }: { def: GuideDef; name: string }) {
  const { t } = useTranslation();
  // The drawn scene fades its pieces in (no travelling) in gentle motion and in Off (where nothing animates at all).
  const calm = !useMotionMode().full;
  // A new lazy component per opening, so a failed load can be tried again.
  const Loaded = useMemo(() => lazy(loadScene), []);
  if (!def.scene?.scene) return null;
  return (
    <div role="group" aria-label={t('guide.sceneLabel', { name })} className={BOX} data-guide-scene-box>
      <Quiet fallback={<p data-guide-scene-failed className="rounded-xl bg-surface-2 px-3 py-2.5 text-[13.5px] text-ink-2">{t('guide.sceneFailed')}</p>}>
        <Suspense fallback={<SceneSkeleton />}>
          <Loaded sceneNo={def.scene.scene} calm={calm} />
        </Suspense>
      </Quiet>
    </div>
  );
}

/**
 * The pop-up of a screen guide: a bottom sheet on a phone, a compact dialog on a computer. Top to bottom: the screen's name, the moving tutorial (the story's own scene,
 * loaded on demand), the points (short instructions, numbered when the order matters) and, pinned at the bottom where the thumb is, the link to the full story.
 * Everything comes from the registry (`guides.ts`); the sheet itself knows no screen.
 */
export function GuideSheet({ id, open, onOpenChange }: { id: GuideId; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const def: GuideDef = GUIDES[id];
  const name = t(def.titleKey);
  const more = moreAddress(def);
  const Mark = def.ordered ? 'ol' : 'ul';
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={name}
      size="sm"
      footer={
        more ? (
          <Link
            to={more}
            // The case is saved as the dentist types, but make sure the very latest change is written before the page is left.
            onClick={() => {
              void useEditor.getState().flush();
              onOpenChange(false);
            }}
            data-guide-more
            className="inline-flex h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-5 text-[15px] font-semibold text-on-accent shadow-sm transition-colors duration-150 hover:bg-accent-hover sm:w-auto"
          >
            {t('guide.watchFull')}
            <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
          </Link>
        ) : undefined
      }
    >
      <div data-guide-sheet={id} className="flex flex-col gap-4 pb-1">
        {open && def.scene?.scene ? <Scene def={def} name={name} /> : null}
        <Mark data-guide-points className="flex flex-col gap-2.5 text-[15px] leading-snug text-ink">
          {def.points.map((key, i) => (
            <li key={key} className="flex min-h-6 items-start gap-3">
              {def.ordered ? (
                <span aria-hidden className="mt-px grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[12.5px] font-bold text-accent-text tnum">
                  {i + 1}
                </span>
              ) : (
                <span aria-hidden className="mt-[0.6em] size-1.5 shrink-0 rounded-full bg-accent" />
              )}
              <span className="min-w-0 break-words">{t(key)}</span>
            </li>
          ))}
        </Mark>
      </div>
    </Dialog>
  );
}
