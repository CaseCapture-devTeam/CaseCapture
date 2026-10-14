/**
 * ROUND 26 PROTOTYPE (never merged): the five proposed additions of a smarter Owner Console "Finance" page, built with the console's own pieces
 * (Section, KpiCard, Button, Switch, Badge, tokens) and made-up October 2026 numbers that agree with each other (see `M`). Shown only when the address carries `?fp=1`.
 */
import { useId, useState, type ReactNode } from 'react';
import { ArrowRight, Bell, Calendar, Check, CircleAlert, Clock, Coins, Gift, Info, Lightbulb, Plus, Target, TrendingUp, Undo2, X } from 'lucide-react';
import { useMediaQuery } from '@/lib/hooks';
import { Badge, Button, Segmented, Switch, Textarea, cx } from '@/ui/primitives';
import { formatMoney } from '@/features/admin/financeLogic';
import { Section } from '@/features/admin/ui/Section';

export const useFinanceProto = (): boolean => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('fp') === '1';

/* ------------------------------------------------------------------------------ the made-up numbers (October 2026) ------------------------------------------------------------------------------ */
const M = {
  income: 18400, // pounds a month
  expenses: 12700,
  profit: 5700,
  paying: 184,
  active: 239,
  newPaying: 32,
  server: 1900,
  fees: 700,
  marketing: 5400,
  tools: 4700,
  casesPerPayer: 20,
  price: 5,
  churn: 0.07,
};
const costPerActive = M.server / M.active; // 7.95
const gross = (M.income - M.server - M.fees) / M.income; // 0.859
const stay = 1 / M.churn; // 14.3 months
const ltv = Math.round(M.income / M.paying * gross * stay); // 1,228
const cac = Math.round(M.marketing / M.newPaying); // 169
const payback = cac / ((M.income / M.paying) * gross); // 2.0

const egp = (pounds: number, dec = 0) => (dec ? `EGP ${pounds.toFixed(dec)}` : formatMoney(Math.round(pounds) * 100, 'EGP', 'en'));
const n0 = (v: number) => Math.round(v).toLocaleString('en-US');

/** The 12-month forecast: paying dentists move by new dentists and the share who leave; costs follow the same rules as the real month. */
export interface Scenario {
  id: string;
  tab: string;
  price: number;
  startPaying: number;
  newPerMonth: number;
  note: string;
}
export const SCENARIOS: Scenario[] = [
  { id: 'today', tab: "Today's prices", price: 5, startPaying: 184, newPerMonth: 30, note: 'EGP 5 a case' },
  { id: 'p6', tab: 'Price EGP 6', price: 6, startPaying: 176, newPerMonth: 29, note: 'EGP 6 a case from November; 4 in 100 dentists leave once, 1 fewer new dentist a month' },
];
const PLANNED = 11000; // support assistant and a bigger server, from November
const MONTHS = ['Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct'];
const MONTHS_LONG = ['Nov 2026', 'Dec 2026', 'Jan 2027', 'Feb 2027', 'Mar 2027', 'Apr 2027', 'May 2027', 'Jun 2027', 'Jul 2027', 'Aug 2027', 'Sep 2027', 'Oct 2027'];

export function forecast(s: Scenario, spread = 0) {
  // spread widens the band: more or fewer new dentists, more or fewer leaving
  let pay = s.startPaying;
  const rows: { pay: number; income: number; expenses: number; profit: number }[] = [];
  for (let m = 0; m < 12; m++) {
    pay = pay * (1 - (M.churn - spread * 0.012)) + s.newPerMonth * (1 + spread * 0.12);
    const income = pay * s.price * M.casesPerPayer;
    const expenses = M.tools + M.marketing + PLANNED + 0.038 * income + costPerActive * pay * (M.active / M.paying);
    rows.push({ pay, income, expenses, profit: income - expenses });
  }
  return rows;
}

/* ------------------------------------------------------------------------------ small pieces ------------------------------------------------------------------------------ */
function Tile({ icon, tone = 'accent' }: { icon: ReactNode; tone?: 'accent' | 'ok' | 'warn' }) {
  const t = { accent: 'bg-accent-soft text-accent-text', ok: 'bg-ok-soft text-ok', warn: 'bg-warn-soft text-warn' }[tone];
  return <span className={cx('grid size-10 shrink-0 place-items-center rounded-xl [&>svg]:size-5', t)}>{icon}</span>;
}

