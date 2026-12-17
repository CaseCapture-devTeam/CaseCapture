/** Core domain model — shared by the editor, storage, learning and export engines. */

import type { CompositeInfo, EditRecipe } from '@casecapture/shared';

type SpecialtyId = string;
export type CaseStatus = 'draft' | 'active' | 'completed' | 'archived';
export type PhotoKind = 'face' | 'intra' | 'opg' | 'ceph' | 'rad' | 'during' | 'final' | 'profile' | 'steps' | 'diagnosis' | 'unused';

export interface Tag {
  text: string;
  /** Highlighted (yellow) in the generated files. */
  hl: boolean;
}

export interface Finding {
  text: string;
  /** Clinically important — rendered as a red flag. */
  flag: boolean;
}

export interface PlanRow {
  id: string;
  label: string;
  values: string[];
}

export interface Patient {
  name: string;
  age: string;
  dob: string;
  gender: string;
  cc: string;
  fileNo: string;
  /**
   * The patient's WhatsApp number, optional. Only for opening the chat with the patient ("Tell the patient"): it stays on the device (and in the dentist's own
   * Drive backup, like the name) and is never put in a file, the team's shared copy, the patient page or anything sent to our server.
   */
  phone?: string;
}

export interface NotesConfig {
  include: boolean;
  rows: number;
  date: boolean;
  wire: boolean;
  next: boolean;
}

export type OutputFormat = 'pptx' | 'pdf' | 'html';

export interface OutputSettings {
  formats: OutputFormat[];
  theme: string;
  design: string;
  transition: string;
  istyle: string;
  /**
   * The one-tap export style (clinic brand, dark studio, journal, patient-friendly, social stories). It sets the deck AND the web page
   * look together. Missing = no style chosen: the theme, layout and web style above apply exactly as before (every older case).
   */
  style?: string;
  motion: string;
  ifont: string;
  arrange: string;
  bgfx: string;
  /** Language of the slide chrome (titles/labels), independent of the UI language. */
  lang: 'en' | 'ar';
}

interface SlideConfig {
  /** Slide ids in the user's chosen order (unknown ids are appended at their default position). */
  order: string[];
  hidden: string[];
  titles: Record<string, string>;
}

/**
 * The reuse guard's memory of a paid export, kept only on this device. `photoHashes` are 64-bit perceptual hashes
 * (16 hex characters each) of the photos at that moment; they are never sent to the server.
 */
export interface CaseCharge {
  /** 1 = first paid export; a later cycle starts when the free window ended or most photos were replaced. */
  cycle: number;
  chargedAt: number;
  photoHashes: string[];
}

/**
 * A colleague on CaseCapture picked as the specialist of a stage. A snapshot: `name` is what was printed when picked (the stage's `owner` is
 * always the printed text), `userId` is the colleague's account id (never a phone or e-mail), `specialty` their specialty code if they have one.
 */
export interface StageSpecialist {
  userId: string;
  name: string;
  specialty?: string;
  /** When (ms) the dentist tapped "Notify" and the colleague was told (bell notice). Only ever set for THIS colleague: picking someone else, or clearing, drops it. */
  notifiedAt?: number;
}

/** What is typed or picked for one stage of a journey. */
export interface StageSettings {
  /** The printed display name of whoever does the stage ("with Dr ..."); empty = the dentist themself. Typed text, or the name of the picked specialist. */
  owner?: string;
  /** Set when `owner` was picked from the colleagues on CaseCapture; typing text instead removes it. */
  specialist?: StageSpecialist;
  note?: string;
  /** The dentist's own name for this stage in THIS case (at most 80 characters); missing = the standard name (the template's phase label, or the title the stage was added with). */
  title?: string;
}

/**
 * The treatment journey of a case: ordered STAGES with a status on each step. It only ADDS to what the case already holds: the chips of the
 * case's own phases stay in `CaseRecord.steps` (so an older app version keeps working and a merge never loses them). A case without this
 * field is simply "every step planned". Everything reads it through `deriveJourney` (features/cases/journey.ts).
 */
