import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Circle, FlipHorizontal2, MousePointer2, MoveUpRight, Pencil, RotateCcw, RotateCw, Trash2, Type } from 'lucide-react';
import { ANNOTATION_COLORS, ANNOTATION_TEXT_SIZES, ANNOTATION_WIDTHS, STRAIGHTEN_MAX, type Annotation, type EditRecipe } from '@casecapture/shared';
import { Button, Segmented, cx } from '@/ui/primitives';
import type { Gestures, MarkTool } from './editorTypes';
import {
  ASPECT_PRESETS,
  aspectRatio,
  flipHorizontal,
  frameSize,
  reshapeCrop,
  rotateQuarter,
  setStraighten,
  withGeometry,
  type AspectPreset,
  type Size,
} from './recipe';

/** The tool panels beside (or under) the picture: Crop & rotate, Adjust, Annotate. */

interface SliderProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (n: number) => string;
  onChange: (n: number) => void;
  onStart?: () => void;
  onEnd: () => void;
  onReset: () => void;
  resetLabel: string;
  disabled?: boolean;
}

function SliderRow({ id, label, value, min, max, step, format, onChange, onStart, onEnd, onReset, resetLabel, disabled }: SliderProps) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[13px] font-semibold text-ink-2">
          {label}
        </label>
        <span className="flex items-center gap-1">
          <output htmlFor={id} className="tnum min-w-10 text-end text-[13px] font-semibold text-ink">
            {format(value)}
          </output>
          <button
            type="button"
            onClick={onReset}
            disabled={disabled || value === 0}
            aria-label={`${resetLabel}: ${label}`}
            title={resetLabel}
            className="grid size-8 place-items-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink disabled:opacity-35 pointer-coarse:size-11"
          >
            <RotateCcw className="size-3.5" aria-hidden />
          </button>
        </span>
      </div>
      <input
        id={id}
        type="range"
        // The slider always has its smaller values on the left (the same as the angle it turns the picture by), also in Arabic.
        dir="ltr"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onPointerDown={onStart}
        onKeyDown={onStart}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onEnd}
        onKeyUp={onEnd}
        onBlur={onEnd}
        className="h-11 w-full cursor-pointer accent-accent disabled:cursor-not-allowed"
      />
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-[12px] font-bold uppercase tracking-wide text-ink-3">{title}</h3>
      {children}
    </section>
  );
}

interface Common {
  recipe: EditRecipe;
  src: Size;
  g: Gestures;
  disabled: boolean;
}

/* ------------------------------ Crop & rotate ------------------------------ */

export function CropPanel({ recipe, src, g, disabled, aspect, setAspect, setShowGrid }: Common & { aspect: AspectPreset; setAspect: (a: AspectPreset) => void; setShowGrid: (on: boolean) => void }) {
  const { t } = useTranslation();
  const frame = frameSize(src, recipe.rotate90);
  const base = useRef<EditRecipe | null>(null);
  const portrait = recipe.crop.h * frame.h > recipe.crop.w * frame.w;
  const choose = (preset: AspectPreset) => {
    setAspect(preset);
    const ratio = aspectRatio(preset, frame, preset === aspect && preset !== '1:1' && preset !== 'original' ? !portrait : portrait);
    if (ratio === null) return;
    g.step(withGeometry(recipe, src, (r) => void (r.crop = reshapeCrop(recipe.crop, frame, recipe.straighten, ratio))));
  };
  const resetCrop = () => {
    setAspect('free');
    // The biggest crop that has no empty corner (the whole picture, unless it is straightened).
    g.step(withGeometry(recipe, src, (r) => void (r.crop = { x: 0, y: 0, w: 1, h: 1 })));
  };
  const turned = recipe.rotate90 !== 0 || recipe.flipH || recipe.straighten !== 0 || recipe.crop.w < 0.999 || recipe.crop.h < 0.999;
  const endSlide = () => {
    if (!base.current) return;
    base.current = null;
    setShowGrid(false);
    g.end();
  };
  return (
    <div className="flex flex-col gap-5">
      <Group title={t('photoEditor.crop.shape')}>
        <Segmented
          size="sm"
          value={aspect}
          onChange={choose}
          options={ASPECT_PRESETS.map((a) => ({ value: a, label: t(`photoEditor.crop.aspect.${a === '1:1' ? 'square' : a === '4:3' ? 'r43' : a === '3:2' ? 'r32' : a === '16:9' ? 'r169' : a}`) }))}
        />
        <p className="text-[12.5px] leading-snug text-ink-3">{t('photoEditor.crop.hint')}</p>
      </Group>
      <Group title={t('photoEditor.crop.rotate')}>
        <div className="flex flex-wrap gap-2">
          <Button size="md" icon={<RotateCcw className="size-4" aria-hidden />} disabled={disabled} onClick={() => g.step(rotateQuarter(recipe, src, -1))}>
            {t('photoEditor.crop.rotateLeft')}
          </Button>
          <Button size="md" icon={<RotateCw className="size-4" aria-hidden />} disabled={disabled} onClick={() => g.step(rotateQuarter(recipe, src, 1))}>
            {t('photoEditor.crop.rotateRight')}
          </Button>
          <Button size="md" icon={<FlipHorizontal2 className="size-4" aria-hidden />} aria-pressed={recipe.flipH} disabled={disabled} onClick={() => g.step(flipHorizontal(recipe, src))}>
            {t('photoEditor.crop.flip')}
          </Button>
        </div>
      </Group>
      <Group title={t('photoEditor.crop.straightenTitle')}>
        <SliderRow
          id="pe-straighten"
          label={t('photoEditor.crop.straighten')}
          value={recipe.straighten}
          min={-STRAIGHTEN_MAX}
          max={STRAIGHTEN_MAX}
          step={0.1}
          format={(n) => `${n > 0 ? '+' : ''}${n.toFixed(1)}°`}
          disabled={disabled}
          resetLabel={t('common.reset')}
          onStart={() => {
            base.current ??= recipe;
            setShowGrid(true);
          }}
          // Every move starts from where the slider was first touched, so going back brings the crop and the marks back too.
          onChange={(n) => {
            base.current ??= recipe;
            setShowGrid(true);
            g.live(setStraighten(base.current, src, n));
          }}
          onEnd={endSlide}
          onReset={() => g.step(setStraighten(recipe, src, 0))}
        />
      </Group>
      <Button variant="ghost" size="md" disabled={disabled || !turned} onClick={resetCrop} className="self-start">
        {t('photoEditor.crop.resetAll')}
      </Button>
    </div>
  );
}

