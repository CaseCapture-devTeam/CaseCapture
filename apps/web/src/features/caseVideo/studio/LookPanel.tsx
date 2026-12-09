import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, CircleCheck, Eraser, Play, Square, Volume2, VolumeX } from 'lucide-react';
import type { VideoHelloRow } from '@/storage/db';
import { VIDEO_STYLES, VIDEO_STYLE_IDS } from '@/features/export/video/style';
import { Segmented, Switch, cx } from '@/ui/primitives';
import { cleanBadge } from '../VideoCostLine';
import { STUDIO_MOODS } from '../model';
import type { CleanCostPlan } from '../cost';
import type { StudioChoices } from './choices';
import { HelloPanel } from './HelloPanel';
import { StyleThumb } from './StyleThumb';
import { useMoodSample } from './listen';
import type { FilmView } from './useVideoStudio';

/**
 * The "Look" tab of the studio: the shape of the video, its style (four cards, each with a small live picture of how that look moves), its music (five moods, each with
 * a five-second taste), its length, and the "Made with CaseCapture" switch. Every control is 44 px or taller and works by tap, keyboard and screen reader.
 */

const SHAPES = [
  { id: 'story', label: 'shapeStory', hint: 'shapeStoryHint', box: 'h-9 w-5' },
  { id: 'square', label: 'shapeSquare', hint: 'shapeSquareHint', box: 'h-7 w-7' },
  { id: 'wide', label: 'shapeWide', hint: 'shapeWideHint', box: 'h-5 w-9' },
] as const;

const MOOD_KEY: Record<(typeof STUDIO_MOODS)[number], string> = { calm: 'Calm', uplifting: 'Uplifting', cinematic: 'Cinematic', energetic: 'Energetic', none: 'None' };

