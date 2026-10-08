import { useMemo } from 'react';
import { batchesToAnswer } from '../charts/overlay';
import { CHART_LIMITS } from '../charts/types';
import { useTranslation } from 'react-i18next';
import { JourneyTimeline } from '@/features/cases/editor/JourneyTimeline';
import { Card } from '@/ui/primitives';
import type { SharedPhoto } from '../store';
import { ClinicalRead, PatientBlock } from '../view/clinical';
import type { ChartsCtx } from '../view/teamCharts';
import { PhotoTile, layoutPhotos } from '../view/photos';
import type { PageData } from './ctx';
import { StageList } from './StageCard';

/** Journey: the timeline of the whole case, then every stage as a card. The viewer's own stages are lit; the others say whose they are. */
export function JourneyPanel({ data }: { data: PageData }) {
  const { view, myStages } = data;
  const mineIds = useMemo(() => new Set(myStages.map((s) => s.id)), [myStages]);
  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4 sm:p-5">
        <JourneyTimeline stages={view.journey.stages} />
      </Card>
      <StageList data={data} stages={view.journey.stages} mineIds={mineIds} />
    </div>
  );
}

/** Records: the patient's details when the lead shares them, the plan, and the clinical records (the tooth charts as the editor's own top-view chart). */
export function RecordsPanel({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const { c, view } = data;
  const lang = data.lang;
  // A colleague the lead allowed edits the two tooth charts here (never on the sample case, and not while the lead has as many edits to answer as the case may hold).
  const team = useMemo<ChartsCtx>(
    () => ({
      view,
      viewerId: data.viewerId,
      body: c.body,
      lang,
      isLead: data.isLead,
      canEdit: view.canEditCharts && !c.sample && batchesToAnswer(view).length < CHART_LIMITS.waiting,
      myStages: data.myStages,
      specialty: c.specialty,
      writeChart: data.writeChart,
    }),
    [view, data.viewerId, c.body, c.sample, c.specialty, lang, data.isLead, data.myStages, data.writeChart],
  );
  const nothing = !team.canEdit && !c.showPatient && c.body.findings.every((f) => !f.text.trim()) && c.body.plan.every((r) => r.values.length === 0) && Object.keys(c.body.widgets ?? {}).length === 0 && Object.values(c.body.problem ?? {}).every((x) => !x?.length);
  return (
    <div className="flex flex-col gap-6" data-testid="records-panel">
      <PatientBlock body={c.body} show={c.showPatient} />
      <ClinicalRead body={c.body} sp={c.specialty} lang={lang} team={team} />
      {nothing && (
        <p className="px-1 text-[13.5px] text-ink-3" data-testid="records-empty">
          {t('team.page.records.empty')}
        </p>
      )}
    </div>
  );
}

/** Photos: the case's own pictures (before and after, then by category), and below them the pictures colleagues added to the stages, grouped by stage. */
export function PhotosPanel({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const { c, view, actions } = data;
  const layout = useMemo(() => layoutPhotos(c.photos, c.body, c.specialty), [c.photos, c.body, c.specialty]);
  const shown = useMemo(() => [...(layout.pair ? [layout.pair.before, layout.pair.after].filter((x): x is SharedPhoto => !!x) : []), ...layout.groups.flatMap((g) => g.items)], [layout]);
  const byStage = useMemo(
    () =>
      view.journey.stages
        .map((s) => ({ stage: s, photos: c.photos.filter((p) => p.stageId === s.id) }))
        .filter((x) => x.photos.length > 0),
    [view.journey.stages, c.photos],
  );
  const open = (p: SharedPhoto) => actions.openPhoto(shown, shown.indexOf(p));
  return (
    <div className="flex flex-col gap-6">
      <Card as="section" aria-labelledby="team-photos" className="flex flex-col gap-4 p-4 sm:p-5" data-testid="photos-section">
        <h2 id="team-photos" className="text-[15px] font-bold text-ink">
          {t('team.view.photosTitle')}
        </h2>
        {shown.length === 0 && <p className="text-[13.5px] text-ink-3">{t('team.view.photosNone')}</p>}
        {layout.pair && (
          <div>
            <h3 className="mb-1.5 text-[12.5px] font-semibold text-ink-3">{t('team.view.beforeAfter')}</h3>
            <ul className="grid grid-cols-2 gap-2 sm:max-w-md">
              {[layout.pair.before, layout.pair.after].map((p, k) =>
                p ? (
                  <PhotoTile
                    key={p.id}
                    photo={p}
                    label={t('team.view.photoLabel', { what: t(k === 0 ? 'team.view.before' : 'team.view.after'), n: shown.indexOf(p) + 1, total: shown.length })}
                    note={actions.waitingNote(p)}
                    onOpen={() => open(p)}
                  />
                ) : null,
              )}
            </ul>
          </div>
        )}
        {layout.groups.map((g) => (
          <div key={g.id} data-photo-group={g.id}>
            <h3 className="mb-1.5 text-[12.5px] font-semibold text-ink-3">{g.label || t('team.view.photosTitle')}</h3>
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
              {g.items.map((p) => (
                <PhotoTile
                  key={p.id}
                  photo={p}
                  label={t('team.view.photoLabel', { what: g.label || t('team.view.photosTitle'), n: shown.indexOf(p) + 1, total: shown.length })}
                  note={actions.waitingNote(p)}
                  onOpen={() => open(p)}
                />
              ))}
            </ul>
          </div>
        ))}
      </Card>

      {byStage.length > 0 && (
        <Card as="section" aria-labelledby="team-stage-photos" className="flex flex-col gap-4 p-4 sm:p-5" data-testid="stage-photos-section">
          <h2 id="team-stage-photos" className="text-[15px] font-bold text-ink">
            {t('team.page.photos.byStage')}
          </h2>
          {byStage.map(({ stage, photos }) => {
            const stepText = new Map(stage.steps.map((s) => [s.key, s.text]));
            const sorted = [...photos].sort((a, b) => ({ before: 0, during: 1, after: 2 })[a.role ?? 'during'] - { before: 0, during: 1, after: 2 }[b.role ?? 'during']);
            return (
              <div key={stage.id} data-photo-stage={stage.id}>
                <h3 className="mb-1.5 text-[12.5px] font-semibold text-ink-3">{stage.title}</h3>
                <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
                  {sorted.map((p, i) => (
                    <PhotoTile
                      key={p.id}
                      photo={p}
                      label={t('team.view.photoLabel', { what: [p.stepKey ? stepText.get(p.stepKey) : '', p.role ? t(`team.view.${p.role}`) : ''].filter(Boolean).join(', ') || stage.title, n: i + 1, total: sorted.length })}
                      note={actions.waitingNote(p)}
                      onOpen={() => actions.openPhoto(sorted, i)}
                    />
                  ))}
                </ul>
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}
