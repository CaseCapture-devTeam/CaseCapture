import { dateText } from '@/lib/dates';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Lock, ShieldCheck, TriangleAlert } from 'lucide-react';
import { PORTFOLIO_MAX_CASES, PORTFOLIO_MAX_PICTURES, PORTFOLIO_TITLE_MAX, type PortfolioPageBody } from '@casecapture/shared';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { db } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { Dialog, toast } from '@/ui/overlays';
import { Button, Input, Textarea, cx } from '@/ui/primitives';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { loadPageWording } from '@/features/patientPage/build';
import { selectablePhotos } from '@/features/patientPage/photos';
import { trackFeature } from '@/features/sync/caseEvents';
import { addCase, refusalOf, savePage } from './api';
import { caseBodyOf, draftOf, titleProblem, type DraftLine, type PortfolioDraft } from './build';
import { loadCandidates, type Candidate } from './candidates';
import type { NotReady } from './eligibility';
import { PictureError, reencodeInBrowser } from './pictures';
import { usePortfolio } from './store';

/**
 * "Add cases": the picker (finished cases are tickable, the others are greyed with the plain reason beside them), then a short review for each case the dentist chose:
 * which pictures, a short title, what the public will read (every line can be switched off or changed), and the patient's agreement. Nothing is sent before Publish.
 */

export function Thumb({ id, className }: { id: string; className?: string }) {
  const photo = useLiveQuery(() => db.photos.get(id), [id]);
  const url = photo ? thumbUrl(photo) : undefined;
  return <span className={cx('block shrink-0 overflow-hidden bg-surface-3', className)}>{url ? <img src={url} alt="" draggable={false} className="size-full object-cover" /> : null}</span>;
}

export function reasonText(t: (k: string, o?: Record<string, unknown>) => string, r: NotReady): string {
  switch (r.kind) {
    case 'no_steps':
      return t('portfolio.reasonNoSteps');
    case 'steps_left':
      return t('portfolio.reasonSteps', { count: r.n });
    case 'untreated':
      return t('portfolio.reasonUntreated', { count: r.n });
    case 'no_before':
      return t('portfolio.reasonNoBefore');
    case 'no_after':
      return t('portfolio.reasonNoAfter');
    case 'not_completed':
      return t('portfolio.reasonNotCompleted');
  }
}

const monthText = (ms: number, lang: string): string => dateText(ms, lang === 'ar' ? 'ar-EG' : 'en-GB', { month: 'short', year: 'numeric' });

// ---------------------------------------------------------------- the picker

