import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Pencil } from 'lucide-react';
import { Button, cx } from '@/ui/primitives';
import type { Specialty } from '@/features/specialties/catalog';
import { ORTHO_GROUPS, type OrthoGroup } from '@/features/specialties/widgets/teeth/orthoMouthCatalog';
import type { CoverageRow } from '../cycle/coverage';
import { chooseMouthNow, chooseOtherNow, dropLineNow, removeOtherNow, targetOf } from '../cycle/otherPlanActions';
import { samePick, suggestForMany, type OtherPick } from '../cycle/otherPlan';
import type { Growth } from '../cycle/problemTreatments';
import { useOtherAsk } from '../cycle/useOtherAsk';
import { arCount, pt } from '@/lib/protoText';

/**
 * PROTOTYPE (guided Plan): the MAIN TREATMENT of a case, built the way a dentist thinks it, as a few short questions. Orthodontics asks 1 Appliance, 2 Extractions, 3 Extra
 * procedures (optional), 4 Retention, from the orthodontic catalogue; any other specialty asks its own plan sections (each section of its plan is one question, its usual
 * choices the chips). One question is open at a time; an answered one folds to one line ("Appliance: Roth") with a pencil. A one-choice question (appliance, extractions)
 * moves on by itself. Every answer is written at once for the problems the main treatment treats (one undoable step each), so the walk and the counts follow.
 * "Treats N problems" folds the list of those problems (the ones usually treated together are ticked to start); "More choices" opens the usual treatment pop-up for them.
 */

type Pick2 = { row: string; value: string };

interface Choice {
  pick: Pick2;
  label: string;
}

interface Question {
  id: string;
  title: string;
  /** The plan row a treatment he types himself ("Other...") is written to; his own answers already held in this row show as chips too. */
  row: string;
  /** Other rows whose held treatments belong to this question (the extra procedures gather several). */
  alsoRows?: readonly string[];
  /** One answer only (choosing another takes the first off). */
  single: boolean;
  optional?: boolean;
  /** The choices shown first; `more` are the rest ("More"). */
  first: Choice[];
  more: Choice[];
}

/** Plan sections where one answer excludes the others (a case has ONE vertical dimension, ONE loading protocol): choosing another replaces it. */
const ONE_ANSWER = new Set(['vertical dimension', 'loading protocol', 'diagnosis', 'working diagnosis', 'system', 'number of aligners', 'splint therapy']);

/** The specialties whose cases have a main treatment that answers many problems at once: the guided Plan starts with it. */
export const MAIN_FIRST_SPECIALTIES = new Set(['ortho', 'aligner', 'fullrehab', 'implant', 'prostho', 'perio', 'tmd', 'sleep']);

const orthoChoice =(g: OrthoGroup, it: OrthoGroup['items'][number], ar: boolean): Choice => ({ pick: { row: it.row ?? g.row, value: it.value ?? it.en }, label: ar ? it.ar : it.en });

