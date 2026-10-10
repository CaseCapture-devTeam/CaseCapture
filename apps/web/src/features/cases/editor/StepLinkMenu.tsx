import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { getSpecialty, useEditor } from '@/app/stores';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { Segmented, cx, inputCls } from '@/ui/primitives';
import { deriveJourney, stepOfPhoto, type StepPhotoRole } from '../journey';
import { changeStepPhotoRole, moveStepPhoto } from './journeyActions';
import { useEditorWords } from './useEditorWords';

const ROLES: StepPhotoRole[] = ['before', 'during', 'after'];

/**
 * "Which step?" for a photo of the Treatment-step photos category: a list of the journey's steps (grouped by stage) and, once a step is
 * chosen, what the photo shows there (before, during or after). It writes the very same link the Journey step does. Nothing is shown when the
 * journey is switched off or has no steps yet.
 */
export function StepLinkMenu({ photoId, className }: { photoId: string; className?: string }) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  const on = useGlobalFeatures().journey;
  const c = useEditor((s) => s.c);
  const id = useId();
  if (!on || !c) return null;
  const view = deriveJourney(c, getSpecialty(c.specialty), { untitled: (n) => t('journey.untitled', { n }) });
  const stages = view.stages.filter((s) => s.steps.length > 0);
  if (!stages.length) return null;
  const at = stepOfPhoto(c.journey, photoId);
  const found = at ? stages.flatMap((s) => s.steps.map((st) => ({ stage: s, step: st }))).find((x) => `${x.stage.id}|${x.step.key}` === at.key) : undefined;

  return (
    <div data-step-link className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-[12.5px] font-semibold text-ink-2">
        {t('journey.photos.whichStep')}
      </label>
      <select
        id={id}
        value={found ? at!.key : ''}
        onChange={(e) => {
          const [stageId, key] = [e.target.value.slice(0, e.target.value.indexOf('|')), e.target.value.slice(e.target.value.indexOf('|') + 1)];
          const hit = stages.find((s) => s.id === stageId)?.steps.find((st) => st.key === key);
          moveStepPhoto(photoId, hit ? { stageId, text: hit.text } : null);
        }}
        className={cx(inputCls, 'h-9 px-2 pe-6 text-[12.5px] pointer-coarse:h-11')}
      >
        <option value="">{t('journey.photos.noStep')}</option>
        {stages.map((s) => (
          <optgroup key={s.id} label={s.title}>
            {s.steps.map((st) => (
              <option key={st.key} value={`${s.id}|${st.key}`}>
                {say(st.text)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {found && (
        <Segmented
          size="sm"
          value={at!.role}
          onChange={(r) => changeStepPhotoRole(found.stage.id, found.step.text, photoId, r)}
          options={ROLES.map((r) => ({ value: r, label: t(`journey.photos.roles.${r}`), ariaLabel: `${t('journey.photos.whichRole')}: ${t(`journey.photos.roles.${r}`)}` }))}
          className="w-full [&>button]:flex-1"
        />
      )}
    </div>
  );
}