function Picker({ candidates, room, picked, onToggle }: { candidates: Candidate[] | null; room: number; picked: ReadonlySet<string>; onToggle: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  if (!candidates) return <p className="m-0 py-6 text-center text-[14px] text-ink-3">{t('portfolio.loading')}</p>;
  if (candidates.length === 0) return <p className="m-0 py-6 text-center text-[14px] text-ink-3">{t('portfolio.pickNone')}</p>;
  return (
    <ul className="m-0 list-none divide-y divide-line p-0" data-testid="portfolio-picker">
      {candidates.map((cand) => {
        const ready = cand.eligibility.ready && !cand.added;
        const checked = picked.has(cand.syncId);
        const full = !checked && picked.size >= room;
        const sp = getSpecialty(cand.c.specialty);
        const name = cand.title || sp.name;
        return (
          <li key={cand.syncId} data-case-row data-ready={ready ? '' : undefined}>
            <label className={cx('flex min-h-16 items-center gap-3 py-2', ready && !full ? 'cursor-pointer' : 'cursor-default')}>
              {ready ? (
                <input type="checkbox" checked={checked} disabled={full} onChange={() => onToggle(cand.syncId)} className="size-[22px] shrink-0 accent-[var(--accent)]" aria-label={name} />
              ) : (
                <span className="grid size-[22px] shrink-0 place-items-center text-ink-3" aria-hidden>
                  {cand.added ? <Check className="size-4 text-ok" /> : <Lock className="size-4" />}
                </span>
              )}
              <span className={cx('flex shrink-0 gap-0.5 overflow-hidden rounded-md', !ready && 'opacity-45 grayscale')}>
                {cand.thumbIds.slice(0, 2).map((id) => (
                  <Thumb key={id} id={id} className="h-11 w-12" />
                ))}
              </span>
              <span className="min-w-0 flex-1">
                <span dir="auto" className={cx('block truncate text-[14.5px] font-semibold', ready ? 'text-ink' : 'text-ink-3')}>
                  {name}
                </span>
                <span className={cx('block text-[12.5px]', cand.added ? 'text-ok' : cand.eligibility.ready ? 'text-ink-3' : 'text-warn')}>
                  {cand.added ? t('portfolio.pickAlready') : cand.eligibility.ready ? monthText(cand.at, i18n.language) : reasonText(t, cand.eligibility.reason)}
                </span>
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- the review of one case

interface Loaded {
  c: CaseRecord;
  draft: PortfolioDraft;
  photos: PhotoRecord[];
}

async function loadReview(cand: Candidate): Promise<Loaded> {
  if (!cand.eligibility.ready) throw new Error('not_ready');
  const photos = await db.photos.where('caseId').equals(cand.c.id).toArray();
  const wording = await loadPageWording(cand.c).catch(() => null);
  const draft = draftOf(cand.c, getSpecialty(cand.c.specialty), wording, photos, { caseRef: cand.syncId, before: cand.eligibility.before, after: cand.eligibility.after });
  return { c: cand.c, draft, photos };
}

function LinesEditor({ title, lines, lang, onChange }: { title: string; lines: DraftLine[]; lang: 'en' | 'ar'; onChange: (next: DraftLine[]) => void }) {
  const { t } = useTranslation();
  if (lines.length === 0) return null;
  const set = (i: number, patch: Partial<DraftLine>) => onChange(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  return (
    <section className="mt-3" data-lines={title}>
      <h4 className="m-0 text-[12.5px] font-bold uppercase tracking-wide text-ink-3">{title}</h4>
      <ul className="m-0 mt-1 list-none space-y-1 p-0">
        {lines.map((l, i) => (
          <li key={i} className="flex items-center gap-2">
            <input type="checkbox" checked={l.on && !l.blocked} disabled={l.blocked} onChange={(e) => set(i, { on: e.target.checked })} className="size-[20px] shrink-0 accent-[var(--accent)]" aria-label={l[lang]} />
            <span className="min-w-0 flex-1">
              <Textarea
                dir="auto"
                rows={1}
                value={l[lang]}
                disabled={l.blocked || !l.on}
                maxLength={220}
                aria-label={t('portfolio.lineEdit')}
                // Editing in one language removes the other language's words of this line, so a line never says two different things.
                onChange={(e) => {
                  const text = e.target.value.split(/[\r\n]+/).join(' ');
                  set(i, lang === 'ar' ? { ar: text, en: '' } : { en: text, ar: '' });
                }}
                className="!min-h-10 resize-none !py-2 text-[14px] leading-snug [field-sizing:content]"
              />
              {(l.typed || l.blocked) && <span className={cx('mt-0.5 block text-[11.5px]', l.blocked ? 'text-danger' : 'text-ink-3')}>{l.blocked ? t('portfolio.lineBlocked') : t('portfolio.lineTyped')}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Review({ cand, step, total, busy, error, onBack, onPublish }: { cand: Candidate; step: number; total: number; busy: boolean; error: string | null; onBack: () => void; onPublish: (r: Loaded, d: PortfolioDraft, pictureIds: string[], consent: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const lang: 'en' | 'ar' = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<PortfolioDraft | null>(null);
  const [extra, setExtra] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);

  useEffect(() => {
    let live = true;
    setLoaded(null);
    setDraft(null);
    setExtra([]);
    setConsent(false);
    setFailed(false);
    loadReview(cand).then(
      (r) => live && (setLoaded(r), setDraft(r.draft)),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [cand]);

  const pool = useMemo(() => (loaded ? selectablePhotos(loaded.c, loaded.photos).filter((p) => p.id !== loaded.draft.pictureIds[0] && p.id !== loaded.draft.pictureIds[1]) : []), [loaded]);
  if (failed) return <p role="alert" className="m-0 py-6 text-center text-[14px] text-danger">{t('portfolio.failed')}</p>;
  if (!loaded || !draft) return <p className="m-0 py-6 text-center text-[14px] text-ink-3">{t('portfolio.loading')}</p>;

  const problem = titleProblem(draft.title, loaded.c.patient);
  const ids = [...draft.pictureIds, ...extra];
  const toggle = (id: string) => setExtra((e) => (e.includes(id) ? e.filter((x) => x !== id) : ids.length < PORTFOLIO_MAX_PICTURES ? [...e, id] : e));
  const ready = !problem && consent && !busy;

  return (
    <div data-testid="portfolio-review">
      <p className="m-0 text-[12.5px] font-semibold text-ink-3">{t('portfolio.reviewStep', { n: step, total })}</p>

      <h3 className="m-0 mt-3 text-[14.5px] font-bold text-ink">{t('portfolio.pictures')}</h3>
      <p className="m-0 text-[12.5px] text-ink-3">{t('portfolio.picturesHint', { max: PORTFOLIO_MAX_PICTURES })}</p>
      <div className="mt-2 grid grid-cols-4 gap-2">
        {draft.pictureIds.map((id, i) => (
          <span key={id} className="relative block overflow-hidden rounded-lg ring-2 ring-accent">
            <Thumb id={id} className="aspect-square w-full" />
            <span className="absolute inset-x-0 bottom-0 bg-black/60 py-0.5 text-center text-[11px] font-semibold text-white">{i === 0 ? t('portfolio.before') : t('portfolio.after')}</span>
          </span>
        ))}
        {pool.map((p) => {
          const on = extra.includes(p.id);
          const full = !on && ids.length >= PORTFOLIO_MAX_PICTURES;
          return (
            <button
              key={p.id}
              type="button"
              disabled={p.pending === true || full}
              aria-pressed={on}
              aria-label={p.name || p.id}
              onClick={() => toggle(p.id)}
              className={cx('relative block overflow-hidden rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-accent', on && 'ring-2 ring-accent', (p.pending || full) && 'opacity-40')}
            >
              <Thumb id={p.id} className="aspect-square w-full" />
              {on && <Check className="absolute end-1 top-1 size-5 rounded-full bg-accent p-0.5 text-on-accent" aria-hidden />}
            </button>
          );
        })}
      </div>

      <label htmlFor="portfolio-title" className="mt-4 block text-[14.5px] font-bold text-ink">
        {t('portfolio.caseTitle')}
      </label>
      <Input id="portfolio-title" dir="auto" value={draft.title} maxLength={PORTFOLIO_TITLE_MAX + 20} aria-invalid={problem !== null} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className="mt-1" />
      {problem && (
        <p role="alert" className="m-0 mt-1 text-[12.5px] text-danger">
          {problem === 'short' ? t('portfolio.titleShort') : problem === 'long' ? t('portfolio.titleLong', { max: PORTFOLIO_TITLE_MAX }) : t('portfolio.titlePatient')}
        </p>
      )}

      <h3 className="m-0 mt-5 text-[14.5px] font-bold text-ink">{t('portfolio.willRead')}</h3>
      <p className="m-0 text-[12.5px] text-ink-3">{t('portfolio.willReadHint')}</p>
      {draft.plan.length + draft.done.length === 0 && <p className="m-0 mt-2 text-[13px] text-ink-3">{t('portfolio.noLines')}</p>}
      <LinesEditor title={t('portfolio.planLines')} lines={draft.plan} lang={lang} onChange={(plan) => setDraft({ ...draft, plan })} />
      <LinesEditor title={t('portfolio.doneLines')} lines={draft.done} lang={lang} onChange={(done) => setDraft({ ...draft, done })} />

      <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl bg-accent-soft p-3" data-testid="portfolio-consent">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 size-[22px] shrink-0 accent-[var(--accent)]" />
        <span>
          <span className="block text-[14.5px] font-semibold text-ink">{t('portfolio.consent')}</span>
          <span className="block text-[12.5px] text-ink-3">{t('portfolio.consentHint')}</span>
        </span>
      </label>

      {error && (
        <p role="alert" className="m-0 mt-3 flex items-start gap-2 text-[13.5px] text-danger">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
      <div className="mt-4 flex items-center gap-2">
        {step > 1 && (
          <Button onClick={onBack} disabled={busy}>
            {t('portfolio.reviewBack')}
          </Button>
        )}
        <Button variant="primary" className="flex-1" disabled={!ready} loading={busy} data-testid="portfolio-publish" onClick={() => onPublish(loaded, draft, ids, consent)}>
          {busy ? t('portfolio.publishing', { n: step, total }) : t('portfolio.publishCase')}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the dialog

export function AddCasesDialog({ open, onOpenChange, addedRefs, count, pageBody, published }: { open: boolean; onOpenChange: (o: boolean) => void; addedRefs: readonly string[]; count: number; pageBody: PortfolioPageBody; published: boolean }) {
  const { t } = useTranslation();
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reviewing, setReviewing] = useState<string[] | null>(null);
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const room = Math.max(0, PORTFOLIO_MAX_CASES - count);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setReviewing(null);
    setPicked(new Set());
    setAt(0);
    setError(null);
    setCandidates(null);
    loadCandidates(new Set(addedRefs), (c) => c.casetype).then((list) => live && setCandidates(list)).catch(() => live && setCandidates([]));
    return () => {
      live = false;
    };
    // The list is read when the dialog opens; a later change of the page does not reshuffle it under the finger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const chosen = useMemo(() => (candidates ?? []).filter((c) => picked.has(c.syncId)), [candidates, picked]);
  const current = reviewing ? (candidates ?? []).find((c) => c.syncId === reviewing[at]) : undefined;

  const words = (e: unknown): string => {
    if (e instanceof PictureError) return t('portfolio.pictureFail');
    const code = refusalOf(e);
    if (code === 'portfolio_locked') return t('portfolio.errLocked');
    if (code === 'portfolio_full') return t('portfolio.errFull');
    if (code === 'case_already_added') return t('portfolio.errAlready');
    if (code === 'portfolio_off') return t('portfolio.errOff');
    if (code === 'consent_required') return t('portfolio.errConsent');
    return code === null ? t('portfolio.offlineChange') : t('portfolio.failed');
  };

  const publish = async (r: Loaded, d: PortfolioDraft, ids: string[], consent: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const byId = new Map(r.photos.map((p) => [p.id, p]));
      const roles = ids.map((_, i) => (i === 0 ? ('before' as const) : i === 1 ? ('after' as const) : ('other' as const)));
      const body = caseBodyOf(d, roles, r.c.patient, consent);
      const blobs: Blob[] = [];
      for (const id of ids) {
        const p = byId.get(id);
        if (!p || p.pending) throw new PictureError('unreadable');
        blobs.push(await reencodeInBrowser(p.blob));
      }
      await addCase(body, blobs);
      void trackFeature('portfolio_case_add', r.c.specialty);
      const last = at + 1 >= (reviewing?.length ?? 0);
      if (last) {
        // The page goes live with its first case (it was made as a draft).
        if (!published) {
          await savePage({ ...pageBody, published: true });
          void trackFeature('portfolio_publish');
        }
        await usePortfolio.getState().refresh(true);
        toast(t('portfolio.publishedDone', { count: reviewing?.length ?? 1 }), { tone: 'ok' });
        onOpenChange(false);
      } else setAt(at + 1);
    } catch (e) {
      setError(words(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={reviewing ? t('portfolio.reviewTitle') : t('portfolio.pickTitle')}
      description={reviewing ? undefined : t('portfolio.pickBody')}
      sheet
      size="sm"
      footer={
        reviewing ? undefined : (
          <div className="w-full">
            <p className="m-0 mb-2 flex items-center justify-center gap-1.5 text-[12.5px] text-ink-3">
              <ShieldCheck className="size-4" aria-hidden />
              {t('portfolio.pickNeverNames')}
            </p>
            <Button variant="primary" className="w-full" disabled={chosen.length === 0} data-testid="portfolio-pick-add" onClick={() => setReviewing(chosen.map((c) => c.syncId))}>
              {chosen.length === 0 ? t('portfolio.addCases') : t('portfolio.pickAdd', { count: chosen.length })}
            </Button>
          </div>
        )
      }
    >
      {reviewing && current ? (
        <Review cand={current} step={at + 1} total={reviewing.length} busy={busy} error={error} onBack={() => setAt(Math.max(0, at - 1))} onPublish={(r, d, ids, consent) => void publish(r, d, ids, consent)} />
      ) : (
        <Picker
          candidates={candidates}
          room={room}
          picked={picked}
          onToggle={(id) =>
            setPicked((s) => {
              const n = new Set(s);
              if (n.has(id)) n.delete(id);
              else if (n.size < room) n.add(id);
              return n;
            })
          }
        />
      )}
    </Dialog>
  );
}