/* ------------------------------------------------------------------------------ 1. Decisions ------------------------------------------------------------------------------ */
interface Decision {
  icon: ReactNode;
  kicker: string;
  reading: string;
  number: string;
  numberNote: string;
  reason: string;
  effect: string;
}
const DECISIONS: Decision[] = [
  {
    icon: <Coins />,
    kicker: 'Price per case',
    reading: 'At EGP 5 a case you keep 31 of every 100. At EGP 6 you keep 40.',
    number: 'EGP 6',
    numberNote: 'a case, from EGP 5',
    reason:
      'Your goal is to keep 40 of every 100. A case costs about EGP 0.52 to serve, so the extra EGP 1 is nearly all kept. We assumed 4 in 100 dentists leave; if 8 leave you still keep 38.',
    effect: '+EGP 2,720 income a month',
  },
  {
    icon: <Calendar />,
    kicker: 'Monthly plan',
    reading: '92 dentists pay the EGP 150 plan and export 38 cases a month: EGP 3.9 a case, 22 per 100 less than the wallet.',
    number: 'EGP 180',
    numberNote: 'a month (EGP 4.7 a case), from EGP 150',
    reason: 'A plan should stay the better deal, and 4.7 is still under the wallet’s 5. If 6 of the 92 leave, income still rises.',
    effect: '+EGP 1,680 income a month',
  },
  {
    icon: <Gift />,
    kicker: 'Free cases for a new dentist',
    reading: '34 of every 100 dentists who finish 3 free cases pay within 30 days. Of those who finish 5, 41 do (last 90 days, 412 trials).',
    number: '5 free cases',
    numberNote: 'for a new dentist, from 3',
    reason: '2 more free cases cost about EGP 1 for each new dentist. 7 more payers per 100 trials are worth about EGP 8,600 over their stay.',
    effect: 'about +29 payers a quarter',
  },
];

