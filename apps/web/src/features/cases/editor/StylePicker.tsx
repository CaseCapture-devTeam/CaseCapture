import { useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Lock } from 'lucide-react';
import { useEditor } from '@/app/stores';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import type { Branding } from '@/features/export/context';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { useDesignAccess } from '@/features/content/access';
import { useInView } from '@/features/export/preview/hooks';
import { CUSTOM_STYLE, useStyleCovers, type StyleCover } from '@/features/export/preview/styleCovers';
import { SLIDE_H, SLIDE_W, SlideSvg, renderSlideSvg } from '@/features/export/preview/renderSvg';
import { getMeasure, useFontEpoch } from '@/features/export/preview/measure';
import { STORY_H_IN, STORY_W_IN } from '@/features/export/stories/storySlides';
import { STYLE_IDS, isStyleId, styleSwatch, type StyleId } from '@/features/export/looks/exportStyles';
import type { BrandPalette } from '@/features/export/looks/brandPalette';
import { Card, Field, SectionTitle, cx, inputCls } from '@/ui/primitives';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';

/** The portrait picture of a story cover, drawn like a slide but 9:16. */
function StoryThumb({ cover, label }: { cover: StyleCover; label: string }) {
  const epoch = useFontEpoch();
  const svg = useMemo(
    () => renderSlideSvg(cover.slide, { measure: getMeasure(), size: { w: STORY_W_IN, h: STORY_H_IN }, label }),
    // The font epoch makes the picture redraw when web fonts arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cover.slide.hash, label, epoch],
  );
  return <div className="mx-auto h-full aspect-[9/16]">{svg}</div>;
}

function Thumb({ cover, loading, swatch, label }: { cover?: StyleCover; loading: boolean; swatch: { bg: string; accent: string }; label: string }) {
  return (
    <div
      data-style-thumb=""
      className="relative overflow-hidden rounded-md border border-line bg-surface-2"
      style={{ aspectRatio: `${SLIDE_W} / ${SLIDE_H}` }}
    >
      {cover ? (
        cover.portrait ? (
          <StoryThumb cover={cover} label={label} />
        ) : (
          <SlideSvg slide={cover.slide} label={label} />
        )
      ) : (
        <div className={cx('flex size-full', loading && 'animate-pulse')} aria-hidden>
          <span className="w-2/3" style={{ background: `#${swatch.bg}` }} />
          <span className="w-1/3" style={{ background: `#${swatch.accent}` }} />
        </div>
      )}
    </div>
  );
}

/**
 * "Style": one tap sets the deck AND the web page together. Each card shows the dentist's own case drawn in that style (the real
 * deck builders, cover slide only). The theme, layout and web pickers live under "Fine-tune" and apply when no style is chosen.
 */