export interface CaseJourney {
  v: 1;
  /** Stage ids in display order; a stage missing from it is appended in its natural order. */
  order?: string[];
  /** Per stage (id `p:<slot>` for a phase of the case's specialty, `x:<id>` for an added stage). */
  stages?: Record<string, StageSettings>;
  /** Step status, keyed `<stageId>|<chipKey(text)>`. A step with no entry is "planned". */
  marks?: Record<string, { s: 'done' | 'skipped'; /** ms, for done */ at?: number }>;
  /**
   * When a tick was taken off again (`<stageId>|<chipKey(text)>` -> ms): the memory that lets two devices of one dentist agree that a step was UN-ticked
   * (without it a tick the other device still holds would come back). Written only by the un-tick, dropped by a new tick, and used only when two copies of
   * the case are merged (`mergeCaseFields`). An older app version ignores it.
   */
  cleared?: Record<string, number>;
  /** Stages added from another specialty: their steps live here (the case's own phases stay in `steps`). */
  added?: Array<{
    id: string;
    specialty: string;
    title: string;
    steps: Tag[];
    /** `false` = a stage the dentist wrote themself with "No suggestions": its step chips offer no presets. Missing = suggest that specialty's steps. */
    suggest?: false;
  }>;
  /** Next visit: `YYYY-MM-DD`, or `YYYY-MM-DDTHH:MM` when the dentist gave a time (typed by the dentist; shown on the patient page). */
  nextVisit?: string;
  /**
   * Photos linked to steps, keyed like `marks` (`<stageId>|<chipKey(text)>`). `id` is a photo of this case, `r` its role in the step: before,
   * during or after. A link to a photo that is gone is skipped when read; the photo itself stays in its category.
   */
  photos?: Record<string, Array<{ id: string; r: 'b' | 'd' | 'a' }>>;
  /**
   * The teeth a step is about, keyed like `marks` (`<stageId>|<chipKey(text)>`): FDI numbers (always FDI, whatever numbering the dentist reads), valid ones
   * only, at most 32 per step, in chart order. They are the clinical vocabulary of the step (like the tooth charts), not patient data.
   */
  teeth?: Record<string, string[]>;
  /**
   * Stages of the case's OWN specialty the dentist removed from THIS case (ids `p:<slot>` only; at most 12). The stage and its steps are not shown,
   * not exported and not on the patient page; the specialty's template is untouched, and "Bring back a removed stage" takes the id out again.
   * An added stage (`x:`) is simply deleted, so it never lands here.
   */
  hidden?: string[];
  /**
   * Which problem each step is for, keyed like `marks` (`<stageId>|<chipKey(text)>`): the point keys of the problems it answers (the keys of `pointKinds` / `problemPlans`, see features/cases/pointPhotos.ts), or
   * `['*']` for "the whole treatment". An EMPTY list is the dentist's "Not now" (the step stays unlinked and the app stops asking). A step with no entry here is linked by what the plan already says
   * (see features/cases/cycle/stepLinks.ts) or not at all. It lives in the journey on purpose: it follows its step when the step is renamed, moved, removed, copied or merged, exactly like its tick, its teeth and its photos.
   */
  for?: Record<string, string[]>;
  /**
   * What care the patient page gives AFTER a ticked step, when the dentist said so (keyed like `marks`): `extraction`, `implant`, `rct` = that aftercare; `none` = no aftercare. A step with no entry is read
   * by its words (features/patientPage/retention/stepKinds.ts). It lives in the journey so it follows its step (rename, move, remove, copy, merge) like its tick. An older app version ignores it.
   */
  careKind?: Record<string, 'extraction' | 'implant' | 'rct' | 'none'>;
  /** Only ever `true`: the dentist switched "Show what each step is for" on (the files and the patient page print "for <problem>" under each step). Absent = off. */
  showFor?: true;
}

/** A photo linked to a diagnosis point: `t` is the tooth (FDI) it was taken for, when there is one. */
export interface PointPhotoRef {
  id: string;
  t?: string;
  /**
   * "Which tooth is this photo?" is still to be asked: the photo came from a point that was split into one row per tooth, and it names no tooth. The Diagnose list asks once (the dentist taps a
   * tooth, or "Neither"); the answer removes the mark. An older app version drops the mark, and then simply does not ask.
   */
  q?: true;
}

