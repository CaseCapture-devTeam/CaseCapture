import type { CaseRecord } from '@/domain/types';
import type { StageView, StepStatus } from '@/features/cases/journey';
import type { CycleView } from '@/features/cases/cycle/useCycleView';
import type { ChartEditDraft } from '../charts/types';
import type { ProposalView, TeamView } from '../journal';
import type { ActivityRow } from '../activity';
import type { SharedCase, SharedPhoto } from '../store';

/**
 * The five parts of the page, in the order of the chain row: the overview, the three chapters of the connected flow (the same Diagnose, Plan and Track as the case
 * editor), and the activity. The address carries the open one (`?tab=track`). The photos are not a tab: the photo bar's "All" opens them in a dialog.
 */
export const TAB_IDS = ['overview', 'diagnose', 'plan', 'track', 'activity'] as const;
export type TabId = (typeof TAB_IDS)[number];

/** The three chapters among the tabs, in order. */
export const CHAPTER_TABS = ['diagnose', 'plan', 'track'] as const satisfies readonly TabId[];
export type ChapterTab = (typeof CHAPTER_TABS)[number];
export const isChapterTab = (v: TabId): v is ChapterTab => (CHAPTER_TABS as readonly string[]).includes(v);

/** The old names of the tabs (the page had Journey, Records and Photos before the chapters): bell notices, e-mails, push alerts and older links still use them. `photos` opens the Overview (and the page opens the photos dialog on it). */
export const TAB_ALIASES: Readonly<Record<string, TabId>> = { journey: 'track', records: 'diagnose', photos: 'overview' };

export const isTabId = (v: unknown): v is TabId => typeof v === 'string' && (TAB_IDS as readonly string[]).includes(v);

/** The tab an address asks for (`?tab=…`): a current name, or an old one; anything else is null (the page then opens the Overview). */
export const tabFromParam = (v: string | null | undefined): TabId | null => (isTabId(v) ? v : typeof v === 'string' && Object.hasOwn(TAB_ALIASES, v) ? TAB_ALIASES[v]! : null);

/** What a stage card can ask the page to do (the sheets and dialogs live at page level). */
export interface StageActions {
  /** Writes the step's new status; true when it was saved (a failed write is put back and already told to the viewer). */
  tick: (stage: StageView, step: StageView['steps'][number], status: StepStatus) => Promise<boolean>;
  comments: (stage: StageView) => void;
  suggest: (stage: StageView) => void;
  addPhoto: (stage: StageView) => void;
  /** Opens the lightbox on `list`; `caption` (a finding's words) replaces the picture's own caption for every picture of this opening. */
  openPhoto: (list: SharedPhoto[], index: number, caption?: string) => void;
  waitingNote: (p: SharedPhoto) => string | undefined;
}

/** Everything the parts of the page read. Built once per render by `SharedCaseView`; what a person may do comes from `view` (the team rules), never from the screen. */
export interface PageData {
  /** The page is shown inside another company's system through the link for another app: no tour, no leaving, plan edits go in by themselves. */
  link?: boolean;
  teamCaseId: string;
  c: SharedCase;
  view: TeamView;
  viewerId: string;
  lang: 'en' | 'ar';
  /** Prints a step, plan line or finding the APP wrote in the language in use (what the dentist typed comes back as it is). DISPLAY ONLY: every key, tick, comment and write keeps the stored text. */
  say: (text: string) => string;
  /** The same for a problem the app works out live from the charts (the rows of "Problems and their treatment"). */
  sayDerived: (text: string) => string;
  isLead: boolean;
  leadName: string;
  /** The stages a contributor may tick and add photos to, in journey order (empty for the lead, a viewer, and a contributor with no stage). */
  myStages: StageView[];
  actions: StageActions;
  /** The lead decides on a suggestion (the page writes the decision and, when accepted, changes the case). */
  decide: (p: ProposalView, decision: 'accepted' | 'declined', note: string) => Promise<boolean>;
  /** A colleague who may edit the tooth charts sends ONE batch (a pop-up session). Resolves its id, or null when it could not be saved (already told to the viewer). */
  writeChart: (batch: ChartEditDraft) => Promise<string | null>;
  /** The lead approves or refuses a colleague's tooth-chart batch. Resolves whether it worked (a failure is already told to the viewer). */
  decideChart: (chartId: string, decision: 'accepted' | 'declined', note?: string) => Promise<boolean>;
  /** The name of the stage (or plan row) a suggestion is about. */
  whereOf: (p: ProposalView) => string;
  /** The activity feed, newest first. */
  feed: ActivityRow[];
  goTab: (tab: TabId) => void;
  /** Opens the Overview and brings what waits for the lead's decision into view. */
  review: () => void;
  /** Opens the Track tab and brings the stage into view. */
  goStage: (stageId: string) => void;
  /**
   * The case as the chapters count it: the lead's shared copy with the tooth-chart edits that were approved but have not reached that copy yet folded in (they already
   * look part of the chart), and WITHOUT the ones still waiting for the lead (they are drawn marked, but are not part of the case until he approves them).
   */
  chainBody: CaseRecord;
  /** The connected flow's numbers for this case, from `chainBody` and the team's live journey (colleagues' ticks included). */
  cycle: CycleView;
  /** Where the lead edits this chapter in his own case, when the case is on this device and the viewer is the lead; null for everyone else. */
  editHref: (chapter: ChapterTab) => string | null;
  /** The id of the lead's own case on this device, when the viewer is the lead and it is here (what `editHref` goes to); null for everyone else. */
  leadCaseId: string | null;
}
