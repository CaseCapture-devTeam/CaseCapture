import type { ContentDoc, ContentDraftResponse, ContentVersionRow } from '@casecapture/shared';
import { authedBlob, authedCall } from '@/features/auth/api';

/**
 * The Owner Console's calls for the content editor (all need the `content.edit` permission).
 *
 * Errors are the shared `ApiError`. A save/import/publish/rollback refused for invalid content has
 * `code === 'invalid_content'` and `fields`: a map `{ 'specialties.items.ortho.problem.0.presets.3': 'duplicate' }`
 * (path → issue code; the first code per path). For every problem with its own sentence, run the SAME check the server
 * runs, on the client: `validateContent(doc)` from `@casecapture/shared` (paths and codes are identical).
 * Other codes: `no_draft`, `no_changes` and `already_current` (409), `not_found` (404).
 */

export interface ContentPlanRef {
  /** Plan code; the free trial is the pseudo plan `trial`. Use these codes in `exportAccess`. */
  code: string;
  name: { en: string; ar: string };
  active: boolean;
}

export const contentAdminApi = {
  /** The draft to edit: the saved draft, else the newest published version, else the built-in content. */
  draft: () => authedCall<ContentDraftResponse>('GET', '/admin/content/draft'),
  /** Save the draft (validated by the server). The version fields of `doc` may be omitted. */
  saveDraft: (doc: Omit<ContentDoc, 'version' | 'publishedAt' | 'note'> & Partial<Pick<ContentDoc, 'version' | 'publishedAt' | 'note'>>) =>
    authedCall<ContentDraftResponse>('PUT', '/admin/content/draft', { doc }),
  /** Throw the draft away and go back to the published content. */
  discardDraft: () => authedCall<ContentDraftResponse>('POST', '/admin/content/draft/discard', {}),
  /** Publish the saved draft as the next version (everyone gets it on their next sync). */
  publish: (note: string) => authedCall<{ version: ContentVersionRow }>('POST', '/admin/content/publish', { note }),
  versions: () => authedCall<{ versions: ContentVersionRow[] }>('GET', '/admin/content/versions'),
  /** A whole earlier version (for preview or "compare with draft"). */
  version: (v: number) => authedCall<{ doc: ContentDoc }>('GET', `/admin/content/versions/${v}`),
  /** Publish an earlier version again as a NEW version. */
  rollback: (version: number, note?: string) =>
    authedCall<{ version: ContentVersionRow }>('POST', '/admin/content/rollback', { version, note }),
  /** The content as a JSON file: `published` = what dentists have, `draft` = what you are editing. */
  export: (source: 'draft' | 'published' = 'draft') => authedBlob(`/admin/content/export?source=${source}`),
  /** Upload a file: it becomes the draft (not published). */
  import: (doc: unknown) => authedCall<ContentDraftResponse>('POST', '/admin/content/import', { doc }),
  /** The plans for the design-access matrix (includes the free trial as `trial`). */
  plans: () => authedCall<{ plans: ContentPlanRef[] }>('GET', '/admin/content/plans'),
};