/**
 * The photos of the case's DIAGNOSIS POINTS, on top of the case (an older app version ignores the field). A point key is `i:<tool>|<item id>` for a finding
 * the clinical records wrote (a tooth-chart finding is `i:teeth|caries.deep`, or `i:teeth|caries.deep@16,46` when the option has several rows, one for the teeth chosen together: see features/cases/toothRows.ts) and `c:<chipKey(text)>` for a finding or problem the dentist typed himself.
 * One photo may sit on several points (at most 8) and, independently, on one treatment step; one point holds at most 40 photos. A link to a photo that is gone
 * is skipped when read; a point that no longer exists keeps its links (nothing is destroyed by a passing state). Everything reads it through
 * `diagnosisPoints` (features/cases/pointPhotos.ts).
 */
export interface PointPhotos {
  v: 1;
  points: Record<string, PointPhotoRef[]>;
}

/**
 * The dentist's own decision that a diagnosis point is a FINDING ('f': a normal or neutral state that waits for no treatment) or a PROBLEM ('p'), keyed by the same
 * point keys as `PointPhotos`. Only a flip the dentist made is stored (a flip writes its value and never deletes it); the app's own guess is never stored. An older
 * app version ignores the field and keeps it. Everything reads it through `parsePointKinds` (features/cases/pointKinds.ts).
 */
export interface PointKinds {
  v: 1;
  k: Record<string, 'f' | 'p'>;
}

/**
 * The treatments the dentist chose for a problem that is not tied to a tooth ("Increased overjet", "Gummy smile"), keyed by the same point keys as `PointKinds`. One problem takes
 * several treatments. Each item names the plan line (`row` + `value`, as in `plan`) and the step the choice made (`step`, found again by its words wherever the step sits now);
 * `guess` marks a stage the app only guessed. `at` is when the list last changed: two devices merge per problem and the later one wins (an emptied list stays as a note, so a removal
 * reaches the other device). An older app version ignores the field and keeps it. Everything reads it through `parseProblemPlans` (features/cases/problemPlans.ts).
 */
export interface ProblemPlanItem {
  row: string;
  value: string;
  step?: string;
  guess?: true;
  /**
   * Only for a TOOTH treatment chosen for a problem that has no teeth (the problem pop-up asked "Which teeth?"): the plan-chart option (`crown.zirconia`) and the teeth it went on, so
   * the treatment can be taken off the chart again and the pop-up shows it as chosen. A whole-mouth treatment has neither. An older app version ignores both and keeps them.
   */
  item?: string;
  teeth?: string[];
  /**
   * Only for a link to a step that already existed ("Treated by steps already planned"): the problem is answered by that step, and nothing was written for it, so taking the link away
   * never takes the plan line or the step out. An older app version ignores it and keeps it.
   */
  link?: true;
}
export interface ProblemPlan {
  items: ProblemPlanItem[];
  at: number;
  /** "Not treating this": the dentist decided this problem gets no treatment, so it stops waiting (it is not counted as still to plan). Cleared when a treatment is chosen. */
  skip?: true;
  /** Only for a reading of a clinical tool: "Remove from the list" for a reading, which stays in the records but is no longer a problem of this case. */
  hide?: true;
  /** Only for a reading of a clinical tool (key `r:<tool>|<field>`): its words and its tool's title when the treatment was chosen, so it can still be told after the reading is back in its norm. */
  label?: string;
  group?: string;
}
export type ProblemPlans = Record<string, ProblemPlan>;

/** Growing or adult, and when the dentist said so (the newer answer wins when two devices merge). */
export interface OrthoGrowth {
  v: 'growing' | 'adult';
  at: number;
}

/**
 * The patient's living page for a case ("Your treatment journey"). It lives INSIDE the case on purpose: the case exists only on the dentist's
 * devices and in their own backup, so any of their devices can update the same link, and nothing new reaches our server. The `key` opens the
 * encrypted page and is the only copy of it: whoever holds the case holds the link. A copy of the case (duplicate, template) never carries it.
 */
