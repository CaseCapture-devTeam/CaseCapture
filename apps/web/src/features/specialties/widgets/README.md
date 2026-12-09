# Clinical tools (the "Clinical records" step)

A **tool** is one clinical record of the case editor: the tooth chart, the cephalometric table, an implant site plan…
Every tool lives in **its own file** under `tools/` and registers itself. Four people can add tools at the same time
without touching the same lines.

```
widgets/
  tools/<id>.tool.ts        one file per tool: schema, norms, review rules, slide config   (you add this)
  registry.ts               finds every tools/*.tool.ts by itself (nothing to edit) and loads a tool only when a case needs it
  tool.ts                   what a tool is (types) and `schemaTool()`
  schema.ts                 the engine: parse, interpret, tables, chips (pure, no React)
  context.ts, inputs.ts     patient sex/age, norm lookups, typed inputs (other tools, choices)
  SchemaWidgetEditor.tsx    the one generic form every schema tool uses
  editors.tsx               loads forms on demand (the Clinical step is lazy)
  schemaKeys.ts + .json     the "keys never move" check
  norms.ts, normsDoc.ts     gather the tools' norms into docs/clinical-norms.md
```

## How to add a clinical tool

1. **The file.** Create `tools/<id>.tool.ts` (the id is the key stored in `case.widgets`; letters and digits, never rename it).
   Declare the schema (sections of fields) and end with:

   ```ts
   export const tool: ClinicalTool = schemaTool({
     schema: MY_SCHEMA,
     norms: { title: 'My record (`myId`)', rows: describeSections('myId', MY_SCHEMA.sections), confirm: [...], notes: {...} },
   });
   ```

   Copy a small existing tool (`tools/shade.tool.ts`, `tools/smileDesign.tool.ts`) as a starting point. Every label is an
   `L10n` (`both('English', 'العربية')`): **English and Arabic are required** (a test checks every label, option and set).
2. **The registry.** Nothing to do: `registry.ts` picks up every `tools/*.tool.ts` that exports `tool`. (Keep the id equal to
   `schema.id` AND to the file name.) Tools load **on demand**: the editor loads a case's tools when it opens the case (`ensureCaseTools`),
   the exports and the preview before they build. Never import a `*.tool` file from app code: use `toolOf(id)` after `ensureTools([id])`
   (a test fails on a static import). A tool with its own form (tooth chart, periodontal chart) is a plain `ClinicalTool` with `editor: () =>
   import('../MyForm')`; see `tools/teeth.tool.ts`.
