import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';

/** PROTOTYPE (simple screens): the look is the third thing on the page, a drop-down list with one preview (see StylePicker). */
function StyleFold({ simple, children }: { simple: boolean; children: ReactNode }) {
  if (!simple) return <>{children}</>;
  return (
    <div style={{ order: -2 }} data-style-fold>
      {children}
    </div>
  );
}

/**
 * PROTOTYPE (simple screens): the style and the finer options of the files are ONE thing, one block right under the choice of files (language, colours when the style is "My own look",
 * the web page's options when the web page is chosen). The older screen keeps them in a fold called "Fine-tune".
 */
function FineTune({ simple, title, hint, testId, children }: { simple: boolean; title: string; hint: string; testId: string; children: ReactNode }) {
  if (simple) {
    return (
      <div style={{ order: -2 }} className="flex flex-col gap-5" data-testid={testId}>
        {children}
      </div>
    );
  }
  return (
    <SectionFold variant="plain" keepMounted="always" title={title} titleClassName="text-[14px] font-semibold text-ink" buttonClassName="rounded-xl border border-line bg-surface px-4 py-2 hover:border-line-strong" bodyClassName="mt-5 flex flex-col gap-5" data={{ root: { 'data-testid': testId } }}>
      <p className="-mt-2 text-[12.5px] leading-snug text-ink-3">{hint}</p>
      {children}
    </SectionFold>
  );
}

/** PROTOTYPE (simple screens): the slide list folds under one line, so Generate is not pushed far down the page. */
function SlidesWrap({ simple, children }: { simple: boolean; children: ReactNode }) {
  return simple ? <details data-slides-fold>{children}</details> : <>{children}</>;
}
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAutoFocus } from '@/lib/hooks';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  EyeOff,
  Eye,
  FileDown,
  Files,
  FileText,
  FolderOpen,
  Globe,
  GripVertical,
  Lock,
  MonitorPlay,
  Presentation,
  RotateCcw,
  TriangleAlert,
} from 'lucide-react';
import { getSpecialty, useEditor, useSettings, useSpecialties } from '@/app/stores';
import type { OutputFormat, OutputSettings } from '@/domain/types';
import { buildPreviewContext } from '@/features/export/context';
import { hasTeamSlide } from '@/features/export/teamPlan';
import { leadRoster } from '@/features/team/creditRoster';
import { useLeadRoster } from '@/features/team/useLeadRoster';
import { generateFiles, sampleMark, type GeneratedFile } from '@/features/export/generate';
import { isSample } from '@/features/sample/flag';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { SampleNote } from '@/features/sample/SampleNote';
import { useSampleExportShown } from '@/features/sample/SampleBanner';
import { beginBusy } from '@/app/busy';
import { detectPlatform } from '@/features/export/deliver';
import { madeWith, madeWithEnabled } from '@/features/export/madeWith';
import { fingerprintOf, isStale, keepExports, loadKept } from '@/features/export/kept';
import { slidePlan, type SlideEntry } from '@/features/export/slidePlan';
import { useInView, usePreviewDeck } from '@/features/export/preview/hooks';
import { ARRANGES, BGFX, DESIGNS, FONT_NAMES, ISTYLES, MOTIONS, THEMES, TRANSITIONS } from '@/features/export/styles';
import { snapshot } from '@/features/cases/repo';
import { useLearning } from '@/features/learning/engine';
import { useSession } from '@/features/auth/session';
import { QuotaChip } from '@/features/sync/QuotaChip';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import { fullPhotosMessage } from '@/features/drive/photosMessage';
import { useDriveExport } from '@/features/drive/ExportToDrive';
import { pickForAutoSave } from '@/features/drive/exportFormats';
import { ensureCaseFolder, exportsReadyNow, folderUrl, loadExportRecord, useExportRecords } from '@/features/drive/exports';
import { DriveFilesDialog } from '@/features/drive/DriveFiles';
import { isConnectedStatus, useDrive } from '@/features/drive/store';
import { useDriveAvailable } from '@/features/drive/available';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { resolveOutput, useDesignAccess, watermarkFor, type DesignKey } from '@/features/content/access';
import { allowedFormats } from '@/features/sync/quota';
import { useQuotaDialog } from '@/features/sync/gate';
import { evaluateExport, useExportPlan } from '@/features/sync/exportPlan';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { unreadableOf } from '@/features/photos/health/probe';
import { requestHealthCheck } from '@/features/photos/health/signal';
import { asksServerWhenBlocked, chargeAfterExport } from '@/features/sync/charge';
import { authoriseExport } from '@/features/sync/onlineCharge';
import { WalletChip } from '@/features/sync/WalletChip';
import { InviteChip } from '@/features/referral/InviteChip';
import { ChargeIssueCard, ExportChargeLine, ReuseDialog, useDuplicateAsNew, type ReuseChoice } from './ExportCharge';
import { trackCaseExported, trackFeature, trackStatusChanged } from '@/features/sync/caseEvents';
import { Button, Card, Field, IconButton, Input, Segmented, SectionTitle, Switch, cx, inputCls } from '@/ui/primitives';
import { showsFor } from '../journey';
import { changeShowFor } from './stepForActions';
import { SectionFold } from '@/ui/fold';
import { toast } from '@/ui/overlays';
import { db } from '@/storage/db';
import { celebrateExport } from '@/features/engagement/exportMoments';
import { ErrorLine, SlidePreviewDialog, SlideThumb } from './SlidePreview';
import { StylePicker } from './StylePicker';
import { StoryResults } from './StoryResults';
import { CaseVideoStudio, VideoTile } from '@/features/caseVideo/CaseVideoStudio';
import { ExportResults } from './ExportResults';
import { WebPagePreview, WebPageThumb } from './WebPagePreview';
import { SocialPictureCard, focusSocialCard } from './SocialPictureCard';
import { ShareDialog } from '@/features/share/ShareDialog';
import { ShareUpdateBar } from '@/features/share/ShareUpdateBar';
import { armShareUpdate } from '@/features/share/updatePrompt';
import { InAppGuard } from './InAppGuard';
import { useBrandPalette } from '@/features/export/looks/brandPalette';
import { STYLE_IDS, isStyleId } from '@/features/export/looks/exportStyles';
import type { StoryFile } from '@/features/export/stories/makeStories';
import { stepFor, type StepId } from './steps';
import { staleConfirmations } from '@/features/specialties/widgets/registry';
import { toolIdsForExport } from '@/features/specialties/widgets/effective';
import { pick } from '@/features/specialties/widgets/schema';

/** The design lists per output setting (id → { name } or a plain name). */
const designOptions: Record<DesignKey, Record<string, unknown>> = {
  style: Object.fromEntries(STYLE_IDS.map((id) => [id, id])),
  theme: THEMES,
  design: DESIGNS,
  istyle: ISTYLES,
  motion: MOTIONS,
  ifont: FONT_NAMES,
  arrange: ARRANGES,
  bgfx: BGFX,
};
const DECK_KEYS: DesignKey[] = ['theme', 'design'];
const WEB_KEYS: DesignKey[] = ['istyle', 'motion', 'ifont', 'arrange', 'bgfx'];

const FORMAT_ICON: Record<OutputFormat, typeof Presentation> = { pptx: Presentation, pdf: FileText, html: Globe };

function LockedHint({ text }: { text: string }) {
  return (
    <p className="flex items-start gap-1.5 rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] leading-snug text-ink-2">
      <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      {text}
    </p>
  );
}