export interface CasePatientPage {
  /** The server's id of the page (16 url-safe characters). */
  id: string;
  /** The AES key, 43 characters of base64url; it travels only in the link after the `#`. */
  key: string;
  /**
   * Kept for an OLDER app version that reads the same case from Drive: a page used to be written in ONE language. Since the patient switches the language on
   * the page itself, this app always writes 'en' here (and `say` = the English edits). An old record's `lang` is the language its `say` belongs to.
   */
  lang: 'ar' | 'en';
  /** The photos on the page (ids of this case's photos). */
  photoIds: string[];
  /** The patient's first name is on the page. */
  showName: boolean;
  /** The dentist's own wording for a line of the page, by line key (see features/patientPage/content.ts): ONE language, the one `lang` names (see `sayBy`). */
  say: Record<string, string>;
  /**
   * The dentist's own wording per language of the page. Every page this app writes has it; a page made before the patient could switch the language has
   * none, and its `say` then belongs to its `lang` (see `saysOf` in features/patientPage/model.ts).
   */
  sayBy?: { en?: Record<string, string>; ar?: Record<string, string> };
  /** Only ever `false`: the dentist switched "Show the teeth chart" off. Absent = the "Your teeth" section shows whenever there are teeth to show. */
  teeth?: false;
  /**
   * Only ever `true`: the dentist switched "Show the specialists' names" on (the stages say "with Dr …"). Absent = off. A page made before this switch
   * existed has no field, so it counts as off: its next update takes the names off the page (and the "update the page" prompt shows until then).
   */
  specialists?: true;
  /**
   * Only ever `true`: the dentist switched "Show the treatment team" on (a small "Your treatment team" section: the names of the dentists on a shared case and
   * the stages each looks after). Absent = off, unlike the files, which carry the team by default.
   */
  team?: true;
  createdAt: number;
  updatedAt: number;
  /** Fingerprint of the content that was last uploaded (without times), to tell whether anything changed since. */
  hash: string;
  /**
   * Set (ms) while the dentist has the page SWITCHED OFF: the page, its link and its key stay on the case (one patient = one link, for good) and "Switch the page on" uploads it again
   * under the same address. Absent = the page is on (or was never switched off).
   */
  stoppedAt?: number;
  /**
   * Only ever `false`: the dentist switched "Keep this page up to date by itself" off. Absent = on (every page, old and new): the lead's device sends the page again by itself about 15 seconds after
   * the case changed (a step, a photo, a colleague's work the lead folded in), free of charge and under the same link. Part of the page, so it travels with it between the dentist's devices.
   */
  auto?: false;
}

/**
 * What this device knows about the case's patient-page charge (a patient page costs one case, ONCE per case; updating, stopping and making the page
 * again are free for ever). It lives on the case, not inside `patientPage`, because stopping a page takes `patientPage` off the case and the memory
 * of having paid must survive that. `chargedAt` = the server confirmed the charge (ms). `legacy` = the case had a page before pages cost a case and
 * has not yet been registered with the server: the next page made for it asks the server to swap one of the account's "grandfathered" tokens for it.
 * No money is stored here, only that it was paid.
 */
/** The photo the dentist picked for the chat link card, and the moment it was picked (ms; stamped automatically, no per-case tick). See `CaseRecord.previewPhoto`. */
export interface CasePreviewPhoto {
  /** The id of one of this case's photos (any category). */
  id: string;
  /** When the photo was picked. */
  at: number;
}

export interface CasePatientPageCharge {
  chargedAt?: number;
  legacy?: true;
}

/**
 * A case this dentist (the LEAD) shares with colleagues as a team case: end-to-end encrypted, the server holds ciphertext only. It lives INSIDE the
 * case on purpose (like `patientPage`): any of the lead's devices can keep the shared copy up to date, and nothing readable reaches our server.
 * The `key` is the only copy on the lead's side (a member keeps theirs in the per-user kv) and is NEVER sent to the server: it travels only in the
 * invite link after the `#`. A copy of the case (duplicate, template) never carries it.
 */
export interface CaseTeam {
  /** The server's id of the team case (16 url-safe characters). */
  id: string;
  /** The AES key, 43 characters of base64url. Never leaves the lead's and the members' devices except inside an invite link's fragment. */
  key: string;
  /** The patient's name and details are in the shared copy (the lead switched "Show the patient's name and details" on). */
  showPatient: boolean;
  /** Colleagues may export the shared case. */
  allowExport: boolean;
  /** ms epoch the case was first shared. */
  sharedAt: number;
  /** ms epoch of the last time THIS device published the shared copy. */
  publishedAt: number;
  /** Fingerprint of the content that was last published (without the journal position and the time), to tell whether anything changed since. */
  hash: string;
  /** The highest journal entry `seq` this lead's device has already applied to the real case (a second lead device never replays it). */
  appliedSeq: number;
}