3. **The catalogue line.** Add one line to `WIDGET_CATALOGUE` in `packages/shared/src/content.ts`: the id with its English and
   Arabic name and help (the console's specialty editor shows these). A test fails until the catalogue and the tool files agree.
   Raising the per-specialty limit is never needed (`CONTENT_LIMITS.widgets.max`).
   A tool whose form belongs in the **Treatment plan** step instead (the planning tooth chart, `tools/teethPlan.tool.ts`) also gets `step: 'plan'` on its catalogue
   line and `placement: 'plan'` on the tool (a test keeps the two equal): the Clinical step then skips it, the steps never count it, and its slide follows the plan.
4. **Put it on a specialty.** Add the id to that specialty's list in `WIDGETS` (`features/specialties/catalog.ts`). The owner can
   also tick it per specialty in the console.
5. **Wording for chips.** A chip names the specialty's own problem column or plan row (`problem('Skeletal', 'Class II skeletal')`);
   it is only offered where that column or row exists. Chips are found by label and stored by the column's slot (see `suggest.ts`).
6. **Slides.** `schemaTool` gives a one-table slide and web card from the schema; nothing is printed until the dentist entered something
   in the tool (computed values alone never make a slide). For one slide per site, pass `pages: implantPages`; for a long list of teeth
   or visits use `pages: matrixPages` (a row per tooth, see `repeatPages.ts`); for a picture, a custom `WidgetDef` (see
   `tools/perioChart.tool.ts`). **You never size a table**: `widgetPages()` estimates every row's wrapped height and cuts a page that is
   too tall into "(2 of 3)" pages (`tablePaging.ts`); `export/preview/slideFit.test.tsx` renders every tool at its fullest to check.
7. **Tests.** Add `tools/<id>.tool.test.ts`: each threshold on both sides, the table in English and Arabic, one chip per column.
   `registry.test.ts` already checks: catalogue ↔ tools, EN + AR labels, a slide configuration, dependencies that exist,
   keys that never move, sets over keys that exist.
8. **The review document.** Every number and sentence is reviewed by the owner in `docs/clinical-norms.md`. Give the tool a
   `norms` block (rows from `describeSections`, a `source` on each field, the questions to confirm, review notes) and run
   `UPDATE_NORMS_DOC=1 npx vitest run src/features/specialties/widgets/norms.test.ts` to rewrite the document. Set `order`
   to place it among the others (default: at the end).
9. **Licence rule.** Write the tool in **our own words** with a **citation** of the published source. **Never copy a copyrighted
   form, questionnaire or table** (STOP-Bang, Epworth, AAE case-difficulty form, ITI SAC, AAPD forms…): record the total, or
   our own-words factors, and put the licence question in `norms.confirm`. Published numeric norms are fine; vendors' diagrams are not.

## What the engine can do (declare it, do not code it)

| Need | Declare |
|---|---|
| Several named analyses over the same measurements (Steiner, Tweed…) | `sets: [{ id, label, fields: [keys] }]` and `defaultSets`. A measurement in several sets keeps ONE key and ONE value. The form shows a chooser; values of sets that are off are kept, never deleted; exports show only the sets in use. Stored as `_sets`. |
| A norm by sex and/or age | `norm: { general: {mean, sd}, rules: [{ sex?, ageFrom?, ageTo?, norm }] }`. First rule that fits the case's patient wins; otherwise the general norm, shown as "General norm". |
| A value from another tool of the case | `inputs: { anb: { tool: 'ceph', key: 'anb', type: 'number', label } }` on a computed field, a band (`given`) or a proposal. The registry reads it; a test checks the target and its type exist and that there is no loop. Missing inputs are named; nothing is guessed. |
| A choice of this tool in a calculation or band | `inputs: { molar: { key: 'molar', type: 'choice' } }` (`optional: true` lets the calculation run without it). |
| The app proposes, the dentist confirms | `kind: 'proposal'` with `options`, `inputs`, `propose(x) → { value, reason }`. Stored `{ value, decision: 'accepted' \| 'overridden' \| 'chosen', suggested }`; exports print the stored value only. |
| A date or a time of day | `kind: 'date'` (stored `YYYY-MM-DD`) or `kind: 'time'` (stored `HH:MM`): the browser's own picker. Text typed before the field existed still reads when it is a real date or time; anything else is kept as "kept but not used". Never type a date as `text`. |
| A key that a better control replaced | Give the old field `hidden: true` (it keeps parsing and round-tripping but is not drawn in the form, slides, web page, findings or the review document) and give the new proposal `legacyKey: 'oldKey'`: while the new field is empty the old value reads as the dentist's own choice. Nothing is rewritten in storage (see `tools/canals.tool.ts`). |
| A typed fallback for a value of a tool a specialty may not have | `inputs: { anb: { tool: 'ceph', key: 'anb', type: 'number', fallback: 'anbTyped' } }` and a number field `anbTyped` in the same tool (see `tools/caseComplexity.tool.ts`). A registry test fails when a tool reads another tool that a built-in specialty does not list and there is no fallback. |
| A calculation over the tooth chart (DMFT, Kennedy class) | input `{ tool: 'teeth', key: 'chart', type: 'toothChart' }` |

## Rules a tool must keep (they protect saved cases)

- **Only add.** A schema may add keys and options, never rename or delete one, narrow a number's `min`/`max`, drop a `legacyKey`, take a measurement out of an analysis set or change the default sets: every saved case refers to them. When a tool has
  shipped, add its new keys to `schemaKeys.baseline.json` (`schemaShape(schema)`); `registry.test.ts` fails on a rename or removal.
- **Nothing is lost.** Unknown keys survive a load and save (top level, inside repeat groups, and groups inside groups). A value a
  field cannot use (a number outside `min`–`max`, a choice that no longer exists) is kept in `_flagged`, shown as "kept but not
  used", left out of readings and exports, and taken back automatically if a later version of the schema accepts it.
- **Min/max is an entry check**, not a norm: never loosen a range to make a norm fit.
- **`_normSet`** records which norms a reading was made with (`standard` unless a dentist has their own). The Clinical step writes
  `custom` when the specialty's template edited a norm of that tool (`stampFor` in `effective.ts`); `interpret()` reports it as
  `reading.normSet`, and every export of such a tool carries the line "Norms: customised by the dentist".
- **Dentists customise tools per template** (Settings > My specialty templates > Clinical records). Nothing in a tool file changes for
  that: `effective.ts` builds, once per template revision, a copy of the tool with the template's settings applied
  (`customSchema.ts`), and every reader goes through `effectiveTool(sp, id)` / `toolIdsForExport` / `toolIdsForStep`. What this means for
  a tool author:
  - A field a dentist hides gets `softHidden` (hidden only while the case holds no value for it); the key never leaves the schema.
  - Only the norm of a plain `{mean, sd}` / `{low, high}` field and the limits of a band with a fixed `when` can be edited (a band
    with `at` follows the norm; a norm that depends on sex or age is shown, not edited). `min` / `max` are never touched.
  - **Words never contradict the number in force.** A band label that states its limit ("more than 6 mm") is written again from the
    EFFECTIVE limit, so every number in it must be one of the band's own limits: write the label that way. A label with another number, a
    label that is advice (it has a colon, or is longer than a sentence), a limit of 0 (a definition) and every field that a rule of your
    code reads stay as the standard and show "fixed" in the panel. Name the fields your code reads in `fixedReads` (a review prompt that
    says "BMI over 35"); a field a proposal reads through `inputs` counts by itself. `customSchema.registry.test.ts` checks every tool.
  - Own fields live under the key prefix `cf_` (a test fails if a built-in key starts with it), in a section after yours, are plain
    numbers, single choices and short texts, and never give chips. A tool with its own slide builder gets one extra page for them.
  - A tool that is not a schema tool (tooth chart, periodontal chart) can only be switched on/off, ordered and left out of exports.
  - `schemaTool` stores `rebuild(schema)` on the tool for this; keep passing everything the tool needs through `schemaTool` options.
- **The review text is not part of the app.** `norms`, `docRules` and `source` are read only by the review document; the production build strips them from the tool chunks (`apps/web/vite.stripClinicalDocs.ts`). Never read them in app code (a test checks).
- **Privacy.** Everything here runs on the dentist's device. No tool may send patient data anywhere.