/* ------------------------------ Adjust ------------------------------ */

export function AdjustPanel({ recipe, g, disabled }: Omit<Common, 'src'>) {
  const { t } = useTranslation();
  const set = (patch: Partial<EditRecipe>) => g.live({ ...recipe, ...patch });
  const none = recipe.brightness === 0 && recipe.contrast === 0;
  return (
    <div className="flex flex-col gap-4">
      <SliderRow
        id="pe-brightness"
        label={t('photoEditor.adjust.brightness')}
        value={recipe.brightness}
        min={-100}
        max={100}
        step={1}
        format={(n) => (n > 0 ? `+${n}` : String(n))}
        disabled={disabled}
        resetLabel={t('common.reset')}
        onChange={(n) => set({ brightness: n })}
        onEnd={g.end}
        onReset={() => g.step({ ...recipe, brightness: 0 })}
      />
      <SliderRow
        id="pe-contrast"
        label={t('photoEditor.adjust.contrast')}
        value={recipe.contrast}
        min={-100}
        max={100}
        step={1}
        format={(n) => (n > 0 ? `+${n}` : String(n))}
        disabled={disabled}
        resetLabel={t('common.reset')}
        onChange={(n) => set({ contrast: n })}
        onEnd={g.end}
        onReset={() => g.step({ ...recipe, contrast: 0 })}
      />
      <p className="text-[12.5px] leading-snug text-ink-3">{t('photoEditor.adjust.hint')}</p>
      <Button variant="ghost" size="md" disabled={disabled || none} onClick={() => g.step({ ...recipe, brightness: 0, contrast: 0 })} className="self-start">
        {t('photoEditor.adjust.resetAll')}
      </Button>
    </div>
  );
}

/* ------------------------------ Annotate ------------------------------ */

const TOOLS: { id: MarkTool; icon: ReactNode }[] = [
  { id: 'select', icon: <MousePointer2 className="size-[18px]" aria-hidden /> },
  { id: 'arrow', icon: <MoveUpRight className="size-[18px]" aria-hidden /> },
  { id: 'ellipse', icon: <Circle className="size-[18px]" aria-hidden /> },
  { id: 'pen', icon: <Pencil className="size-[18px]" aria-hidden /> },
  { id: 'text', icon: <Type className="size-[18px]" aria-hidden /> },
];

const COLOR_NAMES = ['red', 'yellow', 'green', 'blue', 'white', 'black'] as const;
const WIDTH_NAMES = ['thin', 'medium', 'thick'] as const;
const SIZE_NAMES = ['small', 'medium', 'large'] as const;

interface AnnotateProps extends Omit<Common, 'src'> {
  tool: MarkTool;
  setTool: (t: MarkTool) => void;
  color: string;
  setColor: (c: string) => void;
  width: number;
  setWidth: (i: number) => void;
  textSize: number;
  setTextSize: (i: number) => void;
  selected: Annotation | null;
  setSelectedId: (id: string | null) => void;
  onDelete: () => void;
}