/**
 * What this device knows about the case's team-case charge (sharing a case costs one case, ONCE per case; stopping, sharing again, and adding or
 * removing colleagues are free). It lives on the case, not inside `team`, because stopping takes `team` off the case and the memory of having paid
 * must survive that. `chargedAt` = the server confirmed the charge (ms). No money is stored here, only that it was paid.
 */
export interface CaseTeamCharge {
  chargedAt?: number;
}

/**
 * What this device knows about the case's VIDEO charge (a case video costs one case, ONCE per case; the dentist's first video is free; making the same video again
 * is free). `chargedAt` = the server confirmed the charge (ms). No money is stored here, only that it was paid. It lets a video be made again with no connection.
 */
export interface CaseVideoCharge {
  chargedAt?: number;
}

/**
 * What the dentist chose in the case video STUDIO for this case, kept on the case so reopening the studio shows the same choices on every device (it is part of the case,
 * backed up and merged like the rest; it never reaches our server). `at` = when it was last changed (ms), so two devices keep the later one. The words in `edits` are only
 * ever the dentist's own lines for the video; they are checked by the identity guard whenever they are used.
 */
export interface CaseVideoStudio {
  at: number;
  format?: 'story' | 'square' | 'wide';
  style?: 'clean' | 'bold' | 'elegant' | 'warm' | 'words' | 'journey' | 'phone' | 'documentary';
  length?: 'short' | 'full' | 'story';
  mood?: 'calm' | 'uplifting' | 'cinematic' | 'energetic' | 'none';
  /** Draw "Made with CaseCapture" on the closing card. Missing = yes. */
  brandLine?: boolean;
  /** The animated dentist and patient open and close the film. Missing = no. */
  characters?: boolean;
  edits?: {
    off?: string[];
    on?: string[];
    text?: Record<string, string>;
    photoOrder?: Record<string, string[]>;
    cover?: string | null;
    wipe?: { before?: string; after?: string };
  };
}

/** When the dentist last moved this case to the trash (`on: true`) or brought it back (`on: false`). Set only by those two actions, never by a save. */
export interface CaseTrashAct {
  at: number;
  on: boolean;
}

/**
 * Only on the made-up SAMPLE case a newcomer opens to see what CaseCapture makes (features/sample). Its presence IS the mark: a sample stays on this device
 * (no backup, no live mirror, no usage fingerprint, no share link), exports free of charge with a "SAMPLE" mark on every page, and counts for nothing
 * (levels, streaks, goals). It travels with a copy of the case (a duplicate of a sample is a sample) and an older app version simply ignores it.
 * `v` is the version of the recipe format the sample was built from, `at` when it was built (ms), `story` which specialty's recipe it follows.
 */
interface CaseSample {
  v: 1;
  at: number;
  story: string;
}

