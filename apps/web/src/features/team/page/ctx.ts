import type { StageView, StepStatus } from '@/features/cases/journey';
import type { ChartEditDraft } from '../charts/types';
import type { ProposalView, TeamView } from '../journal';
import type { ActivityRow } from '../activity';
import type { SharedCase, SharedPhoto } from '../store';

/** The five parts of the page, in the order of the tab bar. The address carries the open one (`?tab=journey`). */
export const TAB_IDS = ['overview', 'journey', 'records', 'photos', 'activity'] as const;
export type TabId = (typeof TAB_IDS)[number];

export const isTabId = (v: unknown): v is TabId => typeof v === 'string' && (TAB_IDS as readonly string[]).includes(v);

/** What a stage card can ask the page to do (the sheets and dialogs live at page level). */
export interface StageActions {
  /** Writes the step's new status; true when it was saved (a failed write is put back and already told to the viewer). */
  tick: (stage: StageView, step: StageView['steps'][number], status: StepStatus) => Promise<boolean>;
  comments: (stage: StageView) => void;
  suggest: (stage: StageView) => void;
  addPhoto: (stage: StageView) => void;
  openPhoto: (list: SharedPhoto[], index: number) => void;
  waitingNote: (p: SharedPhoto) => string | undefined;
}

/** Everything the parts of the page read. Built once per render by `SharedCaseView`; what a person may do comes from `view` (the team rules), never from the screen. */
export interface PageData {
  teamCaseId: string;
  c: SharedCase;
  view: TeamView;
  viewerId: string;
  lang: 'en' | 'ar';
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
  goStage: (stageId: string) => void;
}