function Choice({ checked, label, onClick, children, className }: { checked: boolean; label: string; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cx(
        'grid size-10 place-items-center rounded-xl border transition-[background-color,border-color,color] duration-150 pointer-coarse:size-11',
        checked ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-surface-2',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function AnnotatePanel({ recipe, g, disabled, tool, setTool, color, setColor, width, setWidth, textSize, setTextSize, selected, setSelectedId, onDelete }: AnnotateProps) {
  const { t } = useTranslation();
  /** The choice applies to the selected mark too (one undo step), and to the next marks. */
  const patchSelected = (patch: Partial<Annotation>) => {
    if (!selected) return;
    g.step({ ...recipe, annotations: recipe.annotations.map((a) => (a.id === selected.id ? ({ ...a, ...patch } as Annotation) : a)) });
  };
  // What the choices show: the selected mark's own colour and width, else what the next mark will get.
  const shownColor = selected?.color ?? color;
  const shownWidth = selected && 'width' in selected ? selected.width : width;
  const showSize = tool === 'text' || selected?.type === 'text';
  const showWidth = tool === 'arrow' || tool === 'ellipse' || tool === 'pen' || (!!selected && selected.type !== 'text');
  return (
    <div className="flex flex-col gap-5">
      <Group title={t('photoEditor.mark.tools')}>
        <div role="radiogroup" aria-label={t('photoEditor.mark.tools')} className="flex flex-wrap gap-2">
          {TOOLS.map((x) => (
            <Choice key={x.id} checked={tool === x.id} label={t(`photoEditor.mark.tool.${x.id}`)} onClick={() => setTool(x.id)}>
              {x.icon}
            </Choice>
          ))}
        </div>
        <p className="text-[12.5px] leading-snug text-ink-3">{t(`photoEditor.mark.hint.${tool}`)}</p>
      </Group>

      <Group title={t('photoEditor.mark.colour')}>
        <div role="radiogroup" aria-label={t('photoEditor.mark.colour')} className="flex flex-wrap gap-2">
          {ANNOTATION_COLORS.map((c, i) => (
            <Choice
              key={c}
              checked={shownColor.toLowerCase() === c.toLowerCase()}
              label={t(`photoEditor.mark.colourName.${COLOR_NAMES[i]}`)}
              onClick={() => {
                setColor(c);
                patchSelected({ color: c });
              }}
            >
              <span className="size-5 rounded-full border border-black/30 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.35)]" style={{ background: c }} />
            </Choice>
          ))}
        </div>
      </Group>

      {showWidth && (
        <Group title={t('photoEditor.mark.width')}>
          <div role="radiogroup" aria-label={t('photoEditor.mark.width')} className="flex gap-2">
            {ANNOTATION_WIDTHS.map((w, i) => (
              <Choice
                key={w}
                checked={Math.abs(shownWidth - w) < 1e-9}
                label={t(`photoEditor.mark.widthName.${WIDTH_NAMES[i]}`)}
                onClick={() => {
                  setWidth(w);
                  patchSelected({ width: w } as Partial<Annotation>);
                }}
              >
                <span className="w-5 rounded-full bg-current" style={{ height: 2 + i * 2.5 }} />
              </Choice>
            ))}
          </div>
        </Group>
      )}

      {showSize && (
        <Group title={t('photoEditor.mark.size')}>
          <div role="radiogroup" aria-label={t('photoEditor.mark.size')} className="flex gap-2">
            {ANNOTATION_TEXT_SIZES.map((s, i) => (
              <Choice
                key={s}
                checked={selected?.type === 'text' ? Math.abs(selected.size - s) < 1e-9 : textSize === i}
                label={t(`photoEditor.mark.sizeName.${SIZE_NAMES[i]}`)}
                onClick={() => {
                  setTextSize(i);
                  patchSelected({ size: s } as Partial<Annotation>);
                }}
              >
                <span className="font-bold leading-none" style={{ fontSize: 11 + i * 3 }}>
                  A
                </span>
              </Choice>
            ))}
          </div>
        </Group>
      )}

      <Group title={t('photoEditor.mark.list')}>
        {recipe.annotations.length === 0 ? (
          <p className="text-[13px] text-ink-3">{t('photoEditor.mark.none')}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {recipe.annotations.map((a, i) => (
              <li key={a.id}>
                <button
                  type="button"
                  aria-pressed={selected?.id === a.id}
                  onClick={() => {
                    setTool('select');
                    setSelectedId(a.id ?? null);
                  }}
                  className={cx(
                    'flex min-h-10 w-full items-center gap-2 rounded-lg border px-2.5 text-start text-[13px] pointer-coarse:min-h-11',
                    selected?.id === a.id ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:bg-surface-2',
                  )}
                >
                  <span className="size-3 shrink-0 rounded-full border border-black/30" style={{ background: a.color }} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{markName(t, a, i)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <Button variant="secondary" size="md" icon={<Trash2 className="size-4" aria-hidden />} disabled={disabled || !selected} onClick={onDelete} className="self-start">
          {t('photoEditor.mark.delete')}
        </Button>
        <Button variant="ghost" size="md" disabled={disabled || recipe.annotations.length === 0} onClick={() => g.step({ ...recipe, annotations: [] })} className="self-start">
          {t('photoEditor.mark.clearAll')}
        </Button>
      </Group>
    </div>
  );
}

function markName(t: (k: string, o?: Record<string, unknown>) => string, a: Annotation, index: number): string {
  if (a.type === 'text') return t('photoEditor.mark.name.text', { text: a.text.length > 24 ? `${a.text.slice(0, 24)}…` : a.text });
  return t(`photoEditor.mark.name.${a.type}`, { n: index + 1 });
}