export function StylePicker({
  c,
  sp,
  photos,
  brand,
  hasLogo,
  paletteReady,
  palette,
  previewOverride,
  previewTop,
}: {
  /** PROTOTYPE: what sits right above the preview (the Slides | Web page tabs when both are ticked). */
  previewTop?: ReactNode;
  /** PROTOTYPE: what stands in the preview place instead of the slide picture (the web page, when only the web page is chosen). */
  previewOverride?: ReactNode;
  c: CaseRecord;
  sp: Specialty;
  photos: PhotoRecord[];
  brand: Partial<Branding> | undefined;
  hasLogo: boolean;
  paletteReady: boolean;
  palette: BrandPalette | null;
}) {
  const { t } = useTranslation();
  const access = useDesignAccess();
  const ref = useRef<HTMLDivElement>(null);
  const visible = useInView(ref, { rootMargin: '300px' });
  const current = isStyleId(c.output.style) ? c.output.style : CUSTOM_STYLE;
  // PROTOTYPE (simple screens): one drop-down list and ONE large preview of the chosen look, instead of a grid of nine cards
  const dropdown = !!readDiagnoseProto();
  const ids = useMemo(() => (dropdown ? [current] : [CUSTOM_STYLE, ...STYLE_IDS]), [dropdown, current]);
  const journey = useGlobalFeatures().journey;
  const { covers, loading } = useStyleCovers({ c, sp, photos, brand, ids, enabled: visible, journey });

  const choose = (id: string) =>
    useEditor.getState().update((d) => {
      if (id === CUSTOM_STYLE) delete d.output.style;
      else d.output.style = id;
    });

  const lockedLabel = t('exportPage.lockedDesign');
  const cards = [CUSTOM_STYLE, ...STYLE_IDS] as (typeof CUSTOM_STYLE | StyleId)[];

  const swatch = current === CUSTOM_STYLE ? { bg: 'E2E8F0', accent: '94A3B8' } : styleSwatch(current, palette);
  return (
    <Card className="p-4 sm:p-5" data-testid="style-picker">
      {dropdown ? (
        <>
          <Field label={t('exportStyle.title')} htmlFor="export-style-select" hint={current === CUSTOM_STYLE ? pt('The colours and layout you pick below.', 'الألوان والتنسيق الذي تختاره بالأسفل.') : t(`exportStyle.${current}Desc`)}>
            <div className="flex items-center gap-2">
              <span aria-hidden className="flex size-10 shrink-0 overflow-hidden rounded-lg border border-line">
                <span className="w-1/2" style={{ background: `#${swatch.bg}` }} />
                <span className="w-1/2" style={{ background: `#${swatch.accent}` }} />
              </span>
              <select id="export-style-select" value={current} onChange={(e) => choose(e.target.value)} className={cx(inputCls, 'h-11 min-w-0 flex-1')}>
                {cards.map((id) => {
                  const locked = id !== CUSTOM_STYLE && !access.allows('style', id);
                  return (
                    <option key={id} value={id} disabled={locked}>
                      {locked ? `${t(`exportStyle.${id}`)} — ${lockedLabel}` : t(`exportStyle.${id}`)}
                    </option>
                  );
                })}
              </select>
            </div>
          </Field>
          <div ref={ref} className="mt-3 max-w-[32rem]">
            {previewTop}
            {previewOverride ?? <Thumb cover={covers.get(current)} loading={loading} swatch={swatch} label={t('exportStyle.thumbAlt', { name: t(`exportStyle.${current}`) })} />}
          </div>
        </>
      ) : (
        <SectionTitle title={t('exportStyle.title')} subtitle={t('exportStyle.hint')} />
      )}
      <div ref={dropdown ? undefined : ref} className={dropdown ? 'hidden' : 'grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2.5'}>
        {cards.map((id) => {
          const locked = id !== CUSTOM_STYLE && !access.allows('style', id);
          const selected = current === id;
          const name = t(`exportStyle.${id}`);
          const label = locked ? `${name} — ${lockedLabel}` : name;
          return (
            <button
              key={id}
              type="button"
              data-style-id={id}
              aria-pressed={locked ? undefined : selected}
              aria-disabled={locked || undefined}
              aria-label={label}
              onClick={() => !locked && choose(id)}
              className={cx(
                'relative flex min-h-11 flex-col gap-2 rounded-xl border-2 p-2 text-start transition-colors duration-150',
                locked ? 'cursor-not-allowed border-dashed border-line' : selected ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong',
              )}
            >
              <span className={cx('block', locked && 'opacity-50')}>
                <Thumb
                  cover={covers.get(id)}
                  loading={loading}
                  swatch={id === CUSTOM_STYLE ? { bg: 'E2E8F0', accent: '94A3B8' } : styleSwatch(id, palette)}
                  label={t('exportStyle.thumbAlt', { name })}
                />
              </span>
              <span className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
                {name}
                {locked && <Lock className="size-3.5 shrink-0 text-ink-3" aria-hidden />}
                {selected && !locked && <Check className="ms-auto size-4 shrink-0 text-accent-text" aria-hidden />}
              </span>
              <span className="line-clamp-3 text-[12px] leading-snug text-ink-3">{t(`exportStyle.${id}Desc`)}</span>
            </button>
          );
        })}
      </div>

      {current === 'brand' && (
        <p className="mt-3 flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] leading-snug text-ink-2" data-testid="brand-note">
          {!hasLogo || (paletteReady && !palette) ? (
            t('exportStyle.noLogo')
          ) : !paletteReady ? (
            t('exportStyle.readingLogo')
          ) : (
            <>
              <span className="flex shrink-0 overflow-hidden rounded border border-line" aria-hidden>
                <span className="size-5" style={{ background: `#${palette!.primary}` }} />
                <span className="size-5" style={{ background: `#${palette!.accent}` }} />
              </span>
              {t('exportStyle.logoColours')}
            </>
          )}
        </p>
      )}

      {current === 'journal' && (
        <div className="mt-4">
          <Field label={t('exportStyle.referencesLabel')} htmlFor="export-references" hint={t('exportStyle.referencesHint')}>
            <textarea
              id="export-references"
              rows={5}
              value={(c.references ?? []).join('\n')}
              placeholder={t('exportStyle.referencesPh')}
              onChange={(e) =>
                useEditor.getState().update((d) => {
                  d.references = e.target.value.split('\n');
                })
              }
              className={cx(inputCls, 'min-h-28 py-2.5 leading-relaxed')}
            />
          </Field>
        </div>
      )}

      {current === 'social' && <p className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] leading-snug text-ink-2">{t('exportStyle.storiesNote')}</p>}
    </Card>
  );
}
