import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Calendar, Coins, Gift, TrendingUp } from 'lucide-react';
import type { FinanceFactsResponse, FinanceProposalDto, FinanceSummaryResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { Badge, Button, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi } from '../../api';
import { errorText } from '../../errors';
import { planDecision, priceDecision, trialDecision, type PlanDecision, type PriceDecision, type TrialDecision } from '../../financeSmart';
import { Section } from '../../ui/Section';
import { ErrorState, LoadingBlock } from '../../ui/States';
import { useLoader } from '../../ui/hooks';
import { ApprovalsPanel } from './ApprovalsPanel';
import { planTexts, priceTexts, proposalBody, trialTexts, type DecisionTexts } from './text';

type Decision = PriceDecision | PlanDecision | TrialDecision;

function Tile({ icon }: { icon: ReactNode }) {
  return <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text [&>svg]:size-5">{icon}</span>;
}

/** The proposal (waiting or scheduled) that already covers this decision's target, if any. */
function openProposalFor(d: Decision, proposals: readonly FinanceProposalDto[]): FinanceProposalDto | null {
  return (
    proposals.find((p) => {
      if (p.status !== 'proposed' && p.status !== 'scheduled') return false;
      if (p.kind !== d.kind) return false;
      return d.kind === 'plan' && d.plan ? (p.after as { code: string }).code === d.plan.code : true;
    }) ?? null
  );
}

function DecisionCard({
  decision,
  texts,
  icon,
  kicker,
  open,
  busy,
  onPropose,
  onOpen,
  onSetGoal,
}: {
  decision: Decision;
  texts: DecisionTexts;
  icon: ReactNode;
  kicker: string;
  open: FinanceProposalDto | null;
  busy: boolean;
  onPropose: () => void;
  onOpen: (id: string) => void;
  onSetGoal: () => void;
}) {
  const { t } = useTranslation();
  const [sums, setSums] = useState(false);
  const ready = decision.status === 'ready';
  return (
    <li className="flex min-w-0 flex-col rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5" data-decision={decision.kind} data-status={decision.status}>
      <div className="flex items-center gap-3">
        <Tile icon={icon} />
        <span className="text-[13px] font-semibold uppercase tracking-wide text-ink-3">{kicker}</span>
      </div>
      <p className="mt-3.5 text-[15.5px] font-semibold leading-snug text-ink lg:min-h-[7rem]">{texts.reading}</p>
      {texts.number && (
        <div className="mt-3.5 rounded-xl bg-accent-soft px-3.5 py-3">
          <p className="text-[12.5px] font-semibold text-accent-text">{t('console.finance.smart.decisions.suggested')}</p>
          <p className="mt-0.5 text-[26px] font-bold leading-none tracking-[-0.02em] text-ink tnum">{texts.number.big}</p>
          <p className="mt-1 text-[12.5px] text-ink-2">{texts.number.note}</p>
        </div>
      )}
      {texts.why && (
        <p className="mt-3 flex-1 text-[13.5px] leading-relaxed text-ink-2">
          <strong className="text-ink">{t('console.finance.smart.decisions.why')} </strong>
          {texts.why}
        </p>
      )}
      {texts.effect && (
        <p className="mt-2.5 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ok">
          <TrendingUp className="size-4 shrink-0" aria-hidden />
          {texts.effect}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {open ? (
          <Button variant="secondary" className="min-h-11 flex-1" icon={<ArrowRight className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => onOpen(open.id)}>
            {t('console.finance.smart.decisions.openProposal')}
          </Button>
        ) : ready ? (
          <Button variant="primary" className="min-h-11 flex-1" loading={busy} icon={<ArrowRight className="size-4 rtl:rotate-180" aria-hidden />} onClick={onPropose}>
            {t('console.finance.smart.decisions.propose')}
          </Button>
        ) : decision.kind === 'price_per_case' && decision.status === 'no_goal' ? (
          <Button variant="secondary" className="min-h-11 flex-1" onClick={onSetGoal}>
            {t('console.finance.smart.decisions.setGoal')}
          </Button>
        ) : null}
        {texts.sums.length > 0 && (
          <Button variant="ghost" className="min-h-11" aria-expanded={sums} onClick={() => setSums((v) => !v)}>
            {sums ? t('console.finance.smart.decisions.hideSums') : t('console.finance.smart.decisions.seeSums')}
          </Button>
        )}
      </div>
      {open && <Badge tone="warn" className="mt-2 self-start">{t('console.finance.smart.decisions.waiting')}</Badge>}
      {sums && (
        <dl className="m-0 mt-3 rounded-xl bg-surface-2 px-3.5 py-2.5" data-finance="sums">
          {texts.sums.map((s) => (
            <div key={s.label} className="flex items-baseline justify-between gap-3 border-t border-line py-1.5 text-[13px] first:border-t-0">
              <dt className="text-ink-2">{s.label}</dt>
              <dd className="m-0 font-semibold text-ink tnum">{s.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}

/**
 * "Decisions": three readings of the owner's own numbers, each ending in ONE suggested number with its reason and the sums behind it (price per case for the goal he set,
 * the monthly plan from what plan dentists really use, the free cases from how new dentists really behaved). "Propose" only writes a proposal: nothing changes until he approves it below.
 * Where the data is too thin the card says so and suggests nothing. Prices are set in pounds, so these cards always speak pounds.
 */
export function DecisionCards({
  pounds,
  facts,
  proposals,
  hasKeepGoal,
  keepGoal,
  now,
  onProposed,
  onOpen,
  onSetGoal,
}: {
  pounds: FinanceSummaryResponse;
  facts: FinanceFactsResponse;
  proposals: readonly FinanceProposalDto[];
  hasKeepGoal: boolean;
  keepGoal: Parameters<typeof priceDecision>[2];
  now: number;
  onProposed: (p: FinanceProposalDto) => void;
  onOpen: (id: string) => void;
  onSetGoal: () => void;
}) {
  const { t, i18n: active } = useTranslation();
  const lang = active.language;
  const [busy, setBusy] = useState<string | null>(null);
  const decisions = useMemo(
    () => ({ price: priceDecision(pounds, facts, hasKeepGoal ? keepGoal : null, now), plan: planDecision(pounds, facts, now), trial: trialDecision(pounds, facts, now) }),
    [pounds, facts, keepGoal, hasKeepGoal, now],
  );
  const fixed = (lng: 'en' | 'ar') => ({ t: i18n.getFixedT(lng), lang: lng });

  const propose = async (d: Decision) => {
    const body = proposalBody(fixed, d, facts.plans);
    if (!body) return;
    setBusy(d.kind);
    try {
      const made = await adminApi.finance.propose(body);
      toast(t('console.finance.smart.decisions.proposedToast'), { tone: 'ok' });
      onProposed(made);
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const cards: { d: Decision; texts: DecisionTexts; icon: ReactNode; kicker: string }[] = [
    { d: decisions.price, texts: priceTexts(t, lang, decisions.price), icon: <Coins />, kicker: t('console.finance.smart.decisions.kickerPrice') },
    { d: decisions.plan, texts: planTexts(t, lang, decisions.plan, facts.plans), icon: <Calendar />, kicker: t('console.finance.smart.decisions.kickerPlan') },
    { d: decisions.trial, texts: trialTexts(t, lang, decisions.trial), icon: <Gift />, kicker: t('console.finance.smart.decisions.kickerTrial') },
  ];
  return (
    <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 lg:grid-cols-3">
      {cards.map((c) => (
        <DecisionCard
          key={c.d.kind}
          decision={c.d}
          texts={c.texts}
          icon={c.icon}
          kicker={c.kicker}
          open={openProposalFor(c.d, proposals)}
          busy={busy === c.d.kind}
          onPropose={() => void propose(c.d)}
          onOpen={onOpen}
          onSetGoal={onSetGoal}
        />
      ))}
    </ul>
  );
}

export function DecisionsTab({ now, onGoTab }: { now: number; onGoTab: (tab: string) => void }) {
  const { t } = useTranslation();
  const facts = useLoader(() => adminApi.finance.facts(), []);
  const pounds = useLoader(() => adminApi.finance.summary(6, 'EGP'), []);
  const goals = useLoader(async () => (await adminApi.finance.goals()).goals, []);
  const proposals = useLoader(() => adminApi.finance.proposals(), []);
  const [selected, setSelected] = useState<string | null>(null);
  const approvalsRef = useRef<HTMLDivElement>(null);

  // Opening the list may start a change whose day has come: say so once, and read the saved prices again.
  const startedAnnounced = useRef(false);
  useEffect(() => {
    if (!startedAnnounced.current && proposals.data && proposals.data.appliedNow > 0) {
      startedAnnounced.current = true;
      toast(t('console.finance.smart.approvals.startedBySchedule', { count: proposals.data.appliedNow }), { tone: 'ok' });
      void facts.reload();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposals.data]);

  const failed = facts.error ?? pounds.error ?? proposals.error;
  if (failed && (!facts.data || !pounds.data || !proposals.data)) {
    return (
      <ErrorState
        error={failed}
        onRetry={() => {
          void facts.reload();
          void pounds.reload();
          void proposals.reload();
          void goals.reload();
        }}
      />
    );
  }
  if (!facts.data || !pounds.data || !proposals.data) return <LoadingBlock rows={4} />;

  const keepGoal = goals.data?.find((g) => g.kind === 'keep_per_100') ?? null;
  const openApproval = (id: string) => {
    setSelected(id);
    approvalsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };
  const changed = () => {
    void proposals.reload();
    void facts.reload();
  };

  return (
    <div className="flex flex-col gap-6">
      <Section id="finance-decisions" title={t('console.finance.smart.decisions.title')} description={t('console.finance.smart.decisions.subtitle')} actions={<Badge tone="accent">{t('console.finance.smart.decisions.basedOn')}</Badge>}>
        <DecisionCards
          pounds={pounds.data}
          facts={facts.data}
          proposals={proposals.data.proposals}
          hasKeepGoal={keepGoal !== null}
          keepGoal={keepGoal}
          now={now}
          onProposed={(p) => {
            setSelected(p.id);
            void proposals.reload();
          }}
          onOpen={openApproval}
          onSetGoal={() => onGoTab('goals')}
        />
      </Section>
      <div ref={approvalsRef} className={cx('scroll-mt-4')}>
        <ApprovalsPanel proposals={proposals.data.proposals} plans={facts.data.plans} now={now} selectedId={selected} onSelect={setSelected} onChanged={changed} />
      </div>
    </div>
  );
}