export interface CaseRecord {
  id: string;
  specialty: SpecialtyId;
  status: CaseStatus;
  patient: Patient;
  doctor: string;
  casetype: string;
  findings: Finding[];
  /** Problem-list columns, keyed by column index ("0".."3"). */
  problem: Record<string, Tag[]>;
  /** Treatment phases, keyed by phase index ("0".."2"). */
  steps: Record<string, Tag[]>;
  /** The treatment journey on top of `steps` (stage owners, step status, added stages). Missing = nothing marked yet. */
  journey?: CaseJourney;
  /** The photos of the diagnosis points (key findings and problem list). Missing = no photo on any point. */
  pointPhotos?: PointPhotos;
  /** The points the dentist flipped between finding and problem. Missing = every point is as the app guesses. */
  pointKinds?: PointKinds;
  /** The treatments chosen for the problems that are not tied to a tooth. Missing = none chosen. */
  problemPlans?: ProblemPlans;
  /** Orthodontics: the dentist said the patient is growing or an adult (the suggestions of "Choose a treatment" follow it). Missing = not asked yet. See features/cases/orthoGrowth.ts. */
  orthoGrowth?: OrthoGrowth;
  /** When chips appeared and were removed on this device's editor (see `ChipLog`). Device-to-device only: never in a shared copy, an export or anything sent to our server. */
  chipLog?: ChipLog;
  plan: PlanRow[];
  /** Rationale per plan value, keyed by justifyKey(label, value). */
  justify: Record<string, string>;
  notes: NotesConfig;
  /** Specialty clinical widgets (tooth chart, ceph table…), keyed by widget id. */
  widgets: Record<string, unknown>;
  /** The visits the dentist named or created by hand; the other visits are found by the day of their photos (see features/photos/phase). Missing = none. */
  visits?: CaseVisit[];
  heroId: string | null;
  beforeIds: string[];
  afterIds: string[];
  output: OutputSettings;
  slides: SlideConfig;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  /**
   * When the dentist last REALLY edited the case, kept only after an automatic save (a page brought up to date, a charge memory ...) moved `updatedAt` without an edit.
   * Valid only while `autoAt === updatedAt`; read through `editedOf` (domain/edited.ts), never directly. Missing = the case counts as edited at `updatedAt`.
   */
  editedAt?: number;
  /** The `updatedAt` that the automatic save wrote (see `editedAt`). */
  autoAt?: number;
  deletedAt: number | null;
  /**
   * The trash as its own fact (see `CaseTrashAct`): the memory of WHEN the dentist last trashed or restored the case, so that two copies of the case
   * meeting (two devices) agree on the later of the two actions whatever else was saved meanwhile. `deletedAt` stays what the screens read.
   * Missing = never trashed or restored on a version that keeps it.
   */
  trashAct?: CaseTrashAct;
  /**
   * When the dentist deliberately brought this case back from a FILE (importing a backup) after it had been deleted for good. A deletion note beats
   * every copy of a case, except one whose `revivedAt` is later than the note's time. Set by nothing else.
   */
  revivedAt?: number;
  /** Last successful export (for the library "exported" badge). */
  exportedAt: number | null;
  /** First time a generated file of this case was downloaded, shared or opened (for the getting-started checklist). */
  sharedAt?: number | null;
  /** Id of this case's folder in the dentist's Google Drive, once backed up. Device-only bookkeeping: never written to Drive or to a backup file. */
  driveFolderId?: string | null;
  /** The case's `updatedAt` as it was when it was last fully copied to Drive; the case is waiting for backup while `updatedAt` is newer. Device-only. */
  driveSyncedAt?: number | null;
  /** `1` while `updatedAt` is newer than `driveSyncedAt` (the case waits for backup), else `0`. Kept by database hooks (`storage/dirty.ts`); indexed; device-only, never written to Drive or a file. */
  dirty?: 0 | 1;
  /**
   * Random UUID that stands for this case in the anonymous usage events sent to the server (the local `id` is not
   * a UUID and must never change). Filled in by the database upgrade and, for anything older, by `ensureSyncId`.
   */
  syncId?: string;
  /** When this case was counted against the licence (first export, or creation on the "create" rule). null = not yet. */
  countedAt?: number | null;
  /** The latest paid export (see `CaseCharge`). Missing on cases counted before the wallet existed. */
  charge?: CaseCharge | null;
  /** The patient's living page, once made (see `CasePatientPage`). */
  patientPage?: CasePatientPage;
  /** The dentist's confirmation that this patient agreed to share personal content, and what it covered (see features/agreement). */
  patientConsent?: { at: number; sig: string };
  /**
   * Only ever `false`: the dentist switched "Keep this page up to date by itself" off for the case's SHARED CASE link. Absent = on. It lives on the case (not with the link's key, which stays on
   * one device) so every device of the dentist agrees.
   */
  shareAuto?: false;
  /**
   * CHAT LINK PREVIEW (a stated exception in CLAUDE.md rule 7): the photo the dentist picked for the card a chat app shows when the case's shared link or patient page is pasted into a chat (a face photo only after the case agreement is confirmed),
   * and when it was picked (older cases carry the time of the old tick). Absent = no photo: the cards are branded, with no photo at all. A copy of the case never carries it (the patient's consent belongs to this case).
   */
  previewPhoto?: CasePreviewPhoto;
  /** Whether this case's patient page has been charged (see `CasePatientPageCharge`). Missing = never made, or made before pages cost a case (then `patientPage` exists). */
  patientPageCharge?: CasePatientPageCharge;
  /** The team case this case is shared as, while it is shared (see `CaseTeam`). The key in it is the only copy on the lead's side and is never sent to the server. */
  team?: CaseTeam;
  /** Whether this case's team sharing has been charged (see `CaseTeamCharge`). Missing = never shared. */
  teamCharge?: CaseTeamCharge;
  /** Whether this case's video has been charged (see `CaseVideoCharge`). Missing = no video made yet. */
  videoCharge?: CaseVideoCharge;
  /** Whether the CaseCapture line was removed from this case's video and that was paid for (same shape as `videoCharge`). Missing = the line was never removed. */
  videoCleanCharge?: CaseVideoCharge;
  /** The studio's choices for this case's video (see `CaseVideoStudio`). */
  videoStudio?: CaseVideoStudio;
  /** Set only on the made-up sample case (see `CaseSample`). Never set by any other action; tolerant: anything but an object is "not a sample". */
  sample?: CaseSample;
  /** Reference lines for the final slide of the journal export style (one per line, edited on the export page). Missing = the placeholder lines. */
  references?: string[];
}

