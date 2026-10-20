import { Suspense, lazy, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Clapperboard, Copy, Files, FileStack, FolderOpen, History as HistoryIcon, Link2, MoreHorizontal, Repeat, RotateCcw, Send, Settings2, SlidersHorizontal, Trash2, UserPlus, Users, X } from 'lucide-react';
import { useEditor, allSpecialties, getSpecialty } from '@/app/stores';
import { setPhotoCategory } from '@/features/photos/service';
import type { CaseStatus, Snapshot } from '@/domain/types';
import { photoCategoriesFor, resolveKind } from '@/features/specialties/catalog';
import { uid } from '@/lib/text';
import { useRelativeTime } from '@/lib/hooks';
import { duplicateGated } from '@/features/sync/gate';
import { setCaseStatus } from '../status';
import { journeyForNewSpecialty, writeJourney } from '../journey';
import { pointKindsForNewSpecialty, writePointKinds } from '../pointKinds';
import { pointPhotosForNewSpecialty, writePointPhotos } from '../pointPhotos';
import { listSnapshots, restoreCase, trashCase } from '../repo';
import { Button, IconButton, Input, Segmented, cx } from '@/ui/primitives';
import { Dialog, Menu, confirmDialog, toast, type MenuItem } from '@/ui/overlays';
import { isSample } from '@/features/sample/flag';
import { SampleBlockedDialog } from '@/features/sample/SampleBlocked';
import { useSafeRunner } from '../useSafeRunner';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { useContent } from '@/features/content/store';
import { standardSpecialty } from '@/features/content/merge';
import { useTemplatesAccess } from '@/features/templates/access';
import { templatesRoute } from '@/features/templates/links';
import { useDriveAvailable } from '@/features/drive/available';
import { ensureCaseFolder, folderUrl, loadExportRecord, useExportRecords } from '@/features/drive/exports';
import { DriveFilesDialog } from '@/features/drive/DriveFiles';
import { isConnectedStatus, useDrive } from '@/features/drive/store';
import { ShareDialog } from '@/features/share/ShareDialog';
import { CaseVideoStudio } from '@/features/caseVideo/CaseVideoStudio';
import { usePatientPageUi } from '@/features/patientPage/store';
import { usePatientPageStale } from '@/features/patientPage/hooks';
import { useTeamChipData } from '@/features/team/TeamChip';
import { TeamPageMenuLabel } from '@/features/team/useShareFromMenu';
import { sharedCaseRoute } from '@/features/team/links';

// "Share with colleagues" / "Team · N" (team switch on): its own chunk, fetched only when the dialog is first opened.
const InviteDialog = lazy(() => import('@/features/team/InviteDialog').then((m) => ({ default: m.InviteDialog })));

const STATUSES: CaseStatus[] = ['draft', 'active', 'completed', 'archived'];

