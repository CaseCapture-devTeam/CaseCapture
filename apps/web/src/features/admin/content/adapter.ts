import type { SpecialtyContent } from '@casecapture/shared';

/**
 * Everything the specialty editor tabs (problem list, steps, plan, findings, case types, photos ...) need to know about
 * WHERE the specialty being edited lives, so the same tabs serve two screens:
 *  - the Owner Console, where the draft is kept by the console's editor store and published to every dentist;
 *  - "My specialty templates", where the draft is kept in a session that saves it to the dentist's own database.
 * A tab only reads and changes the draft through this object; it never imports a store.
 */
export interface SpecialtyDraftAdapter {
  /** The specialty being edited (the current draft). */
  sp: SpecialtyContent;
  /** `specialties.items.<id>`: the start of every field's path in `issues`. */
  base: string;
  /** The first problem the checker found per field path (`path -> code`). */
  issues: Record<string, string>;
  /** Change the draft. The function gets the current draft and returns the next one (it must not change its input). */
  update: (fn: (sp: SpecialtyContent) => SpecialtyContent) => void;
  /** False = the screen shows the draft but nothing may change (the tabs' fields are wrapped as disabled). */
  canEdit: boolean;
  /** The language the editing person is using (names are shown in it). */
  language: 'en' | 'ar';
  /** The only enabled specialty: it cannot be switched off (owner's Basics tab only). */
  lastEnabled?: boolean;
  /** Show the technical id of a photo category. The owner needs it; a dentist never does (ids are made for them). Default: shown. */
  showCategoryIds?: boolean;
}
