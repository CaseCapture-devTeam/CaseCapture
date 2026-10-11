import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Check, Clock, Eye, EyeOff, Info, Link2, LoaderCircle, Lock, Pencil, Power, RotateCcw, ShieldAlert, TriangleAlert, X } from 'lucide-react';
import { cleanWhatsAppNumber, type ListPatientPagesResponse } from '@casecapture/shared';
import { publicOrigin } from '@/app/publicAddress';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { useEditor, useSettings } from '@/app/stores';
import { Button, Input, Segmented, Switch, Textarea, cx } from '@/ui/primitives';
import { Dialog, confirmDialog, toast } from '@/ui/overlays';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { useLeadRoster } from '@/features/team/useLeadRoster';
import { OpenWithPassword } from '@/features/team/OpenWithPassword';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { useSession } from '@/features/auth/session';
import { FullPhotosError } from '@/features/drive/fullPhotos';
import { fullPhotosMessage } from '@/features/drive/photosMessage';
import { blobToDataUrl } from '@/features/photos/service';
import { hasWebCrypto } from '@/features/share/crypto';
import { changeNextVisit } from '@/features/cases/editor/journeyActions';
import { deriveJourney } from '@/features/cases/journey';
import { diagnosisPoints } from '@/features/cases/diagnosisPoints';
import { useNumberingPreference } from '@/features/specialties/widgets/ToothChart';
import { storedSystem } from '@/features/specialties/widgets/teeth/model';
import { toothText } from '@/features/specialties/widgets/teeth/numbering';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { useQuota } from '@/features/sync/useQuota';
import { OutOfCasesCard } from '@/features/cases/editor/ExportCharge';
import { PatientPageError, listPatientPages } from './api';
import { planPageCost } from './cost';
import { PageCostLine, pageCostText } from './PageCostLine';
import { PatientPageTooLargeError, contentFor } from './build';
import { NO_SAY, SAY_MAX, cleanSay, firstNameOf, mapContents, pagePhotoIds, withoutOrphanToothSay, withoutTeeth, type BilingualContent, type PageLang, type PageLine, type PageSay } from './content';
import { usePageBrand, usePatientPageStale, useWording } from './hooks';
import { isLive, parsePatientLink, saysOf } from './model';
import { defaultPhotoIds, hasFacePhoto, homePhotoIds, pairOf, selectablePhotos } from './photos';
import { PatientLinkCard } from './PatientLinkCard';
import { pageWords } from './pageWords';
import { photoPlaces, placesOf } from './photoPlaces';
import { renderPatientPage } from './template';
import { PatientPageChargeError, adoptKnownPage, createOrUpdate, loadPagePhotos, stop } from './service';

/** A checkbox row with a 44px tall tap area. */
function CheckRow({ checked, onChange, children, testId }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; testId?: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer select-none items-center gap-2.5 text-[14px] font-medium text-ink">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} className="size-[18px] shrink-0 rounded accent-[var(--accent)]" />
      <span className="min-w-0">{children}</span>
    </label>
  );
}

const dirOf = (lang: PageLang): 'rtl' | 'ltr' => (lang === 'ar' ? 'rtl' : 'ltr');