export function DecisionsPanel() {
  return (
    <Section
      id="fp-decisions"
      title="Decisions"
      description="Three readings of your own numbers. Each ends in one suggested number and the reason. Nothing changes until you approve it."
      actions={<Badge tone="accent">October 2026 numbers</Badge>}
    >
      <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 lg:grid-cols-3">
        {DECISIONS.map((d) => (
          <li key={d.kicker} className="flex flex-col rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5">
            <div className="flex items-center gap-3">
              <Tile icon={d.icon} />
              <span className="text-[13px] font-semibold uppercase tracking-wide text-ink-3">{d.kicker}</span>
            </div>
            <p className="mt-3.5 text-[15.5px] font-semibold leading-snug text-ink lg:min-h-[7rem]">{d.reading}</p>
            <div className="mt-3.5 rounded-xl bg-accent-soft px-3.5 py-3">
              <p className="text-[12.5px] font-semibold text-accent-text">Suggested</p>
              <p className="mt-0.5 text-[26px] font-bold leading-none tracking-[-0.02em] text-ink tnum">{d.number}</p>
              <p className="mt-1 text-[12.5px] text-ink-2">{d.numberNote}</p>
            </div>
            <p className="mt-3 flex-1 text-[13.5px] leading-relaxed text-ink-2">
              <strong className="text-ink">Why: </strong>
              {d.reason}
            </p>
            <p className="mt-2.5 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ok">
              <TrendingUp className="size-4" aria-hidden />
              {d.effect}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" className="min-h-11 flex-1" icon={<ArrowRight className="size-4" aria-hidden />}>
                Propose
              </Button>
              <Button variant="ghost" className="min-h-11">
                See the sums
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/* ------------------------------------------------------------------------------ 2. Approvals ------------------------------------------------------------------------------ */
function Row({ label, before, after, good }: { label: string; before?: string; after: string; good?: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-t border-line py-2.5 text-[14px] first:border-t-0">
      <span className="text-ink-2">{label}</span>
      <span className="inline-flex items-center gap-2 font-semibold text-ink tnum">
        {before && <span className="font-medium text-ink-3">{before}</span>}
        {before && <ArrowRight className="size-3.5 text-ink-3" aria-hidden />}
        <span className={cx(good && 'text-ok')}>{after}</span>
      </span>
    </div>
  );
}

export function ApprovalsPanel() {
  const [show, setShow] = useState(true);
  const [text, setText] = useState('From 21 October each case costs EGP 6 instead of EGP 5. Cases you already paid for keep today’s price. Thank you for working with CaseCapture.');
  const id = useId();
  return (
    <Section
      id="fp-approvals"
      title="Approvals"
      description="Only you can approve a change. A rise starts after 7 days so dentists have notice; a cut starts at once. Every change can be cancelled or undone."
      actions={<Badge tone="warn">Owner only</Badge>}
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.6fr)]">
        <div>
          <h3 className="text-[13px] font-semibold uppercase tracking-wide text-ink-3">Waiting for you (2)</h3>
          <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
            {[
              { t: 'Price per case', s: 'EGP 5 to EGP 6', sel: true },
              { t: 'Free cases for a new dentist', s: '3 to 5', sel: false },
            ].map((p) => (
              <li key={p.t} className={cx('flex min-h-11 items-center gap-3 rounded-xl border px-3.5 py-3', p.sel ? 'border-accent bg-accent-soft' : 'border-line bg-surface')}>
                <span className="min-w-0 flex-1">
                  <span className="block text-[14.5px] font-semibold text-ink">{p.t}</span>
                  <span className="block text-[13px] text-ink-3">{p.s}</span>
                </span>
                <Badge tone="warn">Waiting</Badge>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5" data-fp="proposal">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[18px] font-bold tracking-[-0.01em] text-ink">Price per case</h3>
            <span className="text-[13px] text-ink-3">Proposed by you on 14 Oct 2026, from the Decisions panel</span>
          </div>

          <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
            <div className="rounded-xl bg-surface-2 p-3.5">
              <p className="text-[12.5px] font-semibold text-ink-3">Before</p>
              <p className="mt-0.5 text-[26px] font-bold leading-none text-ink tnum">EGP 5</p>
              <p className="mt-1 text-[12.5px] text-ink-3">a case</p>
            </div>
            <ArrowRight className="size-5 text-ink-3" aria-hidden />
            <div className="rounded-xl bg-accent-soft p-3.5">
              <p className="text-[12.5px] font-semibold text-accent-text">After</p>
              <p className="mt-0.5 text-[26px] font-bold leading-none text-ink tnum">EGP 6</p>
              <p className="mt-1 text-[12.5px] text-ink-2">a case</p>
            </div>
          </div>

          <div className="mt-4">
            <Row label="Income a month" before="EGP 18,400" after="EGP 21,120" good />
            <Row label="Profit a month" before="EGP 5,700" after="EGP 8,400" good />
            <Row label="You keep of every 100" before="31" after="40" good />
            <Row label="If 8 in 100 dentists leave" after="profit +EGP 1,964 (keep 38)" />
          </div>

          <div className="mt-4 grid gap-4 border-t border-line pt-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
            <div>
              <p className="text-[13.5px] font-semibold text-ink">Starts on</p>
              <div className="mt-1.5 flex min-h-11 items-center gap-2.5 rounded-xl border border-line bg-bg px-3.5 text-[15px] font-semibold text-ink">
                <Calendar className="size-[18px] text-accent-text" aria-hidden />
                <span className="tnum">21 Oct 2026</span>
                <Badge tone="accent" className="ms-auto">in 7 days</Badge>
              </div>
              <p className="mt-2 text-[12.5px] leading-snug text-ink-3">A rise needs a week’s notice. You can pick a later day, not an earlier one. A cut would start today.</p>
            </div>
            <div>
              <p className="text-[13.5px] font-semibold text-ink">Notice dentists will read</p>
              <div className="mt-1 flex min-h-11 items-center">
                <Switch checked={show} onChange={setShow} label="Show this notice to dentists" />
              </div>
              <Textarea id={id} aria-label="The words of the notice" rows={5} value={text} onChange={(e) => setText(e.target.value)} disabled={!show} className="mt-1.5 text-[14px]" />
              <div className="mt-1.5 flex items-center justify-between text-[12.5px] text-ink-3">
                <span className="inline-flex items-center gap-1.5">
                  <Bell className="size-3.5" aria-hidden />
                  Shown in the app from 14 Oct until the change starts
                </span>
                <span className="shrink-0 whitespace-nowrap tnum">{text.length} / 240</span>
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-2.5">
            <Button variant="primary" className="min-h-11" icon={<Check className="size-4" aria-hidden />}>
              Approve and schedule
            </Button>
            <Button variant="secondary" className="min-h-11" icon={<X className="size-4" aria-hidden />}>
              Reject
            </Button>
          </div>
        </div>
      </div>

      <div className="mt-6">
        <h3 className="text-[13px] font-semibold uppercase tracking-wide text-ink-3">Scheduled and applied</h3>
        <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0" data-fp="scheduled">
          <li className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-surface px-4 py-3">
            <Clock className="size-5 shrink-0 text-warn" aria-hidden />
            <span className="min-w-0 flex-1 basis-56">
              <span className="block text-[14.5px] font-semibold text-ink">Monthly plan: EGP 150 to EGP 180</span>
              <span className="block text-[13px] text-ink-3">Approved 12 Oct. Starts 19 Oct 2026 (in 5 days). Dentists see the notice now.</span>
            </span>
            <Badge tone="warn">Scheduled</Badge>
            <Button variant="secondary" className="min-h-11" icon={<X className="size-4" aria-hidden />}>
              Cancel
            </Button>
          </li>
          <li className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-surface px-4 py-3">
            <Check className="size-5 shrink-0 text-ok" aria-hidden />
            <span className="min-w-0 flex-1 basis-56">
              <span className="block text-[14.5px] font-semibold text-ink">Pack of 20 cases: EGP 100 to EGP 90 (a cut)</span>
              <span className="block text-[13px] text-ink-3">Applied at once on 8 Oct 2026. Today 31 dentists bought it.</span>
            </span>
            <Badge tone="ok">Applied</Badge>
            <Button variant="secondary" className="min-h-11" icon={<Undo2 className="size-4" aria-hidden />}>
              Undo
            </Button>
          </li>
        </ul>
      </div>
    </Section>
  );
}

/* ------------------------------------------------------------------------------ 3. Unit economics ------------------------------------------------------------------------------ */
interface Econ {
  label: string;
  value: string;
  unit: string;
  hint: string;
  why: string;
  tone?: 'ok' | 'warn';
}
const ECON: Econ[] = [
  { label: 'Income per paying dentist', value: egp(M.income / M.paying), unit: 'a month', hint: 'All income divided by 184 paying dentists', why: 'What an average paying dentist pays you in a month.' },
  { label: 'Cost per active dentist', value: egp(costPerActive, 2), unit: 'a month', hint: '+19% against September (EGP 6.67)', why: 'What one active dentist costs in server and AI in a month, whether they pay or not.', tone: 'warn' },
  { label: 'Gross margin', value: `${Math.round(gross * 100)} per 100`, unit: 'after server and fees', hint: 'Server EGP 1,900 and fees EGP 700 of EGP 18,400', why: 'Of every 100 a dentist pays, what is left after the server and the payment fees.' },
  { label: 'Months a dentist stays', value: stay.toFixed(1), unit: 'months', hint: '7 of every 100 leave each month', why: 'How long an average paying dentist stays before leaving.' },
  { label: 'A dentist’s lifetime value', value: egp(ltv), unit: 'over their stay', hint: 'Income × gross margin × months', why: 'What an average dentist leaves you over their whole stay, after server and fees.' },
  { label: 'Cost to win one dentist', value: egp(cac), unit: 'marketing ÷ new payers', hint: 'EGP 5,400 for 32 new payers; EGP 155 in September', why: 'Marketing spend of the month divided by the dentists who started paying that month.', tone: 'warn' },
  { label: 'Value against cost to win', value: `${(ltv / cac).toFixed(1)} : 1`, unit: 'lifetime value ÷ cost to win', hint: 'Above 3 : 1 is healthy', why: 'For every EGP 1 spent on winning a dentist you get this many back over their stay.', tone: 'ok' },
  { label: 'Months to earn it back', value: payback.toFixed(1), unit: 'months', hint: 'Under 6 is comfortable', why: 'How many months of a new dentist’s profit it takes to repay what winning them cost.', tone: 'ok' },
];

export function EconomicsPanel({ openFirst = [0, 5] }: { openFirst?: number[] }) {
  const [open, setOpen] = useState<number[]>(openFirst);
  const toggle = (i: number) => setOpen((o) => (o.includes(i) ? o.filter((x) => x !== i) : [...o, i]));
  return (
    <Section
      id="fp-economics"
      title="Unit economics"
      description="What one dentist brings, costs and is worth. Tap the i on a tile to read what it means in one line."
      actions={<Badge tone="accent">October 2026</Badge>}
    >
      <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 min-[520px]:grid-cols-2 lg:grid-cols-4">
        {ECON.map((e, i) => {
          const isOpen = open.includes(i);
          return (
            <li key={e.label} className="flex flex-col rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5" data-econ={i}>
              <div className="flex items-start justify-between gap-2">
                <span className="text-[13px] font-semibold leading-snug text-ink-3">{e.label}</span>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-label={`What does “${e.label}” mean?`}
                  onClick={() => toggle(i)}
                  className="-me-2.5 -mt-2.5 grid size-11 shrink-0 place-items-center rounded-full text-ink-3 outline-none hover:text-accent-text focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className={cx('grid size-6 place-items-center rounded-full border', isOpen ? 'border-accent bg-accent text-on-accent' : 'border-line-strong')}>
                    <Info className="size-3.5" aria-hidden />
                  </span>
                </button>
              </div>
              <p className="mt-1 text-[28px] font-bold leading-none tracking-[-0.02em] text-ink tnum">{e.value}</p>
              <p className="mt-1 text-[12.5px] text-ink-3">{e.unit}</p>
              <p className={cx('mt-2.5 text-[12.5px] font-medium', e.tone === 'warn' ? 'text-warn' : e.tone === 'ok' ? 'text-ok' : 'text-ink-3')}>{e.hint}</p>
              {isOpen && (
                <p className="mt-2.5 rounded-lg bg-accent-soft px-3 py-2 text-[13px] leading-snug text-ink">
                  <strong className="text-accent-text">In plain words: </strong>
                  {e.why}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/* ------------------------------------------------------------------------------ 4. Forecast and scenarios ------------------------------------------------------------------------------ */

export function ForecastPanel({ initial = 'today' }: { initial?: string }) {
  const narrow = useMediaQuery('(max-width: 639px)');
  const W = narrow ? 400 : 860;
  const H = 300;
  const PAD = narrow ? { top: 30, right: 10, bottom: 30, left: 40 } : { top: 26, right: 16, bottom: 30, left: 52 };
  const [sel, setSel] = useState(initial);
  const cur = SCENARIOS.find((s) => s.id === sel) ?? SCENARIOS[0]!;
  const other = SCENARIOS.find((s) => s.id !== cur.id)!;
  const mid = forecast(cur);
  const low = forecast(cur, -1);
  const high = forecast(cur, 1);
  const midO = forecast(other);
  const all = [...low, ...high, ...midO].map((r) => r.profit);
  const top = Math.ceil(Math.max(...all) / 5000) * 5000;
  const bottom = Math.floor(Math.min(0, ...all) / 2500) * 2500;
  const x = (i: number) => PAD.left + ((W - PAD.left - PAD.right) * (i + 0.5)) / 12;
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - (v - bottom) / (top - bottom));
  const line = (rows: { profit: number }[]) => rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r.profit).toFixed(1)}`).join(' ');
  const band = low.map((_r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(high[i]!.profit).toFixed(1)}`).join(' ') + ' ' + low.map((_r, i) => `L${x(11 - i).toFixed(1)},${y(low[11 - i]!.profit).toFixed(1)}`).join(' ') + ' Z';
  const turn = mid.findIndex((r) => r.profit > 0);
  const turnO = midO.findIndex((r) => r.profit > 0);
  const ticks: number[] = [];
  for (let v = bottom; v <= top; v += 2500 * (top - bottom > 25000 ? 2 : 1)) ticks.push(v);
  const last = mid[11]!;
  const total = mid.reduce((s, r) => s + r.profit, 0);
  return (
    <Section
      id="fp-forecast"
      title="Forecast and scenarios"
      description="The next 12 months if things go on as they are, with the range they could land in. Save a what-if as a scenario and compare it."
      actions={
        <>
          <Button variant="ghost" className="min-h-11" icon={<Plus className="size-4" aria-hidden />}>
            Save a scenario
          </Button>
        </>
      }
    >
      <div role="group" aria-label="Scenario">
        <Segmented size="md" value={sel} onChange={setSel} options={SCENARIOS.map((s) => ({ value: s.id, label: s.tab }))} />
      </div>
      <p className="mt-2 text-[13px] text-ink-3">
        {cur.note}. {cur.newPerMonth} new paying dentists a month, 7 in 100 leave a month. Includes planned costs of EGP 11,000 a month from November (a support assistant and a bigger server).
      </p>

      <figure className="m-0 mt-4" data-fp="forecast">
        <figcaption className="mb-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] text-ink-2">
          <span className="inline-flex items-center gap-2">
            <svg width="24" height="12" aria-hidden>
              <line x1="0" y1="6" x2="24" y2="6" stroke="var(--chart-1)" strokeWidth="3" strokeLinecap="round" />
            </svg>
            <span className="font-medium">Profit a month, expected</span>
          </span>
          <span className="inline-flex items-center gap-2">
            <svg width="14" height="12" aria-hidden>
              <rect width="14" height="12" rx="2" fill="var(--chart-1)" opacity="0.18" />
            </svg>
            <span className="font-medium">Range it could land in</span>
          </span>
          <span className="inline-flex items-center gap-2">
            <svg width="24" height="12" aria-hidden>
              <line x1="0" y1="6" x2="24" y2="6" stroke="var(--text-3)" strokeWidth="2" strokeDasharray="4 3" />
            </svg>
            <span className="font-medium">{other.tab}</span>
          </span>
        </figcaption>
        <div className="overflow-x-auto">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Profit a month for the next 12 months, ${cur.tab}. It turns positive in ${MONTHS_LONG[turn] ?? 'no month'}.`} className={cx('block h-auto w-full', !narrow && 'min-w-[520px]')}>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke={v === 0 ? 'var(--border-strong)' : 'var(--border)'} strokeDasharray={v === 0 ? undefined : '2 4'} />
                <text x={PAD.left - 8} y={y(v)} textAnchor="end" dominantBaseline="middle" fontSize="11" fill="var(--text-3)" className="tnum">
                  {v === 0 ? '0' : `${v < 0 ? '-' : ''}${Math.abs(v) / 1000}k`}
                </text>
              </g>
            ))}
            <rect x={PAD.left} y={y(0)} width={W - PAD.left - PAD.right} height={Math.max(0, y(bottom) - y(0))} fill="var(--danger)" opacity="0.05" />
            {MONTHS.map((m, i) => (
              <text key={m + i} x={x(i)} y={H - 9} textAnchor="middle" fontSize="11.5" fill="var(--text-3)" opacity={narrow && i % 2 ? 0 : 1}>
                {m}
              </text>
            ))}
            <path d={band} fill="var(--chart-1)" opacity="0.16" />
            <path d={line(midO)} fill="none" stroke="var(--text-3)" strokeWidth="2" strokeDasharray="5 4" />
            <path d={line(mid)} fill="none" stroke="var(--chart-1)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            {mid.map((r, i) => (
              <circle key={i} cx={x(i)} cy={y(r.profit)} r="3.5" fill={r.profit > 0 ? 'var(--ok-fill)' : 'var(--danger)'} stroke="var(--surface)" strokeWidth="1.5" />
            ))}
            {turn >= 0 && (
              <g>
                <line x1={x(turn)} x2={x(turn)} y1={PAD.top - 6} y2={y(0)} stroke="var(--ok-fill)" strokeWidth="1.5" strokeDasharray="3 3" />
                <rect x={Math.min(W - 222, Math.max(PAD.left, x(turn) - 100))} y={2} width="200" height="24" rx="12" fill="var(--ok-fill)" />
                <text x={Math.min(W - 122, Math.max(PAD.left + 100, x(turn)))} y="18" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="#fff">
                  Profit turns positive: {MONTHS_LONG[turn]}
                </text>
              </g>
            )}
            {turnO >= 0 && turnO !== turn && (
              <g>
                <circle cx={x(turnO)} cy={y(0)} r="6" fill="none" stroke="var(--text-3)" strokeWidth="2" />
                <text x={x(turnO) - 10} y={y(0) - 12} textAnchor="end" fontSize="11.5" fill="var(--text-2)">
                  {narrow ? MONTHS_LONG[turnO] : `${other.tab}: ${MONTHS_LONG[turnO]}`}
                </text>
              </g>
            )}
          </svg>
        </div>
      </figure>

      <dl className="m-0 mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Paying dentists in 12 months', n0(last.pay)],
          ['Income a month in 12 months', egp(last.income)],
          ['Profit a month in 12 months', egp(last.profit)],
          ['Profit over the 12 months', egp(total)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl bg-surface-2 px-3.5 py-3">
            <dt className="text-[12.5px] font-medium text-ink-3">{k}</dt>
            <dd className="m-0 mt-0.5 text-[19px] font-bold text-ink tnum">{v}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

/* ------------------------------------------------------------------------------ 5. Alerts and goals ------------------------------------------------------------------------------ */
function Goal({ icon, title, now, goal, pct, status, tone, line }: { icon: ReactNode; title: string; now: string; goal: string; pct: number; status: string; tone: 'ok' | 'warn'; line: string }) {
  return (
    <li className="rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <Tile icon={icon} tone={tone} />
        <div className="min-w-0 flex-1">
          <p className="text-[15.5px] font-semibold leading-snug text-ink">{title}</p>
          <p className="mt-0.5 text-[13px] text-ink-3">
            Now <strong className="text-ink tnum">{now}</strong> of <span className="tnum">{goal}</span>
          </p>
        </div>
        <Badge tone={tone}>{status}</Badge>
      </div>
      <div className="mt-3.5 flex items-center gap-3">
        <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={title}>
          <div className={cx('h-full rounded-full', tone === 'ok' ? 'bg-ok-fill' : 'bg-accent')} style={{ width: `${pct}%` }} />
        </div>
        <span className="w-10 text-end text-[13.5px] font-bold text-ink tnum">{pct}%</span>
      </div>
      <p className="mt-2.5 text-[13.5px] leading-relaxed text-ink-2">{line}</p>
    </li>
  );
}

function Warning({ title, body, action }: { title: string; body: string; action: string }) {
  return (
    <li className="flex gap-3 rounded-[var(--radius)] border border-warn bg-warn-soft p-4 sm:p-5">
      <CircleAlert className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold leading-snug text-ink">{title}</p>
        <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">{body}</p>
        <Button variant="secondary" className="mt-3 min-h-11" icon={<ArrowRight className="size-4" aria-hidden />}>
          {action}
        </Button>
      </div>
    </li>
  );
}

export function AlertsPanel() {
  return (
    <Section id="fp-alerts" title="Alerts and goals" description="Two goals you set, and the things that moved the wrong way this month." actions={<Button variant="secondary" className="min-h-11" icon={<Target className="size-4" aria-hidden />}>Edit goals</Button>}>
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="text-[13px] font-semibold uppercase tracking-wide text-ink-3">Your goals</h3>
          <ul className="m-0 mt-2 flex list-none flex-col gap-3 p-0">
            <Goal
              icon={<Target />}
              title="250 paying dentists by 31 Dec 2026"
              now="184"
              goal="250"
              pct={74}
              status="A little behind"
              tone="warn"
              line="At today's pace you reach about 217 by 31 December. Winning 17 more dentists a month than now closes the gap."
            />
            <Goal
              icon={<Lightbulb />}
              title="Keep 40 of every 100 by 31 Mar 2027"
              now="31"
              goal="40"
              pct={78}
              status="Rising"
              tone="ok"
              line="It was 27 in September. The price change waiting in Approvals would bring it to about 40."
            />
          </ul>
        </div>
        <div>
          <h3 className="text-[13px] font-semibold uppercase tracking-wide text-ink-3">Needs a look (2)</h3>
          <ul className="m-0 mt-2 flex list-none flex-col gap-3 p-0">
            <Warning
              title="Winning a dentist costs more: EGP 155 in September, EGP 169 now (+9%)"
              body="Marketing went up 6% (EGP 5,100 to EGP 5,400) while new paying dentists went from 33 to 32."
              action="Open the marketing expenses"
            />
            <Warning
              title="Server cost per active dentist is up 19%: EGP 6.67 to EGP 7.95"
              body="Server cost grew 27% (EGP 1,500 to EGP 1,900) while active dentists grew only 6%. Look for a heavy user or a switch left on."
              action="Open the Usage page"
            />
          </ul>
        </div>
      </div>
    </Section>
  );
}