/**
 * The memory of WHEN a chip (a step, a finding, a problem chip, a plan value) appeared in a case and when it was removed, written only by the editor's own actions
 * (see `noteChipChanges`) and used only when two copies of one case meet (`mergeCaseFields`): without it a chip one device REMOVED cannot be told apart from one the other
 * device ADDED. Keys end with `chipKey(text)`: `s:<slot>|k` (a step of the case's own phases), `x:<stageId>|k` (a step of an added stage), `f|k` (a finding),
 * `p:<column>|k` (a problem chip), `v:<rowId>|k` (a plan value); and two more for what is not a chip: `g:<stageId>` (a whole added stage) and `r:<rowId>` (a whole plan row). Times in ms. At most the newest 300 entries of each map are kept. An older app version ignores it.
 */
export interface ChipLog {
  v: 1;
  born?: Record<string, number>;
  gone?: Record<string, number>;
}

/** When in the treatment a photo was taken: at the start (records), during (a visit), or the final records. */
export type PhotoPhase = 's' | 'd' | 'f';

/** One visit of a case (the photos of a "During" phase are grouped by it). `label` is an optional name ('' = just "Visit N"); `date` is the day of the visit (ms, local midnight). */
export interface CaseVisit {
  id: string;
  label: string;
  date: number;
}