/** One line of "What the patient will read": its words (in the page's language and direction), a flag, a pencil, and the editor when it is open. */
function LineRow({
  line,
  lang,
  flagTyped,
  strong,
  note,
  editing,
  onEdit,
  onSave,
  onReset,
  onCancel,
}: {
  line: PageLine;
  lang: PageLang;
  /** A line without a plain-language twin is flagged "Your own words". */
  flagTyped: boolean;
  strong?: boolean;
  note?: string;
  editing: boolean;
  onEdit: () => void;
  onSave: (text: string) => void;
  onReset: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(line.text);
  useEffect(() => {
    if (editing) setDraft(line.text);
    // only when the editor opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (editing) box.current?.focus();
  }, [editing]);

  return (
    <li className="flex flex-col gap-1.5 py-1.5" data-line={line.key} data-source={line.source}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p lang={lang} dir={dirOf(lang)} className={cx('break-words text-[14.5px] leading-snug text-ink', strong && 'font-bold')} data-testid="pp-line-text">
            {line.text || <span className="italic text-ink-3">{t('patientPage.read.noTitle')}</span>}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {note && <span className="text-[12px] font-semibold text-ink-3">{note}</span>}
            {line.source === 'edited' && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11.5px] font-semibold text-accent-text">{t('patientPage.read.edited')}</span>}
            {flagTyped && line.source === 'typed' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2 py-0.5 text-[11.5px] font-semibold text-warn" title={t('patientPage.read.ownHint')} data-testid="pp-own-flag">
                <Info className="size-3" aria-hidden />
                {t('patientPage.read.own')}
              </span>
            )}
          </div>
        </div>
        {!editing && (
          <button
            type="button"
            onClick={onEdit}
            aria-label={`${t('patientPage.read.edit')}: ${line.text}`}
            title={t('patientPage.read.edit')}
            className="-my-1 grid size-11 shrink-0 place-items-center rounded-xl text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/30"
            data-testid="pp-line-edit"
          >
            <Pencil className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {editing && (
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface-2 p-2.5">
          <label className="text-[12px] font-semibold text-ink-3" htmlFor={`pp-edit-${line.key}`}>
            {t('patientPage.read.editing')}
          </label>
          <Textarea
            id={`pp-edit-${line.key}`}
            ref={box}
            value={draft}
            lang={lang}
            dir={dirOf(lang)}
            maxLength={SAY_MAX}
            rows={2}
            className="min-h-16"
            onChange={(e) => setDraft(e.target.value)}
            data-testid="pp-line-input"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="primary" icon={<Check className="size-4" aria-hidden />} onClick={() => onSave(draft)} data-testid="pp-line-save">
              {t('patientPage.read.save')}
            </Button>
            <Button size="sm" variant="ghost" onClick={onCancel}>
              {t('patientPage.read.cancel')}
            </Button>
            {line.source === 'edited' && (
              <Button size="sm" variant="ghost" icon={<RotateCcw className="size-4" aria-hidden />} title={t('patientPage.read.resetHint')} onClick={onReset} data-testid="pp-line-reset">
                {t('patientPage.read.reset')}
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

type Server = ListPatientPagesResponse | null;
type Step = 'photos' | 'building' | 'encrypting' | 'uploading';
type Phase = { kind: 'form' } | { kind: 'busy'; step: Step; progress?: string };
type Problem =
  | { kind: 'limit'; max?: number }
  | { kind: 'too_large' }
  | { kind: 'crypto' }
  | { kind: 'photos'; message: string }
  | { kind: 'failed' }
  /** The first page of a case could not be paid for: no connection, a server problem, or nothing left to pay with (the recharge card). */
  | { kind: 'charge_offline' }
  | { kind: 'charge_error' }
  | { kind: 'blocked'; reason: 'trial_exhausted' | 'limit_reached' };

/** What went wrong, as something the dialog can say. */
function problemOf(e: unknown, t: TFunction, max?: number): Problem {
  if (e instanceof PatientPageChargeError) return e.why === 'offline' ? { kind: 'charge_offline' } : e.why === 'no_allowance' ? { kind: 'blocked', reason: e.reason ?? 'limit_reached' } : { kind: 'charge_error' };
  if (e instanceof PatientPageError) return e.reason === 'limit' ? { kind: 'limit', max } : e.reason === 'too_large' ? { kind: 'too_large' } : { kind: 'failed' };
  if (e instanceof PatientPageTooLargeError) return { kind: 'too_large' };
  if (e instanceof FullPhotosError) return { kind: 'photos', message: fullPhotosMessage(e, t) };
  if (e instanceof PicturesUnreadableError) return { kind: 'photos', message: t('photoHealth.shareBlocked') };
  if ((e as Error)?.message === 'web_crypto_missing') return { kind: 'crypto' };
  return { kind: 'failed' };
}

/**
 * "Patient page": the dentist chooses what the patient sees (name, photos, next visit, and the exact words in each language), the DEVICE builds the page
 * and locks it with the case's own key, and only the locked page goes to the server. The page carries English and Arabic and the PATIENT switches between them;
 * the dentist only picks which language's words he is reading and rewording in "What the patient will read" (a view, not a setting of the page). The link (key after the `#`) is kept inside the case, so any of
 * the dentist's devices can update the same link after each visit.
 */
export function PatientPageDialog({ open, onOpenChange, c, sp, photos }: { open: boolean; onOpenChange: (open: boolean) => void; c: CaseRecord; sp: Specialty; photos: PhotoRecord[] }) {
  const { t, i18n } = useTranslation();
  const online = useSession((s) => s.online);
  const brand = usePageBrand();
  const page = c.patientPage;
  const word = useWording(c, open);

  // Which language's words the list shows and edits. A view only: it is not saved and the page has no language of its own.
  const [reviewLang, setReviewLang] = useState<PageLang>('en');
  const [showName, setShowName] = useState(false);
  const [showTeeth, setShowTeeth] = useState(true);
  const [showSpecialists, setShowSpecialists] = useState(false);
  // "Show the treatment team": off unless the dentist turned it on for this page (the files carry the team by default; the patient's page does not).
  const [showTeam, setShowTeam] = useState(false);
  const roster = useLeadRoster(c.team);
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const [say, setSay] = useState<PageSay>(NO_SAY);
  const [consent, setConsent] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [preview, setPreview] = useState<{ status: 'building' } | { status: 'ready'; html: string } | { status: 'error' }>({ status: 'building' });
  const [server, setServer] = useState<Server>(null);
  const [numberDraft, setNumberDraft] = useState('');
  const [dropped, setDropped] = useState(0);
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const [problem, setProblem] = useState<Problem | null>(null);
  const [done, setDone] = useState<{ created: boolean; linkChanged: boolean } | null>(null);
  // The case has a page this device cannot open the key of (made on another device): the password prompt and the paste field are shown.
  const [locked, setLocked] = useState(false);
  // Bumped when a page made on another device was brought here, so the form starts from it.
  const [adoptTick, setAdoptTick] = useState(0);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState<'invalid' | 'notYours' | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const offered = useMemo(() => selectablePhotos(c, photos), [c, photos]);
  const pair = useMemo(() => pairOf(c, sp, offered), [c, sp, offered]);
  // The photos the dentist put on steps are listed under their step ("By step"); the others stay in the first list.
  const byStep = useMemo(() => {
    const view = deriveJourney(c, sp, { untitled: (n) => t('journey.untitled', { n }), photoIds: new Set(offered.map((p) => p.id)) });
    const rec = new Map(offered.map((p) => [p.id, p]));
    return view.stages.flatMap((st) =>
      st.steps
        .filter((x) => x.photos.length > 0)
        .map((x) => ({ key: `${st.id}|${x.key}`, title: `${st.title} › ${x.text}`, photos: x.photos.flatMap((ph) => (rec.has(ph.id) ? [{ rec: rec.get(ph.id)!, role: ph.role }] : [])) })),
    );
  }, [c, sp, offered, t]);
  const onSteps = useMemo(() => new Set(byStep.flatMap((g) => g.photos.map((x) => x.rec.id))), [byStep]);
  // The photos the dentist linked to a finding of the diagnosis ("Caries · deep: 47") and that have no other place in the list: they are listed under their finding ("By finding").
  // None is ticked at first; the page shows a ticked one in the story of its finding. The cover and the before / after pair stay in the first list.
  const [numbering] = useNumberingPreference();
  const system = storedSystem(c.widgets?.teeth) ?? numbering;
  const byFinding = useMemo(() => {
    if (!c.pointPhotos) return [];
    const rec = new Map(offered.map((p) => [p.id, p]));
    const home = homePhotoIds(c, sp, photos);
    const seen = new Set<string>();
    const out: Array<{ key: string; title: string; photos: Array<{ rec: PhotoRecord; tooth?: string }> }> = [];
    for (const point of diagnosisPoints(c, sp, treeFor(c), undefined, { photoIds: new Set(rec.keys()) })) {
      const list = point.photos.flatMap((x) => {
        if (seen.has(x.id) || onSteps.has(x.id) || home.has(x.id) || !rec.has(x.id)) return [];
        seen.add(x.id);
        // The tooth a photo was taken for is said when the finding's own words do not already name that one tooth.
        return [{ rec: rec.get(x.id)!, ...(x.t && !(point.teeth.length === 1 && point.teeth[0] === x.t) ? { tooth: x.t } : {}) }];
      });
      if (list.length) out.push({ key: point.key, title: point.text, photos: list });
    }
    return out;
  }, [c, sp, photos, offered, onSteps]);
  const onFindings = useMemo(() => new Set(byFinding.flatMap((g) => g.photos.map((x) => x.rec.id))), [byFinding]);
  const coverId = useMemo(() => (c.heroId && offered.some((p) => p.id === c.heroId) ? c.heroId : offered.find((p) => p.cover)?.id ?? null), [c.heroId, offered]);

  // Every time the dialog opens: start from the page's own settings, or from the suggestions for a new page.
  useEffect(() => {
    if (!open) return;
    const p = c.patientPage;
    const exist = new Set(photos.map((x) => x.id));
    setReviewLang('en');
    setShowName(p?.showName ?? false);
    setShowTeeth(p?.teeth !== false);
    setShowSpecialists(p?.specialists === true);
    setShowTeam(p?.team === true);
    setPhotoIds(p ? p.photoIds.filter((id) => exist.has(id)) : defaultPhotoIds(c, sp, photos));
    setSay(p ? saysOf(p) : NO_SAY);
    setConsent(false);
    setEditing(null);
    setPreviewOpen(false);
    setDropped(0);
    setNumberDraft('');
    setPhase({ kind: 'form' });
    setProblem(null);
    setDone(null);
    setLocked(false);
    setPasteOpen(false);
    setPasteText('');
    setPasteError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, c.id]);

  // Opening the dialog (online): the server may know a page for this case that this device does not (made on another device). Its link is brought here at once (the key comes out of the
  // locked box), so the dialog shows the SAME link instead of offering to make another. A page whose key cannot be opened here shows the password prompt.
  const askKnownPage = async () => {
    const r = await adoptKnownPage(useEditor.getState().c?.id === c.id ? useEditor.getState().c! : c);
    if (!alive.current) return;
    setLocked(r === 'locked');
    if (r === 'adopted') setAdoptTick((n) => n + 1);
  };
  useEffect(() => {
    if (!open || !online) return;
    void askKnownPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, online, c.id]);
  // …and the form starts from the page that arrived. A page that was only heard of (no choices of this device) starts from the suggestions for the photos.
  useEffect(() => {
    if (!adoptTick) return;
    const p = useEditor.getState().c?.patientPage ?? c.patientPage;
    if (!p) return;
    const exist = new Set(photos.map((x) => x.id));
    setShowName(p.showName);
    setShowTeeth(p.teeth !== false);
    setShowSpecialists(p.specialists === true);
    setShowTeam(p.team === true);
    setPhotoIds(p.hash === '' && p.photoIds.length === 0 ? defaultPhotoIds(c, sp, photos) : p.photoIds.filter((id) => exist.has(id)));
    setSay(saysOf(p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adoptTick]);

  // What the server knows about the page: when it works until, how often it was opened. Without it (offline) the page is shown from what this device knows.
  const pageId = page?.id;
  const pageAt = page?.updatedAt;
  useEffect(() => {
    if (!open || !pageId || !online) {
      setServer(null);
      return;
    }
    let live = true;
    listPatientPages().then(
      (r) => live && setServer(r),
      () => live && setServer(null),
    );
    return () => {
      live = false;
    };
  }, [open, pageId, pageAt, online]);

  const item = page && server ? server.items.find((x) => x.id === page.id) ?? null : null;
  // Switched off by the dentist: the link stays (and is shown), the primary button switches it on. Gone = past its 90 days, or the server no longer lists it: the same Update brings it back.
  const off = !!page && page.stoppedAt !== undefined;
  const gone = !!page && !off && (!isLive(page) || (!!server && !item));

  // The page as it would be with its teeth section and the specialists' names; "Show the mouth map" off simply leaves the section out of it (same as asking
  // for a page without it), and "Show the specialists' names" off takes each stage's owner off it (what `showSpecialists` false gives).
  const full: BilingualContent | null = useMemo(
    () => (word.status === 'ready' ? contentFor(c, sp, word.wording, { photoIds, showName, say, showSpecialists: true, showTeam: true, roster }, photos, brand) : null),
    [word.status, word.wording, c, sp, photoIds, showName, say, photos, brand, roster],
  );
  const teethAvailable = !!full?.en.teeth;
  // The switch is only worth showing when a stage of the page has a colleague's name to show.
  const specialistsAvailable = !!full?.en.stages.some((s) => !!s.owner);
  // …and the team switch only when the shared case has a colleague.
  const teamAvailable = !!full?.en.team?.length;
  // Where each photo WOULD show on the page, whichever are ticked: read from the page's own content with every photo ticked (the rules of placement are the ones that build the page;
  // they never depend on which other photos are ticked), with the mouth map switched as the dentist has it. The page's own words it quotes (its section names, a step) are in the
  // language of this dialog, so the sentence reads in one language.
  const noteLang: PageLang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const places = useMemo(() => {
    if (word.status !== 'ready') return null;
    const built = contentFor(c, sp, word.wording, { photoIds: offered.map((p) => p.id), showName: false, say, ...(teethAvailable && !showTeeth ? { teeth: false as const } : {}) }, photos, brand);
    return photoPlaces(built[noteLang]);
  }, [word.status, word.wording, c, sp, offered, say, teethAvailable, showTeeth, photos, brand, noteLang]);
  const content: BilingualContent | null = useMemo(() => {
    if (!full) return full;
    return mapContents(full, (x) => {
      let out = x;
      if (!showTeeth && out.teeth) out = withoutTeeth(out);
      if (!showSpecialists && specialistsAvailable) out = { ...out, stages: out.stages.map((s) => (s.owner ? { ...s, owner: null } : s)) };
      if (!showTeam && out.team) {
        const { team: _off, ...rest } = out;
        out = rest;
      }
      return out;
    });
  }, [full, showTeeth, showSpecialists, specialistsAvailable, showTeam]);
  // The words the list shows: the language being reviewed (both languages have the same lines).
  const reviewed = content ? content[reviewLang] : null;
  const teethLines = reviewed?.teeth ? reviewed.teeth.items.reduce((n, t) => n + t.found.length + t.plan.length, 0) + (reviewed.teeth.groups ?? []).reduce((n, g) => n + 1 + g.found.length + g.plan.length, 0) : 0;
  const lineCount = reviewed ? reviewed.found.length + teethLines + reviewed.stages.reduce((n, s) => n + s.steps.length, 0) : 0;

  // What the first page of this case will cost (nothing is said once it is paid for). The server has the last word; this is the forecast the dentist sees before tapping.
  const { claims, pending } = useQuota();
  const cost = useMemo(() => planPageCost(claims, c, pending, Date.now()), [claims, c, pending]);
  const mustPay = !page && cost.kind !== 'paid';
  const faceTicked = hasFacePhoto(photoIds, sp, photos);
  const busy = phase.kind === 'busy';
  const canRun = online && !busy && word.status === 'ready' && (!faceTicked || consent) && !(mustPay && cost.kind === 'blocked');
  const stale = usePatientPageStale();

  /* ------------------------------ the preview ------------------------------ */

  const thumbs = useRef(new Map<string, string>());
  useEffect(() => {
    if (!previewOpen || !content) return;
    let live = true;
    setPreview({ status: 'building' });
    (async () => {
      const images: Record<string, string> = {};
      // Every picture the page shows: the first block's, the ones under steps and the ones in a tooth's panel.
      for (const id of pagePhotoIds(content.en)) {
        const rec = photos.find((x) => x.id === id);
        if (!rec) continue;
        if (!thumbs.current.has(id)) thumbs.current.set(id, await blobToDataUrl(rec.thumb));
        images[id] = thumbs.current.get(id)!;
      }
      return renderPatientPage(content, images, { origin: publicOrigin() });
    })().then(
      (html) => live && setPreview({ status: 'ready', html }),
      () => live && setPreview({ status: 'error' }),
    );
    return () => {
      live = false;
    };
  }, [previewOpen, content, photos]);

  /* ------------------------------ doing things ------------------------------ */

  const togglePhoto = (id: string) => {
    setPhotoIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    setConsent(false);
  };

  // An edit belongs to the language being reviewed: a line reworded in Arabic stays as it was in English.
  const saveLine = (line: PageLine, text: string) => {
    const own = cleanSay(text);
    const lang = reviewLang;
    setSay((cur) => {
      const mine = { ...cur[lang] };
      // Words equal to the automatic ones are no edit at all.
      if (!own || own === line.auto) delete mine[line.key];
      else mine[line.key] = own;
      return { ...cur, [lang]: mine };
    });
    setEditing(null);
  };
  const resetLine = (line: PageLine) => {
    const lang = reviewLang;
    setSay((cur) => {
      const mine = { ...cur[lang] };
      delete mine[line.key];
      return { ...cur, [lang]: mine };
    });
    setEditing(null);
  };
  const chooseReviewLang = (v: PageLang) => {
    setReviewLang(v);
    setEditing(null);
  };

  const go = async (extra: { newLink?: true; adopt?: { id: string; key: string } } = {}) => {
    if (!canRun) return;
    const live = useEditor.getState().c ?? c;
    const hadPage = !!live.patientPage;
    const wasOff = live.patientPage?.stoppedAt !== undefined;
    setProblem(null);
    setPasteError(null);
    setDone(null);
    setPhase({ kind: 'busy', step: 'photos' });
    try {
      if (!hasWebCrypto()) throw new Error('web_crypto_missing');
      const all = await loadPagePhotos(live.id, photoIds, (n, total) => alive.current && setPhase({ kind: 'busy', step: 'photos', progress: `${Math.min(n + 1, total)} / ${total}` }));
      const r = await createOrUpdate(useEditor.getState().c ?? live, { photoIds, showName, say: full ? withoutOrphanToothSay(say, full) : say, ...(teethAvailable && !showTeeth ? { teeth: false as const } : {}), ...(specialistsAvailable && showSpecialists ? { showSpecialists: true } : {}), ...(teamAvailable && showTeam ? { showTeam: true, roster } : {}), ...extra, photos: all, onStep: (step) => alive.current && setPhase({ kind: 'busy', step }) });
      if (extra.adopt) toast(t('patientPage.useLink.done'), { tone: 'ok' });
      else if (hadPage && !r.linkChanged) toast(t(wasOff ? 'patientPage.switchedOn' : 'patientPage.updatedToast'), { tone: 'ok' });
      else if (!alive.current) toast(t('patientPage.ready'), { tone: 'ok' });
      if (!alive.current) return;
      setPhase({ kind: 'form' });
      setLocked(false);
      if (extra.adopt) {
        setPasteOpen(false);
        setPasteText('');
      } else {
        setDone({ created: !hadPage || r.linkChanged, linkChanged: r.linkChanged });
      }
      setDropped(r.droppedPhotos);
      setConsent(false);
    } catch (e) {
      const max = e instanceof PatientPageError && e.reason === 'limit' ? (await listPatientPages().catch(() => null))?.max : undefined;
      if (!alive.current) return;
      setPhase({ kind: 'form' });
      if (e instanceof PatientPageError && e.reason === 'elsewhere') {
        // The case's page was made on another device and its key cannot be opened here: nothing was changed. The prompt shows how to bring the link here.
        setLocked(true);
        return;
      }
      if (extra.adopt && e instanceof PatientPageError && e.reason === 'gone') {
        setPasteError('notYours');
        return;
      }
      setProblem(problemOf(e, t, max));
    }
  };

  const stopPage = async () => {
    if (!page) return;
    const ok = await confirmDialog({ title: t('patientPage.stop.title'), body: t('patientPage.stop.body'), confirmLabel: t('patientPage.stop.confirm'), danger: true });
    if (!ok) return;
    try {
      await stop(c);
      toast(t('patientPage.stop.done'), { tone: 'ok' });
      setDone(null);
      setProblem(null);
    } catch {
      toast(t('patientPage.stop.failed'), { tone: 'error' });
    }
  };

  // A link that reached the wrong person: a new page and key replace the old ones, which stop working for good.
  const changeLink = async () => {
    const ok = await confirmDialog({ title: t('patientPage.changeLink.title'), body: t('patientPage.changeLink.body'), confirmLabel: t('patientPage.changeLink.confirm'), danger: true });
    if (ok) await go({ newLink: true });
  };

  // The link the patient already has (sent from another app, or before this device knew the page): the pasted page becomes the case's page.
  const takePastedLink = async () => {
    const found = parsePatientLink(pasteText);
    if (!found) {
      setPasteError('invalid');
      return;
    }
    await go({ adopt: found });
  };

  const saveNumber = () => {
    const clean = cleanWhatsAppNumber(numberDraft);
    useSettings.getState().patch({ clinicWhatsApp: clean });
    setNumberDraft('');
    toast(t('patientPage.whatsapp.saved'), { tone: 'ok' });
  };
  const savedNumber = useSettings((s) => s.clinicWhatsApp);

  /* ------------------------------ pieces ------------------------------ */

  const problemText = (p: Problem): string => {
    switch (p.kind) {
      case 'limit':
        return p.max ? t('patientPage.error.limit', { count: p.max }) : t('patientPage.error.limitUnknown');
      case 'too_large':
        return t('patientPage.error.tooLarge');
      case 'crypto':
        return t('patientPage.error.crypto');
      case 'photos':
        return p.message;
      case 'charge_offline':
        return t('patientPage.cost.offlineBlock');
      case 'charge_error':
        return t('patientPage.cost.errorBlock');
      default:
        return t('patientPage.error.failed');
    }
  };

  const statusBoxes = (
    <>
      {locked && (
        <div role="alert" className="flex flex-col gap-2 rounded-xl border border-warn/30 bg-warn-soft p-3" data-testid="pp-elsewhere">
          <div className="flex items-center gap-2 text-[14px] font-bold text-ink">
            <TriangleAlert className="size-4 shrink-0 text-warn" aria-hidden />
            {t('patientPage.elsewhere.title')}
          </div>
          <p className="text-[13.5px] leading-snug text-ink-2">{t('patientPage.elsewhere.body')}</p>
          <OpenWithPassword leadName="" acceptedText={t('patientPage.elsewhere.opened')} onOpened={() => void askKnownPage()} />
        </div>
      )}
      {page && off && (
        <div role="status" className="flex flex-col gap-1 rounded-xl border border-warn/30 bg-warn-soft p-3" data-testid="pp-off">
          <div className="flex items-center gap-2 text-[14px] font-bold text-ink">
            <Power className="size-4 shrink-0 text-warn" aria-hidden />
            {t('patientPage.off.title')}
          </div>
          <p className="text-[13.5px] leading-snug text-ink-2">{t('patientPage.off.body')}</p>
        </div>
      )}
      {page && gone && (
        <div role="status" className="flex flex-col gap-1 rounded-xl border border-warn/30 bg-warn-soft p-3" data-testid="pp-gone">
          <div className="flex items-center gap-2 text-[14px] font-bold text-ink">
            <TriangleAlert className="size-4 shrink-0 text-warn" aria-hidden />
            {t('patientPage.gone.title')}
          </div>
          <p className="text-[13.5px] leading-snug text-ink-2">{t('patientPage.gone.body')}</p>
        </div>
      )}
      {page && !off && !gone && stale && (
        <div role="status" className="flex flex-col gap-1 rounded-xl border border-accent/30 bg-accent-soft/50 p-3" data-testid="pp-changes">
          <div className="text-[14px] font-bold text-ink">{t('patientPage.changes.title')}</div>
          <p className="text-[13.5px] leading-snug text-ink-2">{t('patientPage.changes.body')}</p>
        </div>
      )}
    </>
  );

  const groupTitle = (id: 'found' | 'teeth' | 'journey') => <h4 className="mt-3 text-[13px] font-bold uppercase tracking-wide text-ink-3 first:mt-0">{t(`patientPage.read.${id}`)}</h4>;
  const rowProps = (line: PageLine) => ({
    line,
    lang: reviewLang,
    editing: editing === line.key,
    onEdit: () => setEditing(line.key),
    onSave: (text: string) => saveLine(line, text),
    onReset: () => resetLine(line),
    onCancel: () => setEditing(null),
  });

  const readList = (
    <section className="flex flex-col gap-2" aria-labelledby="pp-read-title" data-testid="pp-read">
      <div>
        <h3 id="pp-read-title" className="text-[15px] font-bold text-ink">
          {t('patientPage.read.title')}
        </h3>
        <p className="text-[12.5px] leading-snug text-ink-3">{t('patientPage.read.hint')}</p>
      </div>
      <div role="group" aria-labelledby="pp-review-label" className="flex flex-wrap items-center gap-2" data-testid="pp-review-lang">
        <span id="pp-review-label" className="text-[13px] font-semibold text-ink-2">
          {t('patientPage.read.showIn')}
        </span>
        <Segmented
          value={reviewLang}
          onChange={chooseReviewLang}
          size="lg"
          options={[
            { value: 'en', label: <span lang="en">English</span> },
            { value: 'ar', label: <span lang="ar">العربية</span> },
          ]}
        />
      </div>
      {word.status === 'loading' || word.status === 'idle' ? (
        <p className="flex items-center gap-2 text-[13px] text-ink-3" role="status">
          <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          {t('patientPage.read.loading')}
        </p>
      ) : word.status === 'error' ? (
        <div role="alert" className="flex flex-col items-start gap-2 text-[13.5px] text-ink-2">
          {t('patientPage.read.failed')}
          <Button size="sm" onClick={word.retry}>
            {t('patientPage.read.retry')}
          </Button>
        </div>
      ) : reviewed && lineCount === 0 ? (
        <p className="text-[13.5px] text-ink-3">{t('patientPage.read.empty')}</p>
      ) : (
        reviewed && (
          <div className="flex flex-col rounded-xl border border-line p-3" data-review-lang={reviewLang}>
            {reviewed.found.length > 0 && (
              <>
                {groupTitle('found')}
                <ul>
                  {reviewed.found.map((l) => (
                    <LineRow key={l.key} {...rowProps(l)} flagTyped />
                  ))}
                </ul>
              </>
            )}
            {reviewed.teeth && (reviewed.teeth.items.length > 0 || (reviewed.teeth.groups?.length ?? 0) > 0) && (
              <>
                {groupTitle('teeth')}
                {(reviewed.teeth.groups ?? []).map((g) => (
                  <ul key={g.id} className="mb-1" data-group={g.id}>
                    <LineRow {...rowProps(g.name)} flagTyped strong note={t('patientPage.read.group')} />
                    {[...g.found, ...g.plan].map((l) => (
                      <li key={l.key} className="ms-4 list-none">
                        <ul>
                          <LineRow {...rowProps(l)} flagTyped note={t(l.key.includes(':f:') ? 'patientPage.read.toothFound' : 'patientPage.read.toothPlan')} />
                        </ul>
                      </li>
                    ))}
                  </ul>
                ))}
                {reviewed.teeth.items.map((tooth) => (
                  <ul key={tooth.fdi} className="mb-1" data-tooth={tooth.fdi}>
                    <li className="py-1.5">
                      <p lang={reviewLang} dir={dirOf(reviewLang)} className="text-[14.5px] font-bold leading-snug text-ink" data-testid="pp-tooth-title">
                        <bdi>{t('patientPage.read.tooth', { label: tooth.label, name: tooth.name })}</bdi>
                      </p>
                    </li>
                    {[...tooth.found, ...tooth.plan].map((l) => (
                      <li key={l.key} className="ms-4 list-none">
                        <ul>
                          <LineRow {...rowProps(l)} flagTyped note={t(l.key.includes(':f:') ? 'patientPage.read.toothFound' : 'patientPage.read.toothPlan')} />
                        </ul>
                      </li>
                    ))}
                  </ul>
                ))}
              </>
            )}
            {reviewed.stages.length > 0 && (
              <>
                {groupTitle('journey')}
                {reviewed.stages.map((s) => (
                  <ul key={s.id} className="mb-1">
                    <LineRow {...rowProps(s.title)} flagTyped strong note={s.owner ?? undefined} />
                    {s.steps.map((l) => (
                      <li key={l.key} className="ms-4 list-none">
                        <ul>
                          <LineRow {...rowProps(l)} flagTyped note={t(`patientPage.read.step.${l.status}`)} />
                        </ul>
                      </li>
                    ))}
                  </ul>
                ))}
              </>
            )}
          </div>
        )
      )}
    </section>
  );

  /** A short line saying where the photos of one group will show on the page (it follows the placement rules of the page, see `photoPlaces`). Nothing until the page's words are loaded. */
  const whereNote = (ids: readonly string[], testId: string) => {
    if (!places) return null;
    const words = pageWords(noteLang);
    const list = placesOf(places, ids);
    const sentences: string[] = [];
    const wheres: string[] = [];
    for (const p of list) {
      if (p.kind === 'situation') sentences.push(t('patientPage.photos.where.situation', { section: words.situation }));
      else if (p.kind === 'step') sentences.push(t(p.folded ? 'patientPage.photos.where.stepFolded' : 'patientPage.photos.where.step', { step: p.step }));
      else if (p.kind === 'found') sentences.push(t('patientPage.photos.where.found', { section: words.found }));
      else wheres.push(p.kind === 'tooth' ? t('patientPage.photos.tooth', { n: p.label }) : `“${p.name}”`);
    }
    if (wheres.length) sentences.push(t('patientPage.photos.where.finding', { section: words.found, where: new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(wheres) }));
    if (!sentences.length) return null;
    return (
      <p className="mt-1.5 text-[12.5px] leading-snug text-ink-3" data-testid={testId}>
        {sentences.join(' ')}
      </p>
    );
  };

  /** One photo of the list: a tap ticks it. `role` is what the photo shows on its step, when it is on one. */
  const photoTile = (p: PhotoRecord, i: number, role?: 'before' | 'during' | 'after', tooth?: string) => {
    const on = photoIds.includes(p.id);
    const tags = [
      p.id === coverId && t('patientPage.photos.cover'),
      (p.id === pair.before || role === 'before') && t('patientPage.photos.before'),
      (p.id === pair.after || role === 'after') && t('patientPage.photos.after'),
      role === 'during' && t('patientPage.photos.during'),
      tooth && t('patientPage.photos.tooth', { n: toothText(tooth, system) }),
    ].filter(Boolean) as string[];
    const face = hasFacePhoto([p.id], sp, photos);
    return (
      <li key={p.id}>
        <button
          type="button"
          aria-pressed={on}
          aria-label={[t('patientPage.photos.pick', { n: i + 1 }), ...tags, face ? t('patientPage.photos.face') : ''].filter(Boolean).join(', ')}
          onClick={() => togglePhoto(p.id)}
          data-photo-id={p.id}
          className={cx(
            'relative block aspect-square min-h-11 w-full overflow-hidden rounded-xl border-2 bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/30',
            on ? 'border-accent' : 'border-line',
          )}
        >
          <img data-patient-photo src={thumbUrl(p)} alt="" className={cx('size-full object-cover', !on && 'opacity-60')} />
          {on && (
            <span className="absolute end-1 top-1 grid size-6 place-items-center rounded-full bg-accent text-on-accent shadow-sm">
              <Check className="size-3.5" aria-hidden />
            </span>
          )}
          {tags.length > 0 && <span className="absolute inset-x-0 bottom-0 truncate bg-surface/90 px-1 py-0.5 text-center text-[11px] font-semibold text-ink-2">{tags.join(' · ')}</span>}
        </button>
      </li>
    );
  };

  const photoPicker = (
    <section className="flex flex-col gap-2" aria-labelledby="pp-photos-title">
      <div>
        <h3 id="pp-photos-title" className="text-[15px] font-bold text-ink">
          {t('patientPage.photos.title')}
        </h3>
        <p className="text-[12.5px] leading-snug text-ink-3">{t('patientPage.photos.hint')}</p>
      </div>
      {offered.length === 0 ? (
        <p className="text-[13.5px] text-ink-3">{t('patientPage.photos.none')}</p>
      ) : (
        <>
          {offered.some((p) => !onSteps.has(p.id) && !onFindings.has(p.id)) && (
            <div>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2" data-testid="pp-photos">
                {offered.map((p, i) => (onSteps.has(p.id) || onFindings.has(p.id) ? null : photoTile(p, i)))}
              </ul>
              {whereNote(
                offered.filter((p) => !onSteps.has(p.id) && !onFindings.has(p.id)).map((p) => p.id),
                'pp-where-first',
              )}
            </div>
          )}
          {byStep.length > 0 && (
            <div className="mt-1 flex flex-col gap-3" data-testid="pp-photos-by-step">
              <div>
                <h4 className="text-[14px] font-bold text-ink">{t('patientPage.photos.byStep')}</h4>
                <p className="text-[12.5px] leading-snug text-ink-3">{t('patientPage.photos.byStepHint')}</p>
              </div>
              {byStep.map((g) => (
                <div key={g.key} data-step-group={g.key}>
                  <h5 className="mb-1.5 truncate text-[13px] font-semibold text-ink-2" dir="auto" title={g.title}>
                    {g.title}
                  </h5>
                  <ul className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2">{g.photos.map((x) => photoTile(x.rec, offered.indexOf(x.rec), x.role))}</ul>
                  {whereNote(
                    g.photos.map((x) => x.rec.id),
                    'pp-where',
                  )}
                </div>
              ))}
            </div>
          )}
          {byFinding.length > 0 && (
            <div className="mt-1 flex flex-col gap-3" data-testid="pp-photos-by-finding">
              <div>
                <h4 className="text-[14px] font-bold text-ink">{t('patientPage.photos.byFinding')}</h4>
                <p className="text-[12.5px] leading-snug text-ink-3">{t('patientPage.photos.byFindingHint')}</p>
              </div>
              {byFinding.map((g) => (
                <div key={g.key} data-finding-group={g.key}>
                  <h5 className="mb-1.5 truncate text-[13px] font-semibold text-ink-2" dir="auto" title={g.title}>
                    {g.title}
                  </h5>
                  <ul className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2">{g.photos.map((x) => photoTile(x.rec, offered.indexOf(x.rec), undefined, x.tooth))}</ul>
                  {whereNote(
                    g.photos.map((x) => x.rec.id),
                    'pp-where',
                  )}
                </div>
              ))}
            </div>
          )}
          <p className="text-[12.5px] font-semibold text-ink-2" aria-live="polite" data-testid="pp-photo-count">
            {t('patientPage.photos.selected', { count: photoIds.length })}
          </p>
        </>
      )}
    </section>
  );

  // Two quiet actions about the link itself: a new link on purpose (it reached the wrong person), and "the patient already has this link" (pasted).
  const linkBusy = busy || !online;
  const showPaste = pasteOpen || locked;
  const linkTools = (
    <div className="flex flex-col gap-1" data-testid="pp-link-tools">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
        {page && (
          <Button variant="ghost" size="sm" icon={<RotateCcw className="size-4" aria-hidden />} disabled={linkBusy || !canRun} onClick={() => void changeLink()} data-testid="pp-change-link">
            {t('patientPage.changeLink.button')}
          </Button>
        )}
        {!locked && (
          <Button variant="ghost" size="sm" icon={<Link2 className="size-4" aria-hidden />} aria-expanded={pasteOpen} disabled={busy} onClick={() => setPasteOpen((v) => !v)} data-testid="pp-use-link">
            {t('patientPage.useLink.button')}
          </Button>
        )}
      </div>
      {showPaste && (
        <form
          className="flex flex-col gap-1.5 rounded-xl border border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void takePastedLink();
          }}
          data-testid="pp-paste"
        >
          <label htmlFor="pp-paste-link" className="text-[13px] font-semibold text-ink-2">
            {t('patientPage.useLink.label')}
          </label>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <Input
                id="pp-paste-link"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                inputMode="url"
                value={pasteText}
                aria-invalid={pasteError ? true : undefined}
                aria-describedby={pasteError ? 'pp-paste-error' : undefined}
                onChange={(e) => {
                  setPasteText(e.target.value);
                  setPasteError(null);
                }}
              />
            </div>
            <Button type="submit" size="md" loading={busy} disabled={linkBusy || !canRun || !pasteText.trim()} data-testid="pp-paste-use">
              {t('patientPage.useLink.use')}
            </Button>
          </div>
          {pasteError && (
            <p id="pp-paste-error" role="alert" className="text-[13px] leading-snug text-danger" data-testid="pp-paste-error">
              {t(pasteError === 'invalid' ? 'patientPage.useLink.invalid' : 'patientPage.useLink.notYours')}
            </p>
          )}
        </form>
      )}
    </div>
  );

  const form = (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-4" aria-label={t('patientPage.settings')}>
        <div className="flex flex-col gap-1">
          <Switch id="pp-show-name" checked={showName} onChange={setShowName} label={t('patientPage.showName')} disabled={busy} />
          <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('patientPage.showNameHint')}</p>
        </div>
        {teethAvailable && (
          <div className="flex flex-col gap-1">
            <Switch id="pp-show-teeth" checked={showTeeth} onChange={setShowTeeth} label={t('patientPage.showTeeth')} disabled={busy} />
            <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('patientPage.showTeethHint')}</p>
          </div>
        )}
        {specialistsAvailable && (
          <div className="flex flex-col gap-1">
            <Switch id="pp-show-specialists" checked={showSpecialists} onChange={setShowSpecialists} label={t('patientPage.showSpecialists')} disabled={busy} />
            <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('patientPage.showSpecialistsHint')}</p>
          </div>
        )}
        {teamAvailable && (
          <div className="flex flex-col gap-1">
            <Switch id="pp-show-team" checked={showTeam} onChange={setShowTeam} label={t('patientPage.showTeam')} disabled={busy} />
            <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('patientPage.showTeamHint')}</p>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <label htmlFor="pp-next-visit" className="text-[13px] font-semibold text-ink-2">
            {t('patientPage.nextVisit')}
          </label>
          <div className="flex items-center gap-2">
            <div className="w-48">
              <Input id="pp-next-visit" type="date" value={c.journey?.nextVisit ?? ''} onChange={(e) => changeNextVisit(e.target.value || null)} />
            </div>
            {c.journey?.nextVisit && (
              <Button variant="ghost" size="sm" icon={<X className="size-4" aria-hidden />} onClick={() => changeNextVisit(null)}>
                {t('patientPage.nextVisitClear')}
              </Button>
            )}
          </div>
          <p className="text-[12.5px] leading-snug text-ink-3">{t('patientPage.nextVisitHint')}</p>
        </div>
        <div className="flex flex-col gap-1" data-testid="pp-whatsapp-field">
          <label htmlFor="pp-whatsapp" className="text-[13px] font-semibold text-ink-2">
            {t('patientPage.whatsapp.label')}
          </label>
          {savedNumber ? (
            <p dir="ltr" className="text-start text-[14px] font-semibold text-ink" data-testid="pp-whatsapp-saved">
              {savedNumber}
            </p>
          ) : null}
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <Input id="pp-whatsapp" type="tel" inputMode="tel" dir="ltr" autoComplete="off" value={numberDraft} placeholder={savedNumber || t('patientPage.whatsapp.ph')} onChange={(e) => setNumberDraft(e.target.value)} />
            </div>
            <Button size="md" disabled={!cleanWhatsAppNumber(numberDraft)} onClick={saveNumber}>
              {t('patientPage.whatsapp.save')}
            </Button>
          </div>
          <p className="text-[12.5px] leading-snug text-ink-3">{savedNumber ? t('patientPage.whatsapp.hint') : `${t('patientPage.whatsapp.hint')} ${t('patientPage.whatsapp.missing')}`}</p>
        </div>
      </section>

      {photoPicker}

      {faceTicked && (
        <div className="rounded-xl border border-warn/30 bg-warn-soft p-3" data-testid="pp-consent">
          <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink-2">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            {t('exportStyle.consentBody')}
          </p>
          <CheckRow checked={consent} onChange={setConsent} testId="pp-consent-check">
            {t('exportStyle.consentContinue')}
          </CheckRow>
        </div>
      )}

      {readList}

      <div className="flex flex-col gap-2">
        <div>
          <Button
            variant="secondary"
            icon={previewOpen ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
            disabled={!content}
            aria-expanded={previewOpen}
            onClick={() => setPreviewOpen((v) => !v)}
            data-testid="pp-preview-toggle"
          >
            {previewOpen ? t('patientPage.preview.hide') : t('patientPage.preview.show')}
          </Button>
        </div>
        {previewOpen && (
          <div data-testid="pp-preview">
            {preview.status === 'building' && (
              <p className="flex items-center gap-2 text-[13px] text-ink-3" role="status">
                <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                {t('patientPage.preview.building')}
              </p>
            )}
            {preview.status === 'error' && <p className="text-[13.5px] text-danger">{t('patientPage.preview.failed')}</p>}
            {preview.status === 'ready' && (
              <iframe title={t('patientPage.preview.frame')} sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={preview.html} className="h-[70vh] w-full rounded-xl border border-line bg-white" data-testid="pp-preview-frame" />
            )}
          </div>
        )}
      </div>
    </div>
  );

  const body = (
    <div className="flex flex-col gap-4 pt-1">
      <div className="flex flex-col gap-1.5 text-[13.5px] leading-snug text-ink-2">
        <p className="flex items-start gap-2">
          <Lock className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
          {t('patientPage.privacy')}
        </p>
        <p className="flex items-start gap-2">
          <Clock className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
          {t('patientPage.lifetime')}
        </p>
      </div>

      {done && (
        <div role="status" className="rounded-xl bg-ok-soft p-3" data-testid="pp-done">
          <div className="text-[14.5px] font-bold text-ok">{done.created ? t('patientPage.ready') : t('patientPage.updatedToast')}</div>
          {(done.created || done.linkChanged) && <p className="mt-0.5 text-[13.5px] leading-snug text-ink-2">{done.linkChanged ? t('patientPage.linkChanged') : t('patientPage.readyHint')}</p>}
          {dropped > 0 && <p className="mt-1 text-[13px] leading-snug text-ink-2">{t('patientPage.dropped')}</p>}
        </div>
      )}

      {statusBoxes}
      {page && <PatientLinkCard page={page} dto={off ? null : item} specialty={c.specialty} phone={c.patient.phone} caption={{ content: content?.[noteLang] ?? null, fresh: !stale, firstName: page.showName ? firstNameOf(c.patient.name) : null }} />}

      {linkTools}

      {form}

      {problem?.kind === 'blocked' && <OutOfCasesCard message={t(problem.reason === 'trial_exhausted' ? 'patientPage.cost.blockedTrial' : 'patientPage.cost.blockedLimit')} />}
      {problem && problem.kind !== 'blocked' && (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-danger/30 bg-danger-soft p-3" data-testid="pp-problem" data-problem={problem.kind}>
          <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
            <span>{problemText(problem)}</span>
          </p>
          {(problem.kind === 'failed' || problem.kind === 'photos' || problem.kind === 'charge_error' || problem.kind === 'charge_offline') && (
            <div>
              <Button size="sm" disabled={!canRun} onClick={() => void go()}>
                {t('patientPage.error.retry')}
              </Button>
            </div>
          )}
        </div>
      )}

      {busy && (
        <p className="flex items-center gap-2 text-[14px] font-medium text-ink-2" role="status" aria-live="polite" data-testid="pp-progress">
          <LoaderCircle className="size-4 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
          {phase.kind === 'busy' ? `${t(`patientPage.progress.${phase.step}`)}${phase.progress ? ` ${phase.progress}` : ''}` : ''}
        </p>
      )}
      {/* What the page will cost, right above the button (the first page of a case only; afterwards: "Updates are free."). A blocked card is not shown twice. */}
      {problem?.kind !== 'blocked' && <PageCostLine plan={cost} online={online} hasPage={!!page} />}
      {!online && !(mustPay && cost.kind !== 'open') && (
        <p className="text-[13px] leading-snug text-warn" role="status" data-testid="pp-offline">
          {t('patientPage.offline')}
        </p>
      )}
    </div>
  );

  // The same cost in a few words beside the button: the dialog is long, and a greyed-out button with its reason out of sight explains nothing.
  const footCost = page
    ? ''
    : cost.kind === 'free' || cost.kind === 'charge'
      ? pageCostText(cost, t, i18n.language)
      : cost.kind === 'blocked'
        ? t(cost.reason === 'trial_exhausted' ? 'patientPage.cost.blockedTrial' : 'patientPage.cost.blockedLimit')
        : '';

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('patientPage.title')}
      description={t('patientPage.intro')}
      size="md"
      footer={
        page ? (
          <>
            {!off && (
              <Button variant="ghost" className="text-danger hover:text-danger" disabled={busy || !online} onClick={() => void stopPage()} data-testid="pp-stop">
                {t('patientPage.stopButton')}
              </Button>
            )}
            <Button variant="primary" loading={busy} disabled={!canRun && !busy} onClick={() => void go()} data-testid="pp-update">
              {t(off ? 'patientPage.switchOn' : 'patientPage.update')}
            </Button>
          </>
        ) : (
          <>
            {footCost && (
              <p className="me-auto min-w-0 flex-1 basis-56 self-center text-[13px] font-medium leading-snug text-ink-2" data-testid="pp-cost-foot">
                {footCost}
              </p>
            )}
            <Button variant="primary" loading={busy} disabled={!canRun && !busy} onClick={() => void go()} data-testid="pp-create">
              {t('patientPage.create')}
            </Button>
          </>
        )
      }
    >
      {body}
    </Dialog>
  );
}
