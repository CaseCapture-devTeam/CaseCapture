# Cases & export rules

> **Last updated:** 2026-10-22
> **Scope:** Rules governing on-device cases, photos, learning and exports
> **Mode:** code-only
> **Status:** code-derived, not validated by a person — see ../../_discovery/assumptions-register.md

## Rules

- **Per-user database** — Each user gets a separate IndexedDB named `casecapture_<userId>`; switching accounts closes the old DB. — source: `apps/web/src/storage/db.ts:137`, `apps/web/src/storage/db.ts:152-160`
- **Patient data stays on device** — Cases, photos, notes and snapshots are never uploaded to the server. — source: `CLAUDE.md:23-24`
- **Autosave debounce** — Editor changes are saved 600 ms after the last change; flush on tab hide. — source: `apps/web/src/app/stores.ts:130-133`, `apps/web/src/app/stores.ts:221-223`
- **Undo history cap** — At most 60 states; coalesce window 900 ms for the same key. — source: `apps/web/src/app/stores.ts:127`, `apps/web/src/app/stores.ts:167-168`
- **Snapshot limit** — At most 20 snapshots per case; oldest trimmed. — source: `apps/web/src/features/cases/repo.ts:173-178`
- **Trash purge** — Trashed cases are deleted forever after 30 days. — source: `apps/web/src/features/cases/repo.ts:166-169`
- **Save never regresses sync fields** — `syncId`, `countedAt` and `charge` are preserved/merged forward. — source: `apps/web/src/features/cases/repo.ts:57-64`
- **Duplicate resets charge state** — Duplicating a case gives it a fresh `syncId`, `countedAt` and `charge`. — source: `apps/web/src/features/cases/repo.ts:86-89`
- **Template strips patient data** — Creating a template from a case removes patient info and photos. — source: `apps/web/src/features/cases/repo.ts:93-99`
- **Photo corrections capped** — At most 300 corrections per specialty. — source: `apps/web/src/features/photos/service.ts:75-76`
- **Cover scan limited** — Only the first 24 ordered photos are scanned for a cover image. — source: `apps/web/src/features/cases/CaseCard.tsx:20-36`
- **Export engines lazy-loaded** — pptxgenjs, pdf-lib and tesseract are imported dynamically to avoid first-load cost. — source: `apps/web/src/features/export/generate.ts:46,59,64`
- **PPTX/PDF share one slide plan** — Both outputs replay the same recorded slide operations to avoid drift. — source: `apps/web/src/features/export/pptx/deck.ts:486-489`
- **PDF drops unsupported glyphs** — Arabic shaping is not implemented; unsupported characters are skipped. — source: `apps/web/src/features/export/pdf/render.ts:53-67`
- **Backup restore merges** — Cases merge by `updatedAt`; learning/kv are additive; sync fields preserved. — source: `apps/web/src/storage/backup.ts:117-159`

## Where they're enforced

- Database: `apps/web/src/storage/db.ts`, `apps/web/src/storage/metaDb.ts`.
- Case repo: `apps/web/src/features/cases/repo.ts`.
- Editor state: `apps/web/src/app/stores.ts`.
- Photos: `apps/web/src/features/photos/service.ts`.
- Export: `apps/web/src/features/export/generate.ts`, `apps/web/src/features/export/pptx/deck.ts`, `apps/web/src/features/export/pdf/render.ts`, `apps/web/src/features/export/html/buildCaseHtml.ts`.
- Backup: `apps/web/src/storage/backup.ts`.