export function ExportStep() {
  const { t, i18n } = useTranslation();
  const autoFocus = useAutoFocus();
  const nav = useNavigate();
  const location = useLocation();
  const c = useEditor((s) => s.c)!;
  const photos = useEditor((s) => s.photos);
  useSpecialties((s) => s.custom);
  const sp = getSpecialty(c.specialty);
  // The made-up sample case: its files are free, local and marked SAMPLE (features/sample).
  const sample = isSample(c);

  const [dragId, setDragId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [stepLabel, setStepLabel] = useState<string | null>(null);
  const [results, setResults] = useState<GeneratedFile[] | null>(null);
  // The vertical story pictures of the social-stories style, made together with the files.
  const [stories, setStories] = useState<StoryFile[]>([]);
  // Saving the files to Google Drive (after they are made: it never makes or charges anything).
  const driveExport = useDriveExport();
  const driveAvailable = useDriveAvailable();
  const driveRecord = useExportRecords((s) => s.records[c.id] ?? null);
  // The case's folder in Drive: where its files were saved, or (without a save yet) where its backup is.
  const driveFolderLink = driveRecord?.folderLink ?? (c.driveFolderId ? folderUrl(c.driveFolderId) : null);
  // "Files in Google Drive": the files exported for this case that are in Drive, whichever device made them.
  const driveConnected = useDrive((s) => isConnectedStatus(s.status));
  const [driveFilesOpen, setDriveFilesOpen] = useState(false);
  // The files were kept while the dentist went to Google to connect Drive, and are back.
  const [restoredFiles, setRestoredFiles] = useState(false);
  // What the case looked like when the files on screen were made (to say "made before your last changes"), and whether the device could keep them.
  const [resultsFingerprint, setResultsFingerprint] = useState('');
  const [keptInMemoryOnly, setKeptInMemoryOnly] = useState(false);
  // The files could not be made. `charged`: this case is already counted (so trying again is free); otherwise nothing was charged.
  const [makeError, setMakeError] = useState<{ charged: boolean; unreadable?: boolean } | null>(null);
  // The page is open inside another app's browser: Generate waits for "Export anyway".
  const platform = useMemo(() => detectPlatform(), []);
  const [inAppOk, setInAppOk] = useState(false);
  const guarded = !!platform.inApp && !inAppOk;
  // Set when a new paid export could not be authorised (offline or a server problem): nothing was exported or charged.
  const [chargeIssue, setChargeIssue] = useState<'offline' | 'error' | null>(null);
  // True while the server is being asked whether this export may start a new case: the export card shows "checking" instead of a forecast.
  const [checkingCredit, setCheckingCredit] = useState(false);
  // A double tap must never start two exports (and so never two credit checks).
  const running = useRef(false);
  /** The "Update the shared case?" bar is asked a moment after an export; leaving the step cancels it. */
  const shareBarTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(shareBarTimer.current), []);
  const exportPlan = useExportPlan(c, photos);
  const duplicateAsNew = useDuplicateAsNew();
  const [reuse, setReuse] = useState<{ plan: Extract<typeof exportPlan, { kind: 'charge' }>; resolve: (v: ReuseChoice) => void } | null>(null);
  const askReuse = (plan: Extract<typeof exportPlan, { kind: 'charge' }>) => new Promise<ReuseChoice>((resolve) => setReuse({ plan, resolve }));

  // The owner can switch the treatment journey off for everybody: the slide list and the files then carry no journey.
  const globalFeatures = useGlobalFeatures();
  // The people of a shared case (read from this device's own copy, no network): the "Treatment team" slide is in the plan when there is a colleague.
  const roster = useLeadRoster(c.team);
  const ctx = useMemo(() => buildPreviewContext(c, sp, photos, { journey: globalFeatures.journey, team: roster }), [c, sp, photos, globalFeatures.journey, roster]);
  const plan = useMemo(() => slidePlan(ctx), [ctx]);
  const totalPages = plan.filter((s) => !s.hidden).reduce((n, s) => n + s.pages, 0);

  // What the plan on the licence card allows. A card without these details (an old one) allows everything.
  const licence = useSession((s) => s.licence);
  // "Share a link" is offered for any case that is not in the trash, while the owner keeps the web-page export on (the first link of a never-charged case counts as its export).
  const shareOffered = !sample && !c.deletedAt && globalFeatures.htmlExport;
  const [shareOpen, setShareOpen] = useState(false);
  const [videoOpen, setVideoOpen] = useState(false);
  // `?share=1` (from the library's menu) opens the dialog once on arrival; the address is then cleaned so a refresh does not open it again.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('share') !== '1') return;
    if (shareOffered) setShareOpen(true);
    params.delete('share');
    const search = params.toString();
    nav({ pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);
  // The owner can switch the web-page export off for everybody, whatever the plan says.
  const allowed = allowedFormats(licence).filter((f) => f !== 'html' || globalFeatures.htmlExport);
  const selectedFormats = c.output.formats.filter((f) => allowed.includes(f));

  // Designs the owner keeps for higher plans are shown locked. A choice the plan may not use (an old case, or a plan that
  // changed) is swapped for one it may use.
  const access = useDesignAccess();
  // The picture for social media: only where the plan has the stories look (the same gate the style picker uses), and (being on the results screen) only for a case that was exported.
  const socialOffered = !c.deletedAt && access.allows('style', 'social');
  const anyLocked = (keys: DesignKey[]) => keys.some((key) => Object.keys(designOptions[key]).some((id) => !access.allows(key, id)));
  const lockedLabel = t('exportPage.lockedDesign');
  useEffect(() => {
    const fixed = resolveOutput(c.output, access.doc, access.planCode);
    if (fixed.changed.length) {
      // The app's own swap, not the dentist's edit: the case keeps the time of its last real edit (domain/edited.ts).
      useEditor.getState().update((d) => {
        d.output = fixed.output;
      }, undefined, { auto: true });
    }
  }, [c.output, access.doc, access.planCode]);

  // Live slide preview: the real deck builders draw into a recorder (never PptxGenJS), fed exactly what the export would get.
  const clinic = useSettings((s) => s.clinic);
  const logoDataUrl = useSettings((s) => s.logoDataUrl);
  const licenceFeatures = licence?.features;
  // The colours of the clinic logo, read on this device (the clinic-brand style); cached per logo.
  const logoColours = useBrandPalette(licenceFeatures?.branding === false ? null : logoDataUrl);
  const previewBrand = useMemo(
    () => (licenceFeatures?.branding === false ? undefined : { clinic, logoDataUrl, palette: logoColours.palette }),
    [licenceFeatures?.branding, clinic, logoDataUrl, logoColours.palette],
  );
  const previewCase = useMemo(() => {
    const fixed = resolveOutput(c.output, access.doc, access.planCode);
    return fixed.changed.length ? { ...c, output: fixed.output } : c;
  }, [c, access.doc, access.planCode]);
  const previewWatermark = sample ? sampleMark(previewCase.output.lang) : licenceFeatures?.watermark ? watermarkFor(access.doc, previewCase.output.lang) : null;
  const slidesCardRef = useRef<HTMLUListElement>(null);
  const slidesVisible = useInView(slidesCardRef, { rootMargin: '300px' });
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewStart, setPreviewStart] = useState<string | null>(null);
  const preview = usePreviewDeck({
    c: previewCase,
    sp,
    photos,
    brand: previewBrand,
    watermark: previewWatermark,
    journey: globalFeatures.journey,
    team: roster,
    enabled: slidesVisible || previewOpen,
  });
  const sectionById = useMemo(() => new Map((preview.deck?.sections ?? []).map((sec) => [sec.entry.id, sec])), [preview.deck]);
  const openPreview = (entryId: string | null) => {
    setPreviewStart(entryId);
    setPreviewOpen(true);
  };

  const FORMAT_LABEL: Record<OutputFormat | 'stories', string> = { pptx: t('exportPage.pptx'), pdf: t('exportPage.pdf'), html: t('exportPage.html'), stories: t('exportStyle.storiesLabel') };

  const flow = { cycle: globalFeatures.cycle };
  const warnings: { key: string; label: string; step: StepId }[] = [];
  if (!c.patient.name.trim()) warnings.push({ key: 'name', label: t('exportPage.missingName'), step: 'patient' });
  if (!photos.length) warnings.push({ key: 'photos', label: t('exportPage.missingPhotos'), step: 'photos' });
  if (!c.plan.some((r) => r.values.length > 0)) warnings.push({ key: 'plan', label: t('exportPage.missingPlan'), step: stepFor('plan', flow) });
  // A suggestion the dentist accepted, while the records behind it changed: the export prints what was accepted, so say so here.
  const uiLang = i18n.language === 'ar' ? 'ar' : 'en';
  staleConfirmations(c, toolIdsForExport(sp, c.widgets)).forEach((s, i) => {
    const name = `${pick(s.field, uiLang)}${s.where ? ` (${pick(s.where, uiLang)})` : ''}`;
    warnings.push({ key: `stale${i}`, label: t('widgets.proposal.staleWarning', { items: `${name}: ${pick(s.accepted, uiLang)} (${t('widgets.proposal.nowSuggests', { value: pick(s.suggested, uiLang) })})` }), step: stepFor('clinical', flow) });
  });

  const optionLabel = (key: DesignKey, id: string, name: string) => (access.allows(key, id) ? name : `${name} — ${lockedLabel}`);

  const setOutput = <K extends keyof OutputSettings>(key: K, value: OutputSettings[K]) =>
    useEditor.getState().update((d) => {
      d.output[key] = value;
    });

  /** The colour theme, layout and web-page style are the "my own look" controls: touching one leaves the chosen style. */
  const setDesign = (key: 'theme' | 'design' | 'istyle', value: string) =>
    useEditor.getState().update((d) => {
      d.output[key] = value;
      delete d.output.style;
    });

  const reorder = (ids: string[]) =>
    useEditor.getState().update((d) => {
      d.slides.order = ids;
    });

  const moveBy = (id: string, dir: -1 | 1) => {
    const ids = plan.map((s) => s.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i <= 0 || j <= 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    reorder(ids);
  };

  const drop = (targetId: string) => {
    if (!dragId || dragId === targetId || targetId === 'cover') {
      setDragId(null);
      return;
    }
    const ids = plan.map((s) => s.id);
    const from = ids.indexOf(dragId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) {
      setDragId(null);
      return;
    }
    ids.splice(from, 1);
    ids.splice(to, 0, dragId);
    reorder(ids);
    setDragId(null);
  };

  const toggleHidden = (id: string) => {
    if (id === 'cover') return;
    // an empty slide that was left out automatically is put back (or left out again) with a `+id` mark
    const key = plan.find((s) => s.id === id)?.auto ? `+${id}` : id;
    useEditor.getState().update((d) => {
      const hidden = new Set(d.slides.hidden);
      if (hidden.has(key)) hidden.delete(key);
      else hidden.add(key);
      d.slides.hidden = [...hidden];
    });
  };

  const startEdit = (entry: SlideEntry) => {
    setEditingId(entry.id);
    setEditValue(entry.title);
  };
  const saveEdit = (id: string) => {
    const v = editValue.trim();
    useEditor.getState().update((d) => {
      const titles = { ...d.slides.titles };
      if (!v) delete titles[id];
      else titles[id] = v;
      d.slides.titles = titles;
    });
    setEditingId(null);
  };

  const resetOrder = () =>
    useEditor.getState().update((d) => {
      d.slides = { order: [], hidden: [], titles: {} };
    });

  const toggleFormat = (f: OutputFormat) =>
    useEditor.getState().update((d) => {
      if (!allowed.includes(f)) return;
      const has = d.output.formats.includes(f);
      if (has && d.output.formats.filter((x) => allowed.includes(x)).length <= 1) return;
      d.output.formats = has ? d.output.formats.filter((x) => x !== f) : [...d.output.formats, f];
    });

  /** A sample's files: built like any export, but free, never counted or announced as a real export, and never sent to Google Drive. */
  const exportSample = async (exportPhotos: typeof photos) => {
    const planFeatures = useSession.getState().licence?.features;
    const settings = useSettings.getState();
    const fixed = resolveOutput(c.output, access.doc, access.planCode);
    const caseToExport = fixed.changed.length ? { ...c, output: fixed.output } : c;
    const built = useEditor.getState().c ?? c;
    const fingerprint = fingerprintOf(built, useEditor.getState().photos);
    const { files, errors, stories: madeStories } = await generateFiles(caseToExport, sp, exportPhotos, {
      formats: selectedFormats,
      team: null,
      journey: globalFeatures.journey,
      brand: planFeatures?.branding === false ? undefined : { clinic: settings.clinic, logoDataUrl: settings.logoDataUrl },
      madeWith: madeWithEnabled(useSession.getState().licence, settings.showMadeWith) ? madeWith(caseToExport.output.lang) : null,
      stories: caseToExport.output.style === 'social',
      onStep: (step) => setStepLabel(step === 'prepare' ? t('exportPage.preparing') : step === 'stories' ? t('exportStyle.storiesMaking') : t('exportPage.making', { fmt: FORMAT_LABEL[step] })),
    });
    for (const e of errors) toast(t('exportPage.failed', { fmt: FORMAT_LABEL[e.format], msg: e.message }), { tone: 'error' });
    if (!files.length && errors.length) setMakeError({ charged: false });
    if (!files.length) return;
    setResults(files);
    setStories(madeStories ?? []);
    setResultsFingerprint(fingerprint);
    const kept = await keepExports(c.id, files, { fingerprint, stories: madeStories ?? [] });
    setKeptInMemoryOnly(!kept.persisted);
    // Its own event, with the specialty only: no case id, no counters, no export mark on the case.
    void trackFeature('sample_case_export', c.specialty);
  };

  const handleGenerate = async () => {
    if (!c.patient.name.trim()) {
      toast(t('exportPage.needName'), { tone: 'error' });
      nav(`/cases/${c.id}/patient`);
      return;
    }
    if (!selectedFormats.length) {
      toast(t('exportPage.needFormat'), { tone: 'error' });
      return;
    }
    if (guarded) return;
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setResults(null);
    setStories([]);
    driveExport.reset();
    setRestoredFiles(false);
    setChargeIssue(null);
    setMakeError(null);
    // Becomes true once a charge was saved (or none was needed): the honest wording of the error card depends on it.
    let alreadyCounted = false;
    setStepLabel(t('exportPage.preparing'));
    const settings = useSettings.getState();
    // The whole export (photos, credit, building the files, bookkeeping) counts as a long job: the app does not update itself meanwhile.
    const endBusy = beginBusy('export');
    try {
      // Photos that came back from Google Drive as small previews must be complete BEFORE anything is charged or built: wait for
      // the downloads (with progress), or stop with a clear message (offline, Drive disconnected) without having spent anything.
      try {
        await ensureFullPhotos(c.id, {
          onProgress: (done, total) => setStepLabel(t('drive.photos.downloadingProgress', { done: Math.min(done + 1, total), total })),
        });
      } catch (e) {
        toast(fullPhotosMessage(e, t), { tone: 'error' });
        return;
      }
      await useEditor.getState().refreshPhotos();
      setStepLabel(t('exportPage.preparing'));
      const exportPhotos = useEditor.getState().photos;
      // Before anything is charged or fingerprinted: every picture of the case must be readable on this device right now. A device whose
      // picture reader is stuck would fail halfway, after the credit was taken. Nothing is spent; the dentist is told what to do.
      const unreadable = await unreadableOf(
        exportPhotos.filter((p) => p.category !== 'unused'),
        { parts: ['blob', 'thumb'] },
      );
      if (unreadable.length) {
        requestHealthCheck('export');
        setMakeError({ charged: false, unreadable: true });
        return;
      }
      // The sample case costs nothing, counts for nothing and needs no network: its own short path (no credit check, no counters, no Drive).
      if (sample) {
        await exportSample(exportPhotos);
        return;
      }
      // What this export costs, decided from the licence card, the case's last paid export and its photos right now.
      const { plan: decided, hashes } = await evaluateExport(useEditor.getState().c ?? c, exportPhotos);
      // The licence card says nothing covers it. A used-up free trial is a local stop; a used-up PLAN still asks the server (below),
      // because a renewal the dentist already paid for starts in that very call. The server's 402 opens the "out of cases" dialog.
      if (decided.kind === 'blocked' && !asksServerWhenBlocked(decided)) {
        useQuotaDialog.getState().show(decided.reason);
        return;
      }
      // Most photos were replaced since the last paid export: say so before charging a new case.
      const forecast: Extract<typeof decided, { kind: 'charge' }> | null =
        decided.kind === 'charge'
          ? decided
          : decided.kind === 'blocked'
            ? { kind: 'charge', cycle: decided.cycle, reason: decided.chargeReason, source: 'plan', price: 0, unlimited: false }
            : null;
      if (forecast && forecast.reason === 'photos_replaced') {
        const choice = await askReuse(forecast);
        setReuse(null);
        if (choice === 'cancel') return;
        if (choice === 'duplicate') {
          await duplicateAsNew(c.id);
          return;
        }
      }
      // A NEW paid export (first export, a new cycle after the free window, or replaced photos) is authorised by the server
      // first, while online: it takes the allowance and nothing is spent offline. A free re-export never gets here.
      const before = (await db.cases.get(c.id)) ?? c;
      const counted = before.countedAt ?? useEditor.getState().c?.countedAt ?? null;
      const oldCard = decided.kind === 'open' && !counted && !!useSession.getState().licence;
      let cycle = before.charge?.cycle ?? 1;
      if (decided.kind === 'charge' || decided.kind === 'blocked' || oldCard) {
        setStepLabel(t('exportPage.checkingCredit'));
        setCheckingCredit(true);
      }
      alreadyCounted = decided.kind === 'free'; // a re-export inside the free window: this case is already counted
      const auth = await authoriseExport(decided, useEditor.getState().c ?? c, oldCard);
      setCheckingCredit(false);
      if (!auth.ok) {
        // 402: the "out of cases" dialog is already open. Offline or a server problem: say so, with a Retry.
        if (auth.why !== 'no_allowance') setChargeIssue(auth.why);
        return;
      }
      if (auth.charge) {
        const paid = auth.charge;
        cycle = paid.cycle;
        // The credit is spent: remember it at once (and save), so a failed build or a closed tab never costs a second credit.
        useEditor.getState().update((d) => {
          d.countedAt = counted ?? paid.chargedAt;
          d.charge = chargeAfterExport(paid.cycle, paid.chargedAt, hashes);
        });
        await useEditor.getState().flush();
        alreadyCounted = true;
      }
      const planFeatures = useSession.getState().licence?.features;
      // Last look: never build a file with a design the plan does not include.
      const fixed = resolveOutput(c.output, access.doc, access.planCode);
      const caseToExport = fixed.changed.length ? { ...c, output: fixed.output } : c;
      // What the case looks like as the files start to be built, read the way the screen reads it later (the editor's own state, with the
      // plan-resolved design, and the photos the step shows): the "made before your last changes" note compares like with like, so it
      // never appears after a fresh export, and an edit made while the files were being built does show it.
      const builtFrom = useEditor.getState().c ?? c;
      const builtFix = resolveOutput(builtFrom.output, access.doc, access.planCode);
      const builtCase = builtFix.changed.length ? { ...builtFrom, output: builtFix.output } : builtFrom;
      // The people of the case, read once (from this device's copy of the roster) and used for both the files and the fingerprint, so the note never disagrees.
      const exportTeam = caseToExport.team ? await leadRoster(caseToExport) : null;
      const exportCtx = buildPreviewContext(builtCase, sp, useEditor.getState().photos, { journey: globalFeatures.journey, team: exportTeam });
      const fingerprint = fingerprintOf(builtCase, useEditor.getState().photos, hasTeamSlide(exportCtx) ? exportCtx.team : undefined);
      const { files, errors, stories: madeStories } = await generateFiles(caseToExport, sp, exportPhotos, {
        formats: selectedFormats,
        team: exportTeam,
        journey: globalFeatures.journey,
        brand: planFeatures?.branding === false ? undefined : { clinic: settings.clinic, logoDataUrl: settings.logoDataUrl },
        watermark: planFeatures?.watermark ? watermarkFor(access.doc, caseToExport.output.lang) : null,
        // The small sign-up line at the end of every file: always on the free trial, a paid plan's own switch otherwise (Settings > Profile & branding).
        madeWith: madeWithEnabled(useSession.getState().licence, settings.showMadeWith) ? madeWith(caseToExport.output.lang) : null,
        // The story pictures (social-stories style) come with the same export: no second credit check, no server call.
        stories: caseToExport.output.style === 'social',
        onStep: (step) =>
          setStepLabel(
            step === 'prepare' ? t('exportPage.preparing') : step === 'stories' ? t('exportStyle.storiesMaking') : t('exportPage.making', { fmt: FORMAT_LABEL[step] }),
          ),
      });
      for (const e of errors) toast(t('exportPage.failed', { fmt: FORMAT_LABEL[e.format], msg: e.message }), { tone: 'error' });
      // Every format failed: the files could not be made (the charge, if any, is already saved: trying again is free).
      if (!files.length && errors.length) setMakeError({ charged: alreadyCounted });
      if (files.length) {
        // The files are put on screen and kept on this device FIRST. Everything after this (saving the case, the usage events, the
        // saved version) is bookkeeping: if it fails the dentist still has the files they paid for.
        setResults(files);
        setStories(madeStories ?? []);
        setResultsFingerprint(fingerprint);
        const keptNow = await keepExports(c.id, files, { fingerprint, stories: madeStories ?? [] });
        setKeptInMemoryOnly(!keptNow.persisted);
        let saved = useEditor.getState().c ?? c;
        try {
          const now = Date.now();
          const wasDraft = saved.status === 'draft';
          const newlyExported = !saved.exportedAt;
          useEditor.getState().update((d) => {
            d.exportedAt = now;
            if (d.status === 'draft') d.status = 'active';
          });
          await useEditor.getState().flush();
          saved = useEditor.getState().c ?? c;
          void celebrateExport(newlyExported, t);
          // A case with a shared link that is behind may now offer to update it (the bar shows only when there is one). A moment later, so the look at the device's links never competes with the export's own saving.
          const sharedCaseId = saved.id;
          window.clearTimeout(shareBarTimer.current);
          shareBarTimer.current = window.setTimeout(() => armShareUpdate(sharedCaseId), 1500);
          void trackCaseExported(saved, {
            formats: files.map((f) => f.format),
            slideCount: totalPages,
            photoCount: ctx.photos.filter((p) => p.category !== 'unused').length,
            cycle,
          });
          if (wasDraft) void trackStatusChanged(saved, 'active');
          // The silent "yes": the photos the sorter placed and the dentist left where they were teach the shared sorter that it was right (never the sample case's own pictures).
          if (!isSample(saved)) {
            const sortedCase = saved;
            void import('@/features/photos/service').then((m) => m.confirmSortedPhotos(sortedCase.id, sortedCase.specialty, photoCategoriesFor(getSpecialty(sortedCase.specialty)))).catch(() => undefined);
          }
          if (files.some((f) => f.format === 'html')) void trackFeature('html_export', saved.specialty);
          useLearning.getState().learnCase(c);
        } catch (bookkeepingError) {
          console.error(bookkeepingError);
        }
        try {
          await snapshot(c, 'Export');
        } catch (snapshotError) {
          // The saved version is a convenience: a full disk must never throw away files that were just made and paid for.
          console.error(snapshotError);
        }
        // "Save every export to Google Drive automatically": starts now, without holding up the download buttons.
        // Only the kinds ticked in Settings > Data are sent; the others stay on this device (download / share work as usual). When none of
        // the new files is of a ticked kind nothing is uploaded and the screen shows no Drive saving at all, just the quiet note.
        if (settings.driveSaveExports && exportsReadyNow()) {
          const { send, skipped } = pickForAutoSave(files, settings.driveExportFormats);
          driveExport.noteSkipped(skipped);
          if (send.length > 0) void driveExport.save(saved, send, { onSaved: markShared });
        }
      }
    } catch (e) {
      // Anything that went wrong on the way (reading the photos, the credit check, building the files): say so plainly, with a Retry.
      console.error(e);
      setMakeError({ charged: alreadyCounted, unreadable: e instanceof PicturesUnreadableError });
    } finally {
      endBusy();
      running.current = false;
      setCheckingCredit(false);
      setBusy(false);
      setStepLabel(null);
    }
  };

  /** The dentist took a file out of the app (download, share, open the page, save to a folder): the checklist's last step. */
  const markShared = () => {
    if (useEditor.getState().c?.sharedAt) return;
    useEditor.getState().update((d) => {
      d.sharedAt = Date.now();
    });
  };

  // What this device remembers of the case's Drive folder, and the files of the last export (kept on this device: a reload, a phone that
  // closed the browser, or coming back to this step shows them again without a new export). Files kept while Google was connecting come back here too.
  useEffect(() => {
    void loadExportRecord(c.id);
    let live = true;
    void loadKept(c.id).then((kept) => {
      if (!kept || !live) return;
      setResults((now) => now ?? kept.files);
      setStories((now) => (now.length ? now : kept.stories));
      setResultsFingerprint((now) => now || kept.fingerprint);
      if (kept.via === 'drive') {
        setRestoredFiles(true);
        // The round trip is over: from now on they are plain kept files (they stay for a reload, but no longer say "restored").
        void keepExports(c.id, kept.files, { fingerprint: kept.fingerprint, stories: kept.stories });
      }
    });
    return () => {
      live = false;
    };
  }, [c.id]);

  // A case restored from Drive has no folder remembered here: look it up once Drive is connected (Open Drive folder then works on this device too).
  useEffect(() => {
    if (driveConnected) void loadExportRecord(c.id).then(() => ensureCaseFolder({ id: c.id, driveFolderId: null }));
  }, [c.id, driveConnected]);

  // The files on screen were made before the case's latest changes (a photo, the plan, the style...).
  // (worked out only while files are on screen: it reads the whole case)
  const currentFingerprint = useMemo(() => (results ? fingerprintOf(c, photos, hasTeamSlide(ctx) ? ctx.team : undefined) : ''), [results, c, photos, ctx]);
  const resultsStale = !!results && isStale({ fingerprint: resultsFingerprint }, currentFingerprint);

  const setFilesShown = useSampleExportShown((x) => x.set);
  useEffect(() => {
    if (!sample) return;
    setFilesShown(!!results);
    return () => setFilesShown(false);
  }, [sample, results, setFilesShown]);

  const openDriveFolder = (link: string) => window.open(link, '_blank', 'noopener');
  const simple = !!readDiagnoseProto();
  // PROTOTYPE: only the interactive web page is chosen: the list is the page's sections (not slides), its preview is the page, and the slide-only things (thumbnails, order, notes) are not shown
  // With slides (PowerPoint / PDF) AND the web page ticked, two small tabs choose which one the preview and the list show
  const hasSlides = selectedFormats.some((f) => f !== 'html');
  const hasWeb = selectedFormats.includes('html');
  const mixed = simple && hasSlides && hasWeb;
  const [lookTab, setLookTab] = useState<'slides' | 'web'>('slides');
  // `webOnly`: what is on screen is the web page (only the web page is ticked, or its tab is open)
  const webOnly = simple && hasWeb && (!hasSlides || lookTab === 'web');
  const lookTabs = mixed ? (
    <div role="tablist" aria-label={pt('Preview', 'معاينة')} data-look-tabs className="mb-3 inline-flex rounded-full border border-line bg-surface-2 p-1">
      {(
        [
          ['slides', selectedFormats.includes('pptx') && selectedFormats.includes('pdf') ? pt('Slides · PowerPoint, PDF', 'الشرائح · PowerPoint و PDF') : selectedFormats.includes('pdf') ? pt('Slides · PDF', 'الشرائح · PDF') : pt('Slides · PowerPoint', 'الشرائح · PowerPoint')],
          ['web', pt('Web page', 'صفحة الويب')],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={lookTab === id}
          onClick={() => setLookTab(id)}
          className={cx('min-h-11 rounded-full px-3.5 text-[13.5px] font-semibold transition-colors', lookTab === id ? 'bg-surface text-ink shadow-sm' : 'text-ink-3 hover:text-ink-2')}
        >
          {label}
        </button>
      ))}
    </div>
  ) : null;
  const SLIDE_ONLY = ['notes', 'justify', 'references'];
  const listed = webOnly ? plan.filter((s) => !SLIDE_ONLY.includes(s.id)) : plan;
  const listedPages = webOnly ? listed.filter((s) => !s.hidden).length : totalPages;
  const [webPreviewOpen, setWebPreviewOpen] = useState(false);
  const makeWebPreview = async () => {
    const { files } = await generateFiles(previewCase, sp, photos, { formats: ['html'], team: null, journey: globalFeatures.journey, brand: licenceFeatures?.branding === false ? undefined : { clinic, logoDataUrl }, watermark: previewWatermark, madeWith: null });
    const f = files.find((x) => x.format === 'html');
    if (!f) throw new Error('no page');
    return (f.data as Blob).text();
  };

  return (
    <div className="flex flex-col gap-6">
      {/* PROTOTYPE (simple screens): no repeated title; the chips (cases left, wallet) stay */}
      {simple ? (
        !sample && (
          <div className="flex flex-wrap items-center gap-2">
            <QuotaChip />
            <WalletChip />
          </div>
        )
      ) : (
        <SectionTitle title={t('exportPage.title')} subtitle={t('exportPage.subtitle')} aside={
            sample ? undefined : (
              <div className="flex flex-wrap items-center gap-2">
                <QuotaChip />
                <WalletChip />
              </div>
            )
          }
        />
      )}

      {/* Inside another app's browser files usually cannot be saved: say so before anything is charged. */}
      {guarded && <InAppGuard platform={platform} onProceed={() => setInAppOk(true)} />}

      <div className={cx('lg:grid lg:grid-cols-[1.2fr_0.8fr] lg:items-start lg:gap-6', simple && 'max-lg:flex max-lg:flex-col max-lg:gap-5')}>
        {/* Left column (on a phone the formats and Generate come first, the long slide list after) */}
        <div className={cx('flex min-w-0 flex-col gap-5', simple && 'max-lg:contents')}>
          {/* PROTOTYPE (simple screens): the first line says whether the case is ready, and each issue has its own fix button */}
          {simple && warnings.length === 0 && (
            <p style={{ order: -4 }} className="flex items-center gap-2 text-[13.5px] font-semibold text-ok" data-export-ready>
              <Check className="size-4" aria-hidden /> {pt('Ready to export', 'جاهز للتصدير')}
            </p>
          )}
          {warnings.length > 0 && (
            <Card style={simple ? { order: -4 } : undefined} className="border-warn/30 bg-warn-soft p-4">
              <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-warn">
                <TriangleAlert className="size-4" /> {t('exportPage.missing')}
              </div>
              <ul className="flex flex-col gap-0.5">
                {warnings.map((w) => (
                  <li key={w.key}>
                    <button
                      type="button"
                      onClick={() => nav(`/cases/${c.id}/${w.step}`)}
                      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1 text-start text-[13.5px] font-medium text-ink-2 transition-colors duration-150 hover:bg-surface/70"
                    >
                      <span>{w.label}</span>
                      <ArrowRight className="size-4 shrink-0 rtl:rotate-180" />
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card style={simple ? { order: -1 } : undefined} className="p-4 sm:p-5">
            <SlidesWrap simple={simple}>
            {simple && (
              <summary className="min-h-11 cursor-pointer py-2.5 text-[14px] font-semibold text-ink-2">
                {webOnly ? pt(`Page sections: ${listedPages} · tap to show or hide`, `أقسام الصفحة: ${listedPages} · اضغط للإظهار أو الإخفاء`) : pt(`Slides: ${totalPages} · tap to reorder, hide or rename`, `الشرائح: ${totalPages} · اضغط للترتيب أو الإخفاء أو تغيير الاسم`)}
              </summary>
            )}
            {lookTabs}
            <SectionTitle
              title={webOnly ? pt('Page sections', 'أقسام الصفحة') : t('exportPage.slides')}
              subtitle={webOnly ? pt('Untick the eye to leave a section out of the web page.', 'اضغط على العين لإخفاء أي قسم من صفحة الويب.') : t('exportPage.slidesHint')}
              aside={
                <div className="flex flex-wrap items-center gap-1">
                  <Button size="sm" variant="secondary" icon={<MonitorPlay className="size-4" />} onClick={() => (webOnly ? setWebPreviewOpen(true) : openPreview(null))}>
                    {webOnly ? pt('Preview the page', 'معاينة الصفحة') : t('exportPage.preview')}
                  </Button>
                  {!webOnly && (
                    <Button size="sm" variant="ghost" icon={<RotateCcw className="size-4" />} onClick={resetOrder}>
                      {t('exportPage.resetOrder')}
                    </Button>
                  )}
                </div>
              }
            />
            {!webOnly && <p className="mb-3 text-[12.5px] font-semibold text-ink-3">{t('exportPage.pages', { count: totalPages })}</p>}
            {globalFeatures.journey && ctx.journey.stepsTotal > 0 && (
              <div data-show-for className="mb-3 flex flex-col gap-1">
                <Switch id="export-show-for" checked={showsFor(c.journey)} onChange={changeShowFor} label={t('stepFor.show')} />
                <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('stepFor.showHint')}</p>
              </div>
            )}
            {preview.status === 'error' && <ErrorLine retry={preview.retry} className="mb-3" />}
            {/* PROTOTYPE: with only the web page chosen, the page itself is drawn next to its sections (above them on a phone), and follows every section shown or hidden */}
            <div className={webOnly ? 'grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:items-start' : undefined}>
            {webOnly && (
              <div className="md:sticky md:top-4">
                <WebPageThumb make={makeWebPreview} version={previewCase} height={360} onOpen={() => setWebPreviewOpen(true)} />
                <p className="mt-1.5 text-[12px] text-ink-3">{pt('Tap the picture to open the whole page.', 'اضغط على الصورة لفتح الصفحة كاملة.')}</p>
              </div>
            )}
            <ul ref={slidesCardRef} className="flex flex-col gap-1.5">
              {listed.map((entry, i) => {
                const isCover = entry.id === 'cover';
                const editing = editingId === entry.id;
                return (
                  <li
                    key={entry.id}
                    draggable={!isCover && !webOnly}
                    onDragStart={() => setDragId(entry.id)}
                    onDragOver={(e) => {
                      if (!isCover) e.preventDefault();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      drop(entry.id);
                    }}
                    onDragEnd={() => setDragId(null)}
                    className={cx(
                      'flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-2.5 transition-[opacity,border-color] duration-150',
                      entry.hidden && 'opacity-50',
                      dragId === entry.id && 'opacity-40',
                    )}
                  >
                    <span
                      className={cx(
                        'hidden size-8 shrink-0 place-items-center rounded-md text-ink-3 sm:grid',
                        !isCover && 'cursor-grab active:cursor-grabbing',
                      )}
                    >
                      {!isCover && !webOnly && <GripVertical className="size-4" />}
                    </span>
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-surface-2 text-[12px] font-bold text-ink-3 tnum">
                      {i + 1}
                    </span>
                    {!webOnly && (
                    <button
                      type="button"
                      data-testid="slide-thumb-button"
                      aria-label={t('exportPage.previewSlide', { title: entry.title })}
                      disabled={!sectionById.get(entry.id)?.slides.length}
                      onClick={() => openPreview(entry.id)}
                      className="shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default"
                    >
                      <SlideThumb section={sectionById.get(entry.id)} loading={preview.status === 'loading'} label={entry.title} />
                    </button>
                    )}
                    <div className="min-w-0 flex-1 basis-28">
                      {editing ? (
                        <Input
                          autoFocus={autoFocus}
                          value={editValue}
                          onChange={(e) => setEditValue(e.target.value)}
                          onBlur={() => saveEdit(entry.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') saveEdit(entry.id);
                            else if (e.key === 'Escape') setEditingId(null);
                          }}
                          className="h-8 px-2 text-[14px]"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => startEdit(entry)}
                          className="block w-full truncate text-start text-[14px] font-semibold text-ink hover:underline"
                        >
                          {entry.title}
                        </button>
                      )}
                      <div className="mt-0.5 truncate text-[12px] text-ink-3">
                        {entry.note && `${entry.note}${webOnly ? '' : ' · '}`}
                        {!webOnly && t('exportPage.pages', { count: entry.pages })}
                        {entry.hidden && (
                          <>
                            {!webOnly || entry.note ? ' · ' : ''}
                            <span className="font-semibold text-ink-2">{entry.auto ? pt('Empty: left out (tap the eye to add it)', 'فارغ: غير مضاف (اضغط على العين لإضافته)') : t('exportPage.hidden')}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="ms-auto flex shrink-0 items-center gap-0.5">
                      {!webOnly && (
                        <>
                          <IconButton size="sm" label={t('photos.earlier')} disabled={i <= 1} onClick={() => moveBy(entry.id, -1)}>
                            <ChevronUp className="size-4" />
                          </IconButton>
                          <IconButton size="sm" label={t('photos.later')} disabled={i >= plan.length - 1} onClick={() => moveBy(entry.id, 1)}>
                            <ChevronDown className="size-4" />
                          </IconButton>
                        </>
                      )}
                      {!isCover && (
                        <IconButton
                          size="sm"
                          label={entry.hidden ? t('exportPage.showSlide', 'Show slide') : t('exportPage.hideSlide', 'Hide slide')}
                          onClick={() => toggleHidden(entry.id)}
                        >
                          {entry.hidden ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                        </IconButton>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            </div>
            {!webOnly && (
              <p className="mt-3 text-[12.5px] leading-snug text-ink-3" data-testid="preview-note">
                {t('exportPage.previewNote')}
              </p>
            )}
            </SlidesWrap>
          </Card>
        </div>

        {/* Right column */}
        <div className={cx('flex min-w-0 flex-col gap-5 lg:sticky lg:top-6 lg:mt-0', simple ? 'max-lg:contents' : 'mt-6')}>
          {/* PROTOTYPE (simple screens): the files to make are one row of chips (a choice of three, not a page of cards) */}
          {simple && (
            <section style={{ order: -3 }} aria-labelledby="files-h" className="flex flex-col gap-2" data-export-files>
              <h2 id="files-h" className="text-[15px] font-bold text-ink">
                {pt('What do you want to make?', 'ماذا تريد أن تصنع؟')}
              </h2>
              <div className="flex flex-wrap gap-2">
                {(['pptx', 'pdf', 'html'] as OutputFormat[]).map((f) => {
                  const Icon = FORMAT_ICON[f];
                  const locked = !allowed.includes(f);
                  const selected = !locked && c.output.formats.includes(f);
                  return (
                    <button
                      key={f}
                      type="button"
                      aria-pressed={locked ? undefined : selected}
                      aria-disabled={locked || undefined}
                      onClick={() => !locked && toggleFormat(f)}
                      className={cx(
                        'inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-[14px] font-semibold transition-[border-color,background-color] duration-150',
                        locked ? 'cursor-not-allowed border-dashed border-line bg-surface-2/60 text-ink-3' : selected ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:border-line-strong',
                      )}
                    >
                      {locked ? <Lock className="size-4" aria-hidden /> : selected ? <Check className="size-4" aria-hidden /> : <Icon className="size-4" aria-hidden />}
                      {t(`exportPage.${f}`)}
                    </button>
                  );
                })}
                <button type="button" onClick={() => setVideoOpen(true)} className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-[14px] font-semibold text-accent-text hover:underline">
                  <MonitorPlay className="size-4" aria-hidden /> {pt('Make a video', 'إنشاء فيديو')}
                </button>
              </div>
            </section>
          )}
          {!simple && (
          <Card className="p-4 sm:p-5">
            <SectionTitle title={t('exportPage.formats')} />
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
              {(['pptx', 'pdf', 'html'] as OutputFormat[]).map((f) => {
                const Icon = FORMAT_ICON[f];
                const locked = !allowed.includes(f);
                const selected = !locked && c.output.formats.includes(f);
                return (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={locked ? undefined : selected}
                    aria-disabled={locked || undefined}
                    onClick={() => !locked && toggleFormat(f)}
                    className={cx(
                      'flex min-h-14 items-center gap-3 rounded-xl border p-3 text-start transition-[border-color,background-color] duration-150',
                      locked
                        ? 'cursor-not-allowed border-dashed border-line bg-surface-2/60'
                        : selected
                          ? 'border-accent bg-accent-soft'
                          : 'border-line bg-surface hover:border-line-strong',
                    )}
                  >
                    <span
                      className={cx(
                        'grid size-10 shrink-0 place-items-center rounded-lg',
                        locked ? 'bg-surface-3 text-ink-3' : selected ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-2',
                      )}
                    >
                      {locked ? <Lock className="size-[18px]" aria-hidden /> : <Icon className="size-[18px]" />}
                    </span>
                    <span className="min-w-0">
                      <span className={cx('block text-[14px] font-semibold', locked ? 'text-ink-3' : 'text-ink')}>
                        {t(`exportPage.${f}`)}
                      </span>
                      <span className="line-clamp-2 block text-[12px] leading-snug text-ink-3">
                        {locked
                          ? f === 'html' && !globalFeatures.htmlExport
                            ? t('appConfig.featureOff')
                            : t('quota.lockedFormat')
                          : t(`exportPage.${f}Hint`)}
                      </span>
                    </span>
                  </button>
                );
              })}
              {/* The video is not one of the files: it has its own studio, and it can be made before (or without) any export. */}
              <VideoTile onOpen={() => setVideoOpen(true)} />
            </div>
          </Card>
          )}

          {/* PROTOTYPE (simple screens): six style cards fold under one line, so Generate is not pushed down */}
          <StyleFold simple={simple}>
            <StylePicker
              c={previewCase}
              sp={sp}
              photos={photos}
              brand={previewBrand}
              hasLogo={!!previewBrand?.logoDataUrl}
              paletteReady={logoColours.ready}
              palette={logoColours.palette}
              previewTop={lookTabs}
              previewOverride={webOnly ? <WebPageThumb make={makeWebPreview} version={previewCase} height={300} onOpen={() => setWebPreviewOpen(true)} /> : undefined}
            />
          </StyleFold>

          {/* The older colour, layout and web-page pickers: they apply when no style is chosen ("my own look"). */}
          <FineTune
            simple={simple}
            title={t('exportStyle.fineTune')}
            hint={t('exportStyle.fineTuneHint')}
            testId="fine-tune"
          >
          {(!simple || selectedFormats.includes('pptx') || selectedFormats.includes('pdf') || !selectedFormats.includes('html')) && (
          <Card className="p-4 sm:p-5">
            <SectionTitle title={simple ? pt('Slides · PowerPoint and PDF', 'الشرائح · PowerPoint و PDF') : t('exportPage.deckDesign')} />
            <div className="flex flex-col gap-4">
              {(!simple || !isStyleId(c.output.style)) && (
              <>
              <Field label={t('exportPage.theme')}>
                <div className="grid grid-cols-5 gap-2 sm:grid-cols-6 lg:grid-cols-5">
                  {Object.entries(THEMES).map(([id, th]) => {
                    const locked = !access.allows('theme', id);
                    const label = locked ? `${th.name} — ${lockedLabel}` : th.name;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={locked ? undefined : c.output.theme === id}
                        aria-disabled={locked || undefined}
                        title={label}
                        aria-label={label}
                        onClick={() => !locked && setDesign('theme', id)}
                        className={cx(
                          'relative overflow-hidden rounded-lg border-2 transition-colors duration-150',
                          locked
                            ? 'cursor-not-allowed border-dashed border-line'
                            : c.output.theme === id
                              ? 'border-accent'
                              : 'border-transparent hover:border-line-strong',
                        )}
                      >
                        <span className={cx('grid h-8 w-full grid-cols-4', locked && 'opacity-40')}>
                          <span style={{ background: `#${th.dark}` }} />
                          <span style={{ background: `#${th.accent}` }} />
                          <span style={{ background: `#${th.accent2}` }} />
                          <span style={{ background: `#${th.soft}` }} />
                        </span>
                        {locked && (
                          <span className="absolute inset-0 grid place-items-center text-ink-2">
                            <Lock className="size-4" aria-hidden />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </Field>
              <Field label={t('exportPage.style')} htmlFor="export-design">
                <select id="export-design" value={c.output.design} onChange={(e) => setDesign('design', e.target.value)} className={cx(inputCls, 'h-10')}>
                  {Object.entries(DESIGNS).map(([id, d]) => (
                    <option key={id} value={id} disabled={!access.allows('design', id)}>
                      {optionLabel('design', id, d.name)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('exportPage.transition')} htmlFor="export-transition">
                <select
                  id="export-transition"
                  value={c.output.transition}
                  onChange={(e) => setOutput('transition', e.target.value)}
                  className={cx(inputCls, 'h-10')}
                >
                  {Object.entries(TRANSITIONS).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </Field>
              </>
              )}
              <Field label={t('exportPage.outputLang')}>
                <Segmented
                  value={c.output.lang}
                  onChange={(v) => setOutput('lang', v)}
                  options={[
                    { value: 'en', label: 'English' },
                    { value: 'ar', label: 'العربية' },
                  ]}
                />
              </Field>
              {anyLocked(DECK_KEYS) && <LockedHint text={t('exportPage.lockedDesignsHint')} />}
            </div>
          </Card>
          )}

          {selectedFormats.includes('html') && (
            <Card className="p-4 sm:p-5">
              <SectionTitle title={simple ? pt('Interactive web page', 'صفحة ويب تفاعلية') : t('exportPage.webDesign')} />
              <div className="flex flex-col gap-4">
                <Field label={t('exportPage.webStyle')} htmlFor="export-istyle">
                  <div className="flex items-center gap-2">
                    <span className="flex size-9 shrink-0 overflow-hidden rounded-lg border border-line">
                      <span className="w-1/2" style={{ background: `#${ISTYLES[c.output.istyle]?.bg ?? '000'}` }} />
                      <span className="w-1/2" style={{ background: `#${ISTYLES[c.output.istyle]?.a ?? '000'}` }} />
                    </span>
                    <select
                      id="export-istyle"
                      value={c.output.istyle}
                      onChange={(e) => setDesign('istyle', e.target.value)}
                      className={cx(inputCls, 'h-10 flex-1')}
                    >
                      {Object.entries(ISTYLES).map(([id, s]) => (
                        <option key={id} value={id} disabled={!access.allows('istyle', id)}>
                          {optionLabel('istyle', id, s.name)}
                        </option>
                      ))}
                    </select>
                  </div>
                </Field>
                <Field label={t('exportPage.motion')} htmlFor="export-motion">
                  <select id="export-motion" value={c.output.motion} onChange={(e) => setOutput('motion', e.target.value)} className={cx(inputCls, 'h-10')}>
                    {Object.entries(MOTIONS).map(([id, m]) => (
                      <option key={id} value={id} disabled={!access.allows('motion', id)}>
                        {optionLabel('motion', id, m.name)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('exportPage.font')} htmlFor="export-ifont">
                  <select id="export-ifont" value={c.output.ifont} onChange={(e) => setOutput('ifont', e.target.value)} className={cx(inputCls, 'h-10')}>
                    {Object.entries(FONT_NAMES).map(([id, name]) => (
                      <option key={id} value={id} disabled={!access.allows('ifont', id)}>
                        {optionLabel('ifont', id, name)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('exportPage.arrange')} htmlFor="export-arrange">
                  <select id="export-arrange" value={c.output.arrange} onChange={(e) => setOutput('arrange', e.target.value)} className={cx(inputCls, 'h-10')}>
                    {Object.entries(ARRANGES).map(([id, a]) => (
                      <option key={id} value={id} disabled={!access.allows('arrange', id)}>
                        {optionLabel('arrange', id, a.name)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('exportPage.bg')} htmlFor="export-bgfx">
                  <select id="export-bgfx" value={c.output.bgfx} onChange={(e) => setOutput('bgfx', e.target.value)} className={cx(inputCls, 'h-10')}>
                    {Object.entries(BGFX).map(([id, b]) => (
                      <option key={id} value={id} disabled={!access.allows('bgfx', id)}>
                        {optionLabel('bgfx', id, b.name)}
                      </option>
                    ))}
                  </select>
                </Field>
                {anyLocked(WEB_KEYS) && <LockedHint text={t('exportPage.lockedDesignsHint')} />}
              </div>
            </Card>
          )}
          </FineTune>

          {/* PROTOTYPE (simple screens): the cost and the Generate button stay in view at the bottom of the screen */}
          {simple ? (
            <div className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3" data-generate-bar>
              {sample ? <SampleNote kind="export" /> : <ExportChargeLine plan={exportPlan} checking={checkingCredit} />}
              <Button variant="primary" size="lg" className="h-auto min-h-12 w-full whitespace-normal py-2.5 text-center leading-tight" loading={busy} disabled={guarded} icon={!busy ? <FileDown className="size-5 shrink-0" /> : undefined} onClick={() => void handleGenerate()}>
                {busy ? (stepLabel ?? t('exportPage.generating')) : `${t('exportPage.generate')}: ${selectedFormats.length > 2 ? pt(`${selectedFormats.length} files`, `${selectedFormats.length} ملفات`) : selectedFormats.map((f) => (f === 'html' ? pt('Web page', 'صفحة الويب') : FORMAT_LABEL[f])).join(' + ')}`}
              </Button>
            </div>
          ) : sample ? (
            <SampleNote kind="export" />
          ) : (
            <ExportChargeLine plan={exportPlan} checking={checkingCredit} />
          )}
          {chargeIssue && <ChargeIssueCard issue={chargeIssue} busy={busy} onRetry={() => void handleGenerate()} />}
          <ReuseDialog plan={reuse?.plan ?? null} onChoose={(v) => reuse?.resolve(v)} />
          <SlidePreviewDialog
            open={previewOpen}
            onOpenChange={setPreviewOpen}
            deck={preview.deck}
            status={preview.status}
            retry={preview.retry}
            startEntryId={previewStart}
          />

          {!simple && (
            <Button
              variant="primary"
              size="lg"
              className="w-full"
              loading={busy}
              disabled={guarded}
              icon={!busy ? <FileDown className="size-5" /> : undefined}
              onClick={() => void handleGenerate()}
            >
              {busy ? (stepLabel ?? t('exportPage.generating')) : t('exportPage.generate')}
            </Button>
          )}
          {/* The invite offer sits right under Generate: the moment a dentist is about to use a case. */}
          <div className="flex justify-center empty:hidden">{(!sample || simple) && <InviteChip />}</div>
          {/* This case already has a folder in Google Drive from an earlier save. */}
          {!sample && driveAvailable && (driveFolderLink || driveConnected) && !results && (
            <div className="flex flex-wrap items-center justify-center gap-1 self-center">
              {driveFolderLink && (
                <Button variant="ghost" icon={<FolderOpen className="size-4" aria-hidden />} onClick={() => openDriveFolder(driveFolderLink)}>
                  {t('drive.export.openFolderItem')}
                </Button>
              )}
              {driveConnected && (
                <Button variant="ghost" icon={<Files className="size-4" aria-hidden />} onClick={() => setDriveFilesOpen(true)} data-drive-files-open>
                  {t('drive.files.button')}
                </Button>
              )}
            </div>
          )}
          {!sample && driveAvailable && driveConnected && <DriveFilesDialog caseId={c.id} open={driveFilesOpen} onOpenChange={setDriveFilesOpen} />}

          {makeError && (
            <Card className="border-warn/30 bg-warn-soft p-4" role="alert" data-testid="make-error">
              <div className="flex items-start gap-3">
                <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-bold text-ink">{t('exportDelivery.makeError.title')}</div>
                  <p className="mt-0.5 text-[13.5px] leading-snug text-ink-2">{t(makeError.unreadable && !makeError.charged ? 'photoHealth.exportBlocked' : makeError.charged ? 'exportDelivery.makeError.counted' : 'exportDelivery.makeError.free')}</p>
                  <Button className="mt-3" variant="primary" icon={<RotateCcw className="size-4" aria-hidden />} disabled={busy || guarded} onClick={() => void handleGenerate()}>
                    {t('exportDelivery.makeError.retry')}
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {results && (
            <ExportResults
              c={c}
              files={results}
              drive={sample ? undefined : driveExport}
              onDelivered={markShared}
              restored={restoredFiles}
              stale={resultsStale}
              memoryOnly={keptInMemoryOnly}
              inviteOffer={!sample || simple /* PROTOTYPE: shown in a sample too, so it can be seen */}
              onShareLink={shareOffered ? () => setShareOpen(true) : undefined}
              social={socialOffered ? <SocialPictureCard c={c} sp={sp} photos={photos} onDelivered={markShared} onOpenPhotos={() => nav(`/cases/${c.id}/photos`)} /> : undefined}
              onShareWork={socialOffered ? focusSocialCard : undefined}
            />
          )}
          {sample && results && <SampleNote kind="share" />}
          {stories.length > 0 && <StoryResults stories={stories} onShared={markShared} />}
        </div>
      </div>
      <ShareUpdateBar />
      {simple && selectedFormats.includes('html') && <WebPagePreview open={webPreviewOpen} onClose={() => setWebPreviewOpen(false)} make={makeWebPreview} />}
      {shareOffered && <ShareDialog open={shareOpen} onOpenChange={setShareOpen} c={c} sp={sp} photos={photos} />}
      {/* The case video studio: a film of the case for social media, made on this device (a sample makes it free and marked SAMPLE). */}
      <CaseVideoStudio open={videoOpen} onOpenChange={setVideoOpen} c={c} sp={sp} photos={photos} />
    </div>
  );
}