function Group({ title, hint, children, id }: { title: string; hint?: string; children: ReactNode; id: string }) {
  return (
    <section className="flex flex-col gap-2" aria-labelledby={id}>
      <div>
        <h3 id={id} className="text-[14px] font-bold text-ink">
          {title}
        </h3>
        {hint && <p className="mt-0.5 text-[12.5px] leading-snug text-ink-3">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

export function LookPanel({
  choices,
  update,
  film,
  suggested = false,
  clean,
  sample,
  online,
  caseId,
  hello,
  onKeepHello,
  onRemoveHello,
}: {
  choices: StudioChoices;
  update: (fn: (prev: StudioChoices) => StudioChoices) => void;
  film: FilmView | null;
  /** The tooth by tooth length was chosen for the dentist. */
  suggested?: boolean;
  clean: CleanCostPlan | null;
  sample: boolean;
  online: boolean;
  caseId: string;
  hello: VideoHelloRow | null;
  onKeepHello: (row: VideoHelloRow) => Promise<boolean>;
  onRemoveHello: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const listen = useMoodSample();
  const badge = cleanBadge(clean);
  const short = film?.seconds.short ?? 0;
  const full = film?.seconds.full ?? 0;
  const seconds = film?.seconds[choices.length] ?? 0;
  const teethCount = film?.teeth ?? 0;

  return (
    <div className="flex flex-col gap-6" data-testid="studio-look">
      <Group id="vs-shape" title={t('caseVideo.studio.shape')}>
        <div role="radiogroup" aria-labelledby="vs-shape" className="grid grid-cols-3 gap-2">
          {SHAPES.map((s) => {
            const on = choices.format === s.id;
            return (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={on}
                data-testid={`shape-${s.id}`}
                onClick={() => update((p) => ({ ...p, format: s.id }))}
                className={cx(
                  'flex min-h-[88px] flex-col items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-2.5 text-center transition-[border-color,background-color] duration-150 focus-visible:ring-[3px] focus-visible:ring-accent/30',
                  on ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong',
                )}
              >
                <span aria-hidden className={cx('block rounded-[4px] border-2', s.box, on ? 'border-accent bg-accent/25' : 'border-ink-3 bg-surface-2')} />
                <span className="text-[13.5px] font-semibold text-ink">{t(`caseVideo.studio.${s.label}`)}</span>
                <span className="line-clamp-2 text-[11.5px] leading-snug text-ink-3">{t(`caseVideo.studio.${s.hint}`)}</span>
              </button>
            );
          })}
        </div>
      </Group>

      <Group id="vs-style" title={t('caseVideo.studio.style')}>
        <div role="radiogroup" aria-labelledby="vs-style" className="grid grid-cols-2 gap-2.5">
          {VIDEO_STYLE_IDS.map((id) => {
            const s = VIDEO_STYLES[id];
            const on = choices.style === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                data-testid={`style-${id}`}
                onClick={() => update((p) => ({ ...p, style: id }))}
                className={cx(
                  'flex min-h-11 flex-col gap-2 rounded-xl border-2 p-2 text-start transition-[border-color,background-color] duration-150 focus-visible:ring-[3px] focus-visible:ring-accent/30',
                  on ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong',
                )}
              >
                <StyleThumb id={id} />
                <span className="flex items-center justify-between gap-1 px-0.5">
                  <span className="text-[13.5px] font-bold leading-tight text-ink">{s.name[lang]}</span>
                  {on && (
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-accent text-on-accent" title={t('caseVideo.studio.styleChosen')}>
                      <Check className="size-3.5" aria-hidden />
                    </span>
                  )}
                </span>
                <span className="px-0.5 text-[12px] leading-snug text-ink-3">{s.blurb[lang]}</span>
              </button>
            );
          })}
        </div>
      </Group>

      <Group id="vs-music" title={t('caseVideo.studio.music')} hint={t('caseVideo.studio.musicNote')}>
        <div role="radiogroup" aria-labelledby="vs-music" className="flex flex-col gap-1.5">
          {STUDIO_MOODS.map((m) => {
            const on = choices.mood === m;
            const key = MOOD_KEY[m];
            const playing = listen.mood === m;
            return (
              <div key={m} className={cx('flex items-stretch overflow-hidden rounded-xl border-2 transition-[border-color,background-color] duration-150', on ? 'border-accent bg-accent-soft' : 'border-line bg-surface')}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-testid={`mood-${m}`}
                  onClick={() => update((p) => ({ ...p, mood: m }))}
                  className="flex min-h-12 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-start focus-visible:ring-[3px] focus-visible:ring-accent/30"
                >
                  <span className={cx('grid size-5 shrink-0 place-items-center rounded-full border-2', on ? 'border-accent bg-accent text-on-accent' : 'border-ink-3')}>{on && <Check className="size-3" aria-hidden />}</span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-semibold text-ink">{t(`caseVideo.studio.mood${key}`)}</span>
                    <span className="block text-[12px] leading-snug text-ink-3">{t(`caseVideo.studio.mood${key}Hint`)}</span>
                  </span>
                </button>
                {m !== 'none' ? (
                  <button
                    type="button"
                    data-testid={`listen-${m}`}
                    aria-pressed={playing}
                    aria-label={`${t(playing ? 'caseVideo.studio.listening' : 'caseVideo.studio.listen')}: ${t(`caseVideo.studio.mood${key}`)}`}
                    onClick={() => void listen.toggle(m)}
                    className="flex min-h-12 min-w-14 shrink-0 items-center justify-center gap-1.5 border-s border-line px-3 text-[12.5px] font-semibold text-accent-text hover:bg-accent-soft focus-visible:ring-[3px] focus-visible:ring-accent/30"
                  >
                    {playing ? <Square className="size-4 fill-current" aria-hidden /> : listen.preparing && listen.mood === m ? <Volume2 className="size-4" aria-hidden /> : <Play className="size-4 fill-current" aria-hidden />}
                    <span className="text-[12px] tnum">{t('caseVideo.studio.listenShort')}</span>
                  </button>
                ) : (
                  <span aria-hidden className="grid min-w-12 shrink-0 place-items-center border-s border-line text-ink-3">
                    <VolumeX className="size-4" />
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {listen.failed && (
          <p className="text-[12.5px] text-warn" role="status" data-testid="listen-failed">
            {t('caseVideo.studio.listenFailed')}
          </p>
        )}
      </Group>

      <Group id="vs-hello" title={t('caseVideo.studio.helloTitle')} hint={t('caseVideo.studio.helloHint')}>
        <HelloPanel caseId={caseId} hello={hello} onKeep={onKeepHello} onRemove={onRemoveHello} />
      </Group>

      <Group id="vs-characters" title={t('caseVideo.studio.charactersTitle')}>
        <div className={cx('flex flex-col gap-2 rounded-xl border-2 p-3 transition-[border-color,background-color] duration-150', choices.characters ? 'border-accent/50 bg-accent-soft' : 'border-line bg-surface')}>
          <Switch id="vs-characters-switch" checked={choices.characters} onChange={(v) => update((p) => ({ ...p, characters: v }))} label={t('caseVideo.studio.charactersSwitch')} />
          <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('caseVideo.studio.charactersHint')}</p>
        </div>
      </Group>

      <Group id="vs-length" title={t('caseVideo.studio.length')}>
        <Segmented
          size="lg"
          className="w-full [&>button]:flex-1"
          value={choices.length}
          onChange={(v) => update((p) => ({ ...p, length: v }))}
          options={[
            { value: 'short', label: t('caseVideo.studio.lengthShort') },
            { value: 'full', label: t('caseVideo.studio.lengthFull') },
            { value: 'story', label: t('caseVideo.studio.lengthStory') },
          ]}
        />
        <p className="text-[12.5px] leading-snug text-ink-3">{t(choices.length === 'short' ? 'caseVideo.studio.lengthShortHint' : choices.length === 'full' ? 'caseVideo.studio.lengthFullHint' : 'caseVideo.studio.lengthStoryHint')}</p>
        {choices.length === 'story' && film && (
          <p className="text-[12.5px] leading-snug text-ink-3" data-testid="length-story-note">
            {teethCount > 0 ? t('caseVideo.studio.lengthStoryTeeth', { count: teethCount }) : t('caseVideo.studio.lengthStoryNone')}
            {suggested && teethCount > 0 ? ` ${t('caseVideo.studio.lengthStoryDefault')}` : ''}
          </p>
        )}
        {film && (
          <p className="text-[13.5px] font-semibold text-ink tnum" data-testid="length-result" data-seconds={Math.round(seconds)}>
            {choices.length !== 'story' && Math.abs(short - full) < 1 ? t('caseVideo.studio.lengthSame', { seconds: Math.round(seconds) }) : t('caseVideo.studio.lengthResult', { seconds: Math.round(seconds) })}
          </p>
        )}
      </Group>

      <Group id="vs-brand" title={t('caseVideo.studio.chapterClose')}>
        <div className={cx('flex flex-col gap-2 rounded-xl border-2 p-3 transition-[border-color,background-color] duration-150', choices.brandLine ? 'border-line bg-surface' : 'border-accent/50 bg-accent-soft')}>
          <Switch id="vs-brand-switch" checked={choices.brandLine} onChange={(v) => update((p) => ({ ...p, brandLine: v }))} label={t('caseVideo.studio.brand')} />
          <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t(choices.brandLine ? 'caseVideo.studio.brandOnHint' : 'caseVideo.studio.brandOffHint')}</p>
          {badge === 'price' && (
            <div className="ms-[52px] flex flex-col gap-0.5" data-testid="brand-price">
              <p className="flex items-center gap-1.5 text-[13.5px] font-bold text-accent-text">
                <Eraser className="size-4 shrink-0" aria-hidden />
                {t('caseVideo.studio.brandPrice')}
              </p>
              <p className="text-[12.5px] leading-snug text-ink-2">{t('caseVideo.studio.brandPriceOnce')}</p>
              {!online && <p className="text-[12.5px] leading-snug text-warn">{t('caseVideo.studio.brandOffline')}</p>}
            </div>
          )}
          {badge === 'paid' && (
            <p className="ms-[52px] flex items-center gap-1.5 text-[13px] text-ink-2" data-testid="brand-paid">
              <CircleCheck className="size-4 shrink-0 text-ok" aria-hidden />
              {t('caseVideo.studio.brandPaid')}
            </p>
          )}
          {badge === 'sample' && sample && (
            <p className="ms-[52px] flex items-center gap-1.5 text-[13px] text-ink-2" data-testid="brand-sample">
              <CircleCheck className="size-4 shrink-0 text-ok" aria-hidden />
              {t('caseVideo.studio.brandSample')}
            </p>
          )}
          {badge === 'blocked' && (
            <p className="ms-[52px] text-[12.5px] font-semibold leading-snug text-warn" role="status" data-testid="brand-blocked">
              {t('caseVideo.studio.brandBlocked')}
            </p>
          )}
        </div>
      </Group>
    </div>
  );
}
