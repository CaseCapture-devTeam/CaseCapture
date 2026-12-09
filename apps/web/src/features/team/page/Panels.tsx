import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useLightbox } from '@/ui/Lightbox';
import { Dialog } from '@/ui/overlays';
import { Card } from '@/ui/primitives';
import type { SharedPhoto } from '../store';
import { PhotoTile, layoutPhotos } from '../view/photos';
import type { PageData } from './ctx';
import { findingGroups, findingPhotoLookup } from './findingLookup';

/** All the pictures of the case in one grid (what the photo bar's "All" opens): a bottom sheet on a phone, a dialog on a bigger screen. The lightbox opens on top of it. */
export function PhotosDialog({ data, open, onOpenChange }: { data: PageData; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('team.view.photosTitle')} size="xl" onEscapeKeyDown={(e) => useLightbox.getState().index >= 0 && e.preventDefault()}>
      {open && <PhotosPanel data={data} />}
    </Dialog>
  );
}

/**
 * The case's own pictures (before and after, then by category), then the pictures linked to a finding (grouped by finding), and the pictures colleagues added to the stages
 * (grouped by stage). A picture linked to a finding leaves its category group and sits under that finding (under each finding it is linked to), the way a picture on a stage
 * sits under its stage; the before / after pair always stays in the pair. A diagnosis picture with no link stays in "Diagnosis photos".
 */
export function PhotosPanel({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const { c, view, actions, say } = data;
  const byFinding = useMemo(() => findingGroups(c.body, c.specialty, findingPhotoLookup(c.pointPhotos, c.photos)), [c.body, c.specialty, c.pointPhotos, c.photos]);
  const layout = useMemo(() => {
    const base = layoutPhotos(c.photos, c.body, c.specialty);
    const linked = new Set(byFinding.flatMap((g) => g.photos.map((p) => p.id)));
    if (linked.size === 0) return base;
    return { ...base, groups: base.groups.map((g) => ({ ...g, items: g.items.filter((p) => !linked.has(p.id)) })).filter((g) => g.items.length > 0) };
  }, [c.photos, c.body, c.specialty, byFinding]);
  /** The built-in "Diagnosis photos" bucket is named in the viewer's language (the lead's own categories carry his words). */
  const nameOf = (g: { id: string; label: string }) => (g.id === 'diagnosis' ? t('team.page.photos.diagnosis') : g.label);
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
        {/* the dialog's own title already says "Photos": the section keeps its name for a screen reader only */}
        <h2 id="team-photos" className="sr-only">
          {t('team.view.photosTitle')}
        </h2>
        {shown.length === 0 && byFinding.length === 0 && <p className="text-[13.5px] text-ink-3">{t('team.view.photosNone')}</p>}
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
            <h3 className="mb-1.5 text-[12.5px] font-semibold text-ink-3">{nameOf(g) || t('team.view.photosTitle')}</h3>
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
              {g.items.map((p) => (
                <PhotoTile
                  key={p.id}
                  photo={p}
                  label={t('team.view.photoLabel', { what: nameOf(g) || t('team.view.photosTitle'), n: shown.indexOf(p) + 1, total: shown.length })}
                  note={actions.waitingNote(p)}
                  onOpen={() => open(p)}
                />
              ))}
            </ul>
          </div>
        ))}
      </Card>

      {byFinding.length > 0 && (
        <Card as="section" aria-labelledby="team-finding-photos" className="flex flex-col gap-4 p-4 sm:p-5" data-testid="finding-photos-section">
          <h2 id="team-finding-photos" className="text-[15px] font-bold text-ink">
            {t('team.page.photos.byFinding')}
          </h2>
          {byFinding.map((g) => (
            <div key={g.text} data-photo-finding>
              <h3 className="mb-1.5 break-words text-[12.5px] font-semibold text-ink-3">{say(g.text)}</h3>
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
                {g.photos.map((p, i) => (
                  <PhotoTile
                    key={p.id}
                    photo={p}
                    label={t('team.view.photoLabel', { what: say(g.text), n: i + 1, total: g.photos.length })}
                    note={actions.waitingNote(p)}
                    onOpen={() => actions.openPhoto(g.photos, i, say(g.text))}
                  />
                ))}
              </ul>
            </div>
          ))}
        </Card>
      )}

      {byStage.length > 0 && (
        <Card as="section" aria-labelledby="team-stage-photos" className="flex flex-col gap-4 p-4 sm:p-5" data-testid="stage-photos-section">
          <h2 id="team-stage-photos" className="text-[15px] font-bold text-ink">
            {t('team.page.photos.byStage')}
          </h2>
          {byStage.map(({ stage, photos }) => {
            const stepText = new Map(stage.steps.map((s) => [s.key, say(s.text)]));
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