/** The questions for this case: the orthodontic ones from the catalogue, else one per section of the specialty's plan. `suggested` puts the case's likely choices first. */
function questionsFor(sp: Specialty, suggested: readonly Pick2[], ar: boolean): Question[] {
  const rank = (cs: Choice[]) => [...cs.filter((c) => suggested.some((s) => samePick(s, c.pick))), ...cs.filter((c) => !suggested.some((s) => samePick(s, c.pick)))];
  const split = (cs: Choice[], n = 6) => ({ first: cs.slice(0, n), more: cs.slice(n) });
  const base = sp.id.split('~')[0] ?? '';
  if (base === 'ortho' || base === 'aligner') {
    const g = (id: string) => ORTHO_GROUPS.find((x) => x.id === id)!;
    const of = (id: string) => g(id).items.map((it) => orthoChoice(g(id), it, ar));
    const extraIds = ['mGrowth', 'mExpansion', 'mAnchorage', 'mSpace', 'mVertical', 'mImpacted', 'mSurgery', 'mHabits', ...(base === 'aligner' ? ['mAligner'] : [])];
    const extra = rank(extraIds.flatMap(of));
    return [
      { id: 'appliance', title: ar ? 'الجهاز' : 'Appliance', row: 'Appliance', single: true, ...split(rank(of('mAppliance')), 5) },
      { id: 'extractions', title: ar ? 'الخلع' : 'Extractions', row: 'Extractions', single: true, ...split(rank(of('mExtraction')), 5) },
      // the extra procedures: only what this case is likely to need first (its problems' usual treatments), the whole catalogue behind "More"
      { id: 'extra', title: ar ? 'إجراءات إضافية' : 'Extra procedures', row: 'Special procedure', alsoRows: ['Anchorage', 'Additional dental TTT'], single: false, optional: true, first: extra.filter((c) => suggested.some((s) => samePick(s, c.pick))).slice(0, 6), more: extra.filter((c) => !suggested.some((s) => samePick(s, c.pick))) },
      { id: 'retention', title: ar ? 'التثبيت' : 'Retention', row: 'Retention', single: false, ...split(rank(of('mRetention')), 4) },
    ];
  }
  return sp.plan
    // a diagnosis section is not a treatment: it stays out of the main-treatment questions
    .filter((r) => r.label.trim() && r.presets.length && !/diagnosis/i.test(r.label))
    .map((r) => ({ id: r.label, title: r.label, row: r.label, single: ONE_ANSWER.has(r.label.trim().toLowerCase()), ...split(rank(r.presets.map((p) => ({ pick: { row: r.label, value: p }, label: p })))) }));
}