export function CaseMenu() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const c = useEditor((s) => s.c)!;
  const features = useGlobalFeatures();
  const templatesOn = features.templates;
  // "Patient page": for every case, unless the owner switched it off for everyone.
  const pageOn = features.patientPage;
  const pageStale = usePatientPageStale();
  // "Share a link": for any case that is not in the trash, while the owner keeps the web-page export on. A case that was never charged pays for its first link (it counts as its export).
  const shareOffered = !c.deletedAt && features.htmlExport;
  const photos = useEditor((s) => s.photos);
  // The made-up sample case: it stays on this device, so sharing says why it cannot (a plain line), and it can be put back as it was.
  const sample = isSample(c);
  const [shareOpen, setShareOpen] = useState(false);
  const [videoOpen, setVideoOpen] = useState(false);
  const teamsOn = features.teams;
  const [inviteOpen, setInviteOpen] = useState(false);
  const teamChip = useTeamChipData(teamsOn ? c.team?.id : undefined);
  const teamLabel = !c.team ? t('team.chip.menuShare') : teamChip?.count ? t('team.chip.menuTeamN', { count: teamChip.count }) : t('team.chip.menuTeam');
  const canCustomise = useTemplatesAccess().allowed;
  const doc = useContent((s) => s.doc);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [specialtyOpen, setSpecialtyOpen] = useState(false);
  const run = useSafeRunner();
  // A case that was backed up or saved to Google Drive before has its own folder there (CaseCapture > specialty > patient): one tap opens it.
  const driveOn = useDriveAvailable() && !sample;
  const driveFolder = useExportRecords((s) => s.records[c.id]?.folderLink ?? (c.driveFolderId ? folderUrl(c.driveFolderId) : null));
  const driveConnected = useDrive((s) => isConnectedStatus(s.status));
  const [driveFilesOpen, setDriveFilesOpen] = useState(false);
  useEffect(() => {
    // A case restored from Drive has no folder remembered on this device: it is looked up once (never changes the case itself).
    void loadExportRecord(c.id).then(() => ensureCaseFolder({ id: c.id, driveFolderId: null }));
  }, [c.id, driveConnected]);

  // Persist pending edits first so copies/trash act on the latest version.
  const flush = () => useEditor.getState().flush();
  const duplicate = async () => {
    await flush();
    const id = await duplicateGated(c.id, false);
    if (id) toast(t('library.duplicated'), { tone: 'ok', action: { label: t('common.open'), run: () => nav(`/cases/${id}`) } });
  };
  const makeTemplate = async () => {
    await flush();
    const id = await duplicateGated(c.id, true);
    if (id) {
      toast(t('library.templated'), { tone: 'ok' });
      nav(`/cases/${id}/photos`);
    }
  };
  // Open the editor of this case's specialty in Settings (pending edits are saved first so nothing is lost on the way).
  const customise = async () => {
    await flush();
    nav(templatesRoute(c.specialty));
  };
  const moveToTrash = async () => {
    const id = c.id;
    await flush();
    await trashCase(id);
    toast(t('library.trashed'), { action: { label: t('common.undo'), run: () => void restoreCase(id) } });
    nav('/cases');
  };

  const resetSampleCase = async () => {
    const ok = await confirmDialog({ title: t('sample.menu.resetTitle'), body: t('sample.menu.resetBody'), confirmLabel: t('sample.menu.resetYes') });
    if (!ok) return;
    try {
      await flush();
      const { resetSample } = await import('@/features/sample/install');
      await resetSample(c.id);
      toast(t('sample.menu.resetDone'), { tone: 'ok' });
    } catch (e) {
      console.error(e);
      toast(t('sample.menu.resetFailed'), { tone: 'error' });
    }
  };

  const items: MenuItem[] = [
    ...(sample ? [{ label: t('sample.menu.reset'), icon: <RotateCcw />, onSelect: () => void run('resetSample', resetSampleCase) }] : []),
    { label: t('common.duplicate'), icon: <Copy />, onSelect: () => void run('duplicate', duplicate) },
    ...(templatesOn ? [{ label: t('library.useAsTemplate'), icon: <FileStack />, onSelect: () => void run('template', makeTemplate) }] : []),
    ...(pageOn ? [{ label: pageStale ? t('patientPage.menuStale') : t('patientPage.menu'), icon: <Send />, separatorBefore: true, onSelect: () => usePatientPageUi.getState().setOpen(true) }] : []),
    ...(shareOffered ? [{ label: t('share.menu'), icon: <Link2 />, separatorBefore: true, onSelect: () => setShareOpen(true) }] : []),
    // A short film of the case, made on this device (the same card as on the export page).
    ...(!c.deletedAt ? [{ label: t('caseVideo.menu'), icon: <Clapperboard />, separatorBefore: !shareOffered, onSelect: () => setVideoOpen(true) }] : []),
    // A shared case: its team page first, then the sharing (who is on it, stop sharing).
    ...(teamsOn && c.team ? [{ label: <TeamPageMenuLabel unread={teamChip?.unread ?? 0} />, icon: <Users />, separatorBefore: !pageOn, onSelect: () => nav(sharedCaseRoute(c.team!.id)) }] : []),
    ...(teamsOn ? [{ label: teamLabel, icon: <UserPlus />, separatorBefore: !pageOn && !c.team, onSelect: () => setInviteOpen(true) }] : []),
    ...(driveOn && driveFolder ? [{ label: t('drive.export.openFolderItem'), icon: <FolderOpen />, separatorBefore: !shareOffered, onSelect: () => void window.open(driveFolder, '_blank', 'noopener') }] : []),
    ...(driveOn && driveConnected ? [{ label: t('drive.files.menu'), icon: <Files />, separatorBefore: !driveFolder && !shareOffered, onSelect: () => setDriveFilesOpen(true) }] : []),
    { label: t('editor.history'), icon: <HistoryIcon />, separatorBefore: !shareOffered && !(driveOn && (driveFolder || driveConnected)), onSelect: () => setHistoryOpen(true) },
    { label: t('editor.caseSettings'), icon: <Settings2 />, onSelect: () => setSettingsOpen(true) },
    { label: t('editor.changeSpecialty'), icon: <Repeat />, onSelect: () => setSpecialtyOpen(true) },
    ...(canCustomise && standardSpecialty(c.specialty, doc) ? [{ label: t('specialtyTemplates.customiseThis'), icon: <SlidersHorizontal />, onSelect: () => void run('customise', customise) }] : []),
    { label: t('library.moveToTrash'), icon: <Trash2 />, danger: true, separatorBefore: true, onSelect: () => void run('trash', moveToTrash) },
  ];

  return (
    <>
      <Menu
        trigger={
          <IconButton label={t('common.more')} variant="secondary">
            <MoreHorizontal className="size-[18px]" />
          </IconButton>
        }
        items={items}
      />
      {driveOn && driveConnected && <DriveFilesDialog caseId={c.id} open={driveFilesOpen} onOpenChange={setDriveFilesOpen} />}
      {videoOpen && <CaseVideoStudio open={videoOpen} onOpenChange={setVideoOpen} c={c} sp={getSpecialty(c.specialty)} photos={photos} />}
      {shareOffered && !sample && <ShareDialog open={shareOpen} onOpenChange={setShareOpen} c={c} sp={getSpecialty(c.specialty)} photos={photos} />}
      {shareOffered && sample && <SampleBlockedDialog open={shareOpen} onOpenChange={setShareOpen} kind="share" specialty={c.specialty} />}
      {teamsOn && inviteOpen && (
        <Suspense fallback={null}>
          <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} c={c} />
        </Suspense>
      )}
      <HistoryDialog open={historyOpen} onOpenChange={setHistoryOpen} />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <SpecialtyDialog open={specialtyOpen} onOpenChange={setSpecialtyOpen} />
    </>
  );
}

function HistoryDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const rel = useRelativeTime();
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);

  useEffect(() => {
    if (open) void listSnapshots(c.id).then(setSnapshots);
  }, [open, c.id]);

  const restore = (snap: Snapshot) => {
    useEditor.getState().replace(snap.data, t('editor.beforeRestore', 'Before restore'));
    toast(t('editor.snapshotRestored'));
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('editor.history')}>
      {snapshots.length === 0 ? (
        <p className="py-6 text-center text-[14px] text-ink-3">{t('editor.historyEmpty')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {snapshots.map((snap) => (
            <li key={snap.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="truncate text-[14px] font-semibold text-ink">{snap.label}</div>
                <div className="text-[12.5px] text-ink-3">{rel(snap.at)}</div>
              </div>
              <Button size="sm" onClick={() => restore(snap)}>
                {t('editor.restoreSnapshot')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const [tag, setTag] = useState('');

  const addTag = () => {
    const v = tag.trim();
    if (!v) return;
    useEditor.getState().update((d) => {
      if (!d.tags.includes(v)) d.tags.push(v);
    });
    setTag('');
  };
  const removeTag = (v: string) =>
    useEditor.getState().update((d) => {
      d.tags = d.tags.filter((x) => x !== v);
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('editor.caseSettings')}>
      <div className="flex flex-col gap-5 py-1">
        <div>
          <div className="mb-2 text-[13px] font-semibold text-ink-2">{t('editor.status')}</div>
          <Segmented value={c.status} onChange={setCaseStatus} options={STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) }))} className="flex-wrap" />
        </div>
        <div>
          <div className="mb-2 text-[13px] font-semibold text-ink-2">{t('editor.tags')}</div>
          {c.tags.length > 0 && (
            <ul className="mb-2.5 flex flex-wrap gap-1.5">
              {c.tags.map((tg) => (
                <li key={tg} className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-[12.5px] font-semibold text-accent-text">
                  {tg}
                  <button
                    type="button"
                    aria-label={`${t('common.remove')} ${tg}`}
                    onClick={() => removeTag(tg)}
                    className="grid size-4 place-items-center rounded-full hover:bg-black/10"
                  >
                    <X className="size-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Input
            value={tag}
            placeholder={t('editor.tagsPh')}
            onChange={(e) => setTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addTag();
              }
            }}
          />
        </div>
      </div>
    </Dialog>
  );
}

function SpecialtyDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const ar = i18n.language === 'ar';
  const [busy, setBusy] = useState(false);

  const pick = async (id: string) => {
    if (id === c.specialty || busy) return onOpenChange(false);
    setBusy(true);
    try {
      const cur = useEditor.getState().c!;
      const sp = getSpecialty(id);
      const newCats = photoCategoriesFor(sp);
      const validIds = new Set(newCats.map((x) => x.id));
      const oldCats = photoCategoriesFor(getSpecialty(cur.specialty));
      const photos = useEditor.getState().photos;
      for (const p of photos) {
        if (validIds.has(p.category)) continue;
        const kind = oldCats.find((x) => x.id === p.category)?.kind ?? 'intra';
        const to = resolveKind(newCats, kind);
        await setPhotoCategory(p.id, to, { keepUnsure: true });
      }

      const next = structuredClone(cur);
      next.specialty = id;
      next.casetype = ''; // the new specialty's types are the dentist's choice, never a silent first one
      next.problem = {};
      next.steps = {};
      // The phases are new, so the status and settings of the old ones go; the stages added from other specialties stay (see journeyForNewSpecialty).
      writeJourney(next, journeyForNewSpecialty(cur.journey));
      // The records are cleared too, so the photos of what they wrote have nothing to point at; the photos of findings the dentist typed stay with those words.
      writePointPhotos(next, pointPhotosForNewSpecialty(cur.pointPhotos));
      writePointKinds(next, pointKindsForNewSpecialty(cur.pointKinds));
      next.findings = [];
      next.justify = {};
      next.widgets = {};
      next.plan = sp.plan.map((r) => ({ id: uid(6), label: r.label, values: [] }));

      useEditor.getState().replace(next, t('editor.beforeRestore', 'Before restore'));
      await useEditor.getState().refreshPhotos();
    } finally {
      setBusy(false);
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('editor.changeSpecialty')} description={t('editor.changeSpecialtyWarn')} size="lg">
      <div className="grid grid-cols-2 gap-2.5 pt-1 sm:grid-cols-3 lg:grid-cols-4">
        {allSpecialties().map((sp) => (
          <button
            key={sp.id}
            type="button"
            disabled={busy}
            onClick={() => void pick(sp.id)}
            className={cx(
              'group flex flex-col items-start gap-2 rounded-2xl border p-3.5 text-start',
              'transition-[border-color,background-color,transform] duration-150 hover:-translate-y-0.5',
              sp.id === c.specialty ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface hover:border-accent/60 hover:bg-accent-soft/40',
            )}
          >
            <SpecialtyIcon id={sp.id} />
            <span className="text-[14.5px] font-bold leading-tight text-ink">{ar ? sp.nameAr : sp.name}</span>
            <span className="text-[12px] leading-snug text-ink-3">{ar ? sp.descAr : sp.desc}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}