export interface PhotoRecord {
  id: string;
  caseId: string;
  name: string;
  category: string;
  order: number;
  cover: boolean;
  w: number;
  h: number;
  /** Export-size image (≤ 2560px JPEG/PNG). */
  blob: Blob;
  /** 480px thumbnail for the UI. */
  thumb: Blob;
  mime: string;
  createdAt: number;
  /** When the picture was TAKEN (ms), read from the camera's own date inside the file; missing = unknown (never the file's "last modified", which chat apps rewrite). */
  takenAt?: number;
  /** Start, during or final records. Missing = not placed yet (the Photos step asks once). With `visit` for 'd' (see `CaseRecord.visits`). */
  phase?: PhotoPhase;
  /** The visit (a `CaseVisit` id, or the automatic id of a day, `d:YYYY-MM-DD`) of a photo whose phase is 'd'. */
  visit?: string;
  /** Pixel features used by the classifier (kept so corrections can be learned). */
  features?: number[] | null;
  /** Category the classifier originally suggested. */
  autoCategory?: string;
  /**
   * The sorter was NOT sure where this photo goes: it waits in "Not sorted yet" (top of the Photos step) until the dentist chooses. `category` is only where it is filed meanwhile
   * (the sorter's best guess, so a file made before the choice is still sensible). Any choice of a category (or "keep") removes the mark; it travels with the photo to the dentist's other devices.
   */
  unsure?: boolean;
  /** The photo's fingerprint (64 numbers in text form; see features/photos/sorter/embed.ts), made on the device when the photo was added or first sorted by hand. Never the picture. */
  embed?: string;
  /** The sorter's extra numbers for the shared brain (colour measurements, the face check's numbers, the frame's shape; see packages/shared/src/sorterBrain.ts `extrasOf`). Never the picture. */
  extra?: number[];
  /** This photo already taught the shared sorter that it was sorted right (a "silent yes" at export): it is not sent again. */
  taught?: boolean;
  /** The shared brain placed this photo: leaving it there does not teach the brain (it would only learn its own answers). */
  autoByBrain?: boolean;
  driveFileId?: string | null;
  /** When this photo's details last changed (added, moved to another category, reordered, cover on/off, image replaced). Missing only on photos from before the v5 database upgrade, which fills it from `createdAt`. */
  updatedAt?: number;
  /** 64-bit fingerprint (16 hex characters) of the ORIGINAL thumbnail, worked out once when the photo was added. Used by the reuse guard; never sent to the server. */
  hash?: string;
  /**
   * The full image is not on this device yet: it was restored from Google Drive and only the thumbnail has been downloaded.
   * `blob` then holds the thumbnail (so everything that shows a picture keeps working, at low quality). Never uploaded as a
   * full image, never overwrites a full image; `ensureFullPhotos` (features/drive/fullPhotos.ts) downloads the real one.
   */
  pending?: boolean;
  /** The thumbnail was not in Google Drive when this photo was restored: `thumb` is a neutral placeholder, to be fetched again later. Never uploaded. */
  thumbPlaceholder?: boolean;
  /**
   * IN-MEMORY ONLY: the device-only display copy of the thumbnail (plain bytes, not a Blob), attached to a photo loaded for a screen by `withTiny`
   * (features/photos/tinyStore.ts) from the `photoTiny` table. Chrome keeps every stored Blob as a separate file and on some tablets reading those
   * files gets stuck; the copy lets the screens still draw the thumbnail (`thumbUrl`). It is NEVER stored in the `photos` table (strip it with
   * `withoutTiny` before any write) and never leaves the device. `thumb` itself is unchanged.
   */
  tiny?: ArrayBuffer;
  /** The mime type of `tiny`. */
  tinyType?: string;
  /** What `tiny` was made from (`thumbKey`): when the thumbnail changes this no longer matches and the copy is not used. */
  tinyOf?: string;
  /**
   * The untouched picture (the ≤2560px image as it was when first added), kept only once the photo has been edited. `blob` and
   * `thumb` always hold the RENDERED result, so everything that shows or exports a picture needs no knowledge of editing; this is
   * only for "edit again" and "reset to original". Travels with the photo to Google Drive and into a .ccbackup file.
   */
  orig?: Blob;
  /** How `orig` was turned into `blob` (rotate, crop, brightness, annotations). Present exactly when `orig` is. */
  edit?: EditRecipe;
  /** This photo is a before/after picture made from two other photos of the case (see `BeforeAfterDialog`). Its own picture is `blob`. */
  composite?: CompositeInfo;
  /** When this photo was last copied to the dentist's Google Drive. */
  driveSyncedAt?: number | null;
  /** What was uploaded to Drive for this photo (sizes of the full image and thumbnail, dimensions, type). Lets a change that only moved or renamed the photo skip uploading the picture again. */
  driveSig?: string | null;
}

/**
 * A note that a case or a photo was deleted for good, kept so that a restore or a sync from another copy does not bring it
 * back. `id` is `${kind}:${refId}`. Holds only ids and a time, never patient data.
 */
export interface Tombstone {
  id: string;
  kind: 'case' | 'photo';
  /** The id of the deleted case or photo. */
  refId: string;
  /** The case the item belonged to (the case itself for a case tombstone). */
  caseId: string;
  /** When it was deleted (ms epoch). */
  at: number;
  /** A case deleted for good: the dentist also chose to move the patient's folder in Google Drive to the bin. Carried with the deletion so the backup does it on its next pass. */
  trashDriveFolder?: boolean;
}

export const tombstoneId = (kind: Tombstone['kind'], refId: string) => `${kind}:${refId}`;

export interface Snapshot {
  id: string;
  caseId: string;
  at: number;
  label: string;
  data: CaseRecord;
}

export const justifyKey = (label: string, value: string) =>
  `why_${String(label).toLowerCase().trim()}__${String(value).toLowerCase().trim()}`;