export function MainTreatment({ sp, all, open, together, learned, growth, savedIds, nameOf, onIds, first, onFinish, inPlan }: { /** The case's plan already has this treatment as a line (what the main treatment holds while no problem is ticked). */ inPlan: (p: Pick2) => boolean; sp: Specialty; all: readonly CoverageRow[]; open: readonly CoverageRow[]; together: readonly string[]; learned: Parameters<typeof suggestForMany>[2]; growth?: Growth; savedIds: string[] | null; nameOf: (r: CoverageRow) => string; onIds: (ids: string[]) => void; /** The start of planning: the main treatment is the whole page until he finishes it. */ first?: boolean; onFinish?: () => void }) {
  const { i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const [expandedState, setExpanded] = useState(false);
  const expanded = first || expandedState;
  const [typing, setTyping] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [newPart, setNewPart] = useState<{ name: string; value: string } | null>(null);
  const [openQ, setOpenQ] = useState<string | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  const [moreOf, setMoreOf] = useState<string[]>([]);
  // the problems the main treatment treats: saved, else the ones usually treated together, else every open one
  // never every problem by default: a vertical dimension does not treat a gum recession. Only the problems the rules group together, or the ones he ticks
  const ids = savedIds ?? [...together];
  const group = all.filter((r) => ids.includes(r.id));
  const holdsP = (p: Pick2) => (group.length > 0 ? group.filter((r) => (r.otherPlans ?? []).some((x) => samePick(x, p))).length * 2 >= group.length : inPlan(p));
  const holds = holdsP;
  const suggested = suggestForMany(sp, group.map((r) => ({ text: r.text, keys: [r.key, ...(r.alsoKeys ?? [])] })), learned, growth).map((s) => ({ row: s.row, value: s.value }));
  const base = questionsFor(sp, suggested, ar);
  // what the group holds: his own typed answers show in their question; a row no question has is a part he added himself (its own question)
  const heldPicks: Pick2[] = [];
  for (const r of group) for (const p of r.otherPlans ?? []) if (holdsP(p) && !heldPicks.some((x) => samePick(x, p))) heldPicks.push({ row: p.row, value: p.value });
  const rowsOf = (q: Question) => [q.row, ...(q.alsoRows ?? [])].map((x) => x.toLowerCase());
  const known = (p: Pick2) => base.some((q) => [...q.first, ...q.more].some((c) => samePick(c.pick, p)));
  const withOwn = base.map((q) => ({ ...q, first: [...q.first, ...heldPicks.filter((p) => !known(p) && rowsOf(q).includes(p.row.toLowerCase())).map((p) => ({ pick: p, label: p.value }))] }));
  const coveredRows = new Set(base.flatMap(rowsOf));
  const ownParts = [...new Set(heldPicks.filter((p) => !known(p) && !coveredRows.has(p.row.toLowerCase())).map((p) => p.row))];
  const questions: Question[] = [...withOwn, ...ownParts.map((row) => ({ id: `own:${row}`, title: row, row, single: false, optional: true, first: heldPicks.filter((p) => p.row === row).map((p) => ({ pick: p, label: p.value })), more: [] }))];
  const answers = (q: Question) => [...q.first, ...q.more].filter((c) => holds(c.pick));
  const current = openQ ?? questions.find((q) => !q.optional && answers(q).length === 0)?.id ?? null;
  const summary = questions.flatMap((q) => answers(q).map((c) => c.label));

  const keep = (next: string[]) => {
    if (!savedIds) onIds(next);
    else onIds(next);
  };
  const takeOff = (targets: ReturnType<typeof targetOf>[], p: Pick2) => (targets.length ? removeOtherNow(targets, p as OtherPick) : dropLineNow(p as Parameters<typeof dropLineNow>[0]));
  const tap = (q: Question, c: Choice) => {
    keep(ids);
    const targets = group.map(targetOf);
    if (holds(c.pick)) {
      takeOff(targets, c.pick);
      return;
    }
    // one answer only: the other answer of this question comes off first
    if (q.single) for (const o of answers(q)) takeOff(targets, o.pick);
    // with no problem ticked the plan line and its step are written on their own (linked to problems when he ticks them)
    chooseMouthNow(targets, c.pick as OtherPick);
    if (q.single) {
      const i = questions.findIndex((x) => x.id === q.id);
      setOpenQ(questions.slice(i + 1).find((x) => answers(x).length === 0)?.id ?? null);
    }
  };
  /** His own words as an answer: written like any choice (it is learned for next time like any choice). */
  const addOwn = (q: Question, value: string) => {
    const v = value.replace(/\s+/g, ' ').trim();
    if (!v) return;
    keep(ids);
    chooseMouthNow(group.map(targetOf), { row: q.row, value: v } as OtherPick);
  };
  const toggleProblem = (r: CoverageRow) => {
    const on = ids.includes(r.id);
    const picks = questions.flatMap((q) => answers(q).map((c) => c.pick));
    if (on) for (const p of picks) removeOtherNow([targetOf(r)], p as OtherPick);
    else for (const p of picks) chooseOtherNow([targetOf(r)], p as OtherPick);
    keep(on ? ids.filter((x) => x !== r.id) : [...ids, r.id]);
  };
  const problemList = [...group, ...open.filter((r) => !ids.includes(r.id))];

  if (!expanded) {
    return (
      <div data-main-line className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-ink">{pt('Main treatment', 'العلاج الأساسي')}</p>
          <p className="truncate text-[13px] text-ink-3">{summary.length ? summary.join(' · ') : pt('Not set yet: appliance, extractions, retention', 'لم يحدد بعد: الجهاز · الخلع · التثبيت')}</p>
        </div>
        <Button variant={summary.length ? 'secondary' : 'primary'} size="sm" className="min-h-11" onClick={() => setExpanded(true)}>
          {summary.length ? pt('Change', 'تغيير') : pt('Set it up', 'حدده الآن')}
        </Button>
      </div>
    );
  }

  return (
    <section data-main-builder aria-label={pt('Main treatment', 'العلاج الأساسي')} className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <div>
          <h4 className="text-[16px] font-bold text-ink">{pt('Main treatment', 'العلاج الأساسي')}</h4>
          {first && <p className="text-[13px] text-ink-3">{pt('Start with the main treatment. Answer what applies; add your own anywhere.', 'ابدأ بالعلاج الأساسي. أجب عما ينطبق على الحالة، ويمكنك إضافة اختيارك في أي مكان.')}</p>}
        </div>
        {!first && (
          <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setExpanded(false)}>
            {pt('Close', 'إغلاق')}
          </Button>
        )}
      </div>
      {questions.map((q, n) => {
        const got = answers(q);
        const isOpen = current === q.id;
        const showMore = moreOf.includes(q.id);
        return (
          <div key={q.id} data-main-q={q.id} className={cx('rounded-xl border', isOpen ? 'border-accent/50 bg-accent-soft/20' : 'border-line')}>
            <button type="button" onClick={() => setOpenQ(isOpen ? '__none' : q.id)} aria-expanded={isOpen} className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-start">
              <span className={cx('grid size-6 shrink-0 place-items-center rounded-full text-[12.5px] font-bold', got.length ? 'bg-ok text-white' : 'bg-surface-3 text-ink-2')}>{got.length ? <Check className="size-3.5" aria-hidden /> : n + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14.5px] font-semibold text-ink">
                  {q.title}
                  {q.optional && <span className="font-normal text-ink-3"> {pt('(optional)', '(اختياري)')}</span>}
                </span>
                {!isOpen && got.length > 0 && <span className="block truncate text-[13px] text-ink-2">{got.map((c) => c.label).join(' · ')}</span>}
              </span>
              {isOpen ? <ChevronDown className="size-4 shrink-0 rotate-180 text-ink-3" aria-hidden /> : got.length ? <Pencil className="size-4 shrink-0 text-ink-3" aria-hidden /> : <ChevronDown className="size-4 shrink-0 text-ink-3" aria-hidden />}
            </button>
            {isOpen && (
              <div className="flex flex-col gap-2 px-3 pb-3">
                <div className="flex flex-wrap gap-2">
                  {[...q.first, ...(showMore ? q.more : [])].map((c) => {
                    const on = holds(c.pick);
                    return (
                      <button key={`${c.pick.row}|${c.pick.value}`} type="button" aria-pressed={on} onClick={() => tap(q, c)} className={cx('inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-semibold', on ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface text-ink-2 hover:border-accent')}>
                        {on && <Check className="size-3.5" aria-hidden />}
                        {c.label}
                      </button>
                    );
                  })}
                  {typing !== q.id && (
                    <button type="button" data-main-other onClick={() => { setTyping(q.id); setText(''); }} className="inline-flex min-h-11 items-center rounded-full border border-dashed border-line px-3.5 text-[13.5px] font-semibold text-ink-2 hover:border-accent">
                      {pt('+ Other…', '+ أخرى…')}
                    </button>
                  )}
                  {q.more.length > 0 && !showMore && (
                    <button type="button" onClick={() => setMoreOf((l) => [...l, q.id])} className="inline-flex min-h-11 items-center rounded-full px-3 text-[13.5px] font-semibold text-accent-text hover:underline">
                      {pt(`More (${q.more.length})`, `المزيد (${q.more.length})`)}
                    </button>
                  )}
                </div>
                {typing === q.id && (
                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      addOwn(q, text);
                      setTyping(null);
                    }}
                  >
                    <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={pt(`Type your own ${q.title.toLowerCase()}`, `اكتب اختيارك: ${q.title}`)} aria-label={pt(`Your own ${q.title}`, `اختيارك: ${q.title}`)} className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 text-[14px] text-ink outline-none focus:border-accent" />
                    <Button type="submit" variant="primary" className="min-h-11" disabled={!text.trim()}>
                      {pt('Add', 'إضافة')}
                    </Button>
                  </form>
                )}
                {!q.single && (
                  <Button variant="ghost" size="sm" className="min-h-11 self-start" onClick={() => setOpenQ(questions.slice(n + 1).find((x) => answers(x).length === 0)?.id ?? '__none')}>
                    {got.length ? pt('Next', 'التالي') : q.optional ? pt('Skip', 'تخطي') : pt('Next', 'التالي')}
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {newPart ? (
        <form
          data-main-new-part
          className="flex flex-col gap-2 rounded-xl border border-dashed border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newPart.name.trim() || !newPart.value.trim()) return;
            addOwn({ id: 'new', title: newPart.name, row: newPart.name.trim(), single: false, first: [], more: [] }, newPart.value);
            setNewPart(null);
          }}
        >
          <input autoFocus value={newPart.name} onChange={(e) => setNewPart({ ...newPart, name: e.target.value })} placeholder={pt('Part name, e.g. Periodontal phase', 'اسم الجزء، مثلا: مرحلة علاج اللثة')} aria-label={pt('Part name', 'اسم الجزء')} className="h-11 rounded-xl border border-line bg-surface px-3 text-[14px] text-ink outline-none focus:border-accent" />
          <input value={newPart.value} onChange={(e) => setNewPart({ ...newPart, value: e.target.value })} placeholder={pt('What you will do, e.g. Scaling and root planing', 'ما ستقوم به، مثلا: تنظيف الجير وتسوية الجذور')} aria-label={pt('Treatment', 'العلاج')} className="h-11 rounded-xl border border-line bg-surface px-3 text-[14px] text-ink outline-none focus:border-accent" />
          <div className="flex gap-2">
            <Button type="submit" variant="primary" className="min-h-11" disabled={!newPart.name.trim() || !newPart.value.trim()}>
              {pt('Add part', 'إضافة الجزء')}
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setNewPart(null)}>
              {pt('Cancel', 'إلغاء')}
            </Button>
          </div>
        </form>
      ) : (
        <button type="button" data-main-add-part onClick={() => setNewPart({ name: '', value: '' })} className="flex min-h-12 items-center gap-2 rounded-xl border border-dashed border-line px-3 text-[14px] font-semibold text-ink-2 hover:border-accent">
          {pt('+ Add another part', '+ إضافة جزء آخر')}
        </button>
      )}
      <div className="flex flex-wrap items-center gap-2 px-1 pt-1">
        <button type="button" onClick={() => setShowProblems((v) => !v)} aria-expanded={showProblems} className="inline-flex min-h-11 items-center gap-1 text-[13.5px] font-semibold text-ink-2 hover:text-ink">
          {group.length ? pt(`Treats ${group.length} ${group.length === 1 ? 'problem' : 'problems'}`, `يعالج ${arCount(group.length, 'مشكلة واحدة', 'مشكلتين', 'مشكلات', 'مشكلة')}`) : pt('Which problems does it treat? Tick them', 'ما المشكلات التي يعالجها؟ حددها')} <ChevronDown className={cx('size-4', showProblems && 'rotate-180')} aria-hidden />
        </button>
        <button type="button" onClick={() => group.length && useOtherAsk.getState().open(group.map((r) => r.id))} className="ms-auto inline-flex min-h-11 items-center text-[13.5px] font-semibold text-accent-text hover:underline">
          {pt('Search all treatments', 'البحث في كل العلاجات')}
        </button>
      </div>
      {showProblems && (
        <ul className="px-1">
          {problemList.map((r) => {
            const on = ids.includes(r.id);
            return (
              <li key={r.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-line py-1.5 last:border-b-0">
                  <input type="checkbox" checked={on} onChange={() => toggleProblem(r)} className="size-5 shrink-0 accent-[var(--color-accent)]" />
                  <span className="min-w-0 text-[14px] text-ink">{nameOf(r)}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {first && (
        <div className="flex flex-col gap-1 pt-1">
          <Button variant="primary" size="lg" className="min-h-12 w-full" onClick={onFinish}>
            {summary.length ? pt('Done, now the other problems', 'تم، والآن باقي المشكلات') : pt('Skip, plan problem by problem', 'تخطي، والتخطيط لكل مشكلة على حدة')}
          </Button>
        </div>
      )}
    </section>
  );
}
