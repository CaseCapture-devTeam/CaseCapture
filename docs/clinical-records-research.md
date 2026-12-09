# Clinical records: what references use, what to add, what dentists may customise

Research date 2026-10-03. Read-only study of `apps/web/src/features/specialties/` and `docs/clinical-norms.md`, plus web research. Verification level is marked: **[read]** = I opened the source document, **[search]** = confirmed from search-result text only, **[memory]** = textbook knowledge, not re-checked.

## 1. What exists today

Twelve tools. Ten run on the generic schema engine (`widgets/schema.ts`: number + norm + bands, computed, single/multi choice, yes/no score, tooth picker, text, repeat groups, review notes, chip suggestions). Two are custom: `teeth`, `perioChart`. Every schema is `version: 1`.

| Tool | Fields today |
|---|---|
| `teeth` (custom) | 13 statuses per tooth (missing, caries, restoration, RCT, crown, abutment, pontic, implant, impacted, extraction, mobile, fractured, other+note); FDI/Universal/Palmer; permanent/primary/mixed |
| `orthoAnalysis` | Molar and canine class R/L, overjet, overbite (mm, %), open bite, curve of Spee, crowding U/L, midlines + side, crossbite teeth, Bolton anterior/overall, habits |
| `ceph` | 13 values: SNA, SNB, ANB (computed), Wits, FMA, SN-MP, LAFH %, U1-SN, IMPA, interincisal, nasolabial, E-line upper/lower. Reads values from a tracing printout (OCR, `photos/cephParse.ts`) |
| `perioChart` (custom) | 6-site probing, BOP, recession B/L, mobility, furcation, plaque per tooth; stage offered when recession complete; grade only hinted from smoking/HbA1c |
| `implantSite` | Per site: width, height, Misch density, keratinized tissue, spaces, vital-structure distance, diameter/length, computed margins, ITI timing and loading, grafting, restoration, provisional |
| `canals` | Per tooth: AAE pulpal + periapical diagnosis, rubber dam, visits, restoration, recall; per canal: working length, MAF, taper, irrigation, medicament, obturation |
| `shade` | Guide, target shade, per-teeth shade/stump/translucency/characterisation, bleaching history |
| `medicalRisk` | ASA, conditions, allergies, HbA1c, BP, INR, trimester |
| `pedoRisk` | Risk/protective/clinical lists and band, dmft/DMFT, Frankl, dental vs chronological age, space note |
| `smileDesign` | Smile line, gingival display, incisor display at rest, zenith difference, midline, buccal corridor, central W/L ratio, proportion rule |
| `tmdExam` | Openings, lateral/protrusive, opening pattern, joint sounds, muscle/joint palpation + familiar pain, pain 0-10, headache, parafunction, "consistent with" impressions |
| `sleepScreen` | STOP-Bang factors, Epworth total, Mallampati, BMI, neck, AHI, advancement, titration notes |

Per specialty (`catalog.ts` WIDGETS): ortho = orthoAnalysis + ceph · aligner = orthoAnalysis · endo = teeth + canals · perio = teeth + perioChart · prostho = teeth + shade · implant = teeth + implantSite · surgery = teeth + medicalRisk · pedo = teeth + pedoRisk · cosmetic = shade + smileDesign · resto = teeth + shade · oralmed = medicalRisk · tmd = tmdExam · sleep = sleepScreen · general = teeth.

Biggest gaps: oral medicine has no lesion record; surgery has no impaction/lesion/fracture record; resto has no caries record; prostho has no prosthodontic diagnosis; ortho/aligner have no tooth chart; implant/perio/general lack the medical screen that already exists.

## 2. Reference catalogue (what the sources specify)

| # | Item | Fields / values and norms | Source | Licence |
|---|---|---|---|---|
| R1 | ABO Discrepancy Index (case complexity) | Points: overjet (0-<1 = 1; 1-3 = 0; >3-5 = 2; >5-7 = 3; >7-9 = 4; >9 = 5; negative 1/mm/tooth), overbite (>3-5 = 2; >5-7 = 3; impinging/100% = 5), anterior open bite (1/mm/tooth), lateral open bite (2/mm/tooth), crowding of the worse arch, occlusion per side, lingual crossbite 1/tooth, buccal 2/tooth, ANB >=6 or <=-2 = 4 (+1/degree), SN-MP >=38 = 2 (+2/degree) or <=26 = 1 (+1/degree), IMPA >=99 = 1 (+1/degree), "other" list (missing, impacted, midline >=3 mm = 2, spacing, transposition...) **[read]** | https://americanboardortho.com/media/1189/discrepancy_index_scoring_system.pdf | ABO document; scoring method usable in own words with credit; do not imply ABO endorsement |
| R2 | ABO case records | Models, photo montage, pano, ceph + tracing + superimpositions; pre-treatment records within 6 months (adolescents) / 12 months (adults) **[search]** | https://www.americanboardortho.com/orthodontists/become-certified/clinical-exam/mail-in-cre-submission-procedure/case-record-preparation/case-record-requirements/ | Free |
| R3 | Ceph analysis sets | Steiner (SNA 82, SNB 80, ANB 2, SND 76, U1-NA 22 deg/4 mm, L1-NB 25 deg/4 mm, Occ-SN 14, GoGn-SN 32); Tweed (FMA 25, FMIA 65, IMPA 90); Downs (facial angle 87.8, convexity 0, Y-axis 59.4 **[search]**, others **[memory]**); McNamara (A to N-perp 0-1 mm, Co-A and Co-Gn by sex) **[search]**; Ricketts (facial axis 90 +/- 3 **[search]**; facial depth 87, mandibular plane 26, convexity 2 mm, L1 to A-Pog 1 mm **[memory]**); Jarabak (saddle 123 +/- 5, articular 143 +/- 6, gonial 130 +/- 7, sum 396, S-Go/N-Me 62-65%) **[search]** | Original papers; summaries at https://www.bceph.com/cephalometric-analysis | Published norms: free. Do not copy vendors' tracing diagrams |
| R4 | CVM growth staging | CS1-CS6; CS1-2 pre-pubertal, CS3-4 pubertal, CS5-6 post **[search]** | Baccetti, Franchi, McNamara 2005, Semin Orthod | Free; do not reuse the drawings |
| R5 | Space analysis | Tanaka-Johnston: half the four lower incisors + 10.5 mm (lower) / 11.0 mm (upper) per side; Little's irregularity 0, 1-3, 4-6, 7-9, 10 **[search]** | https://en.wikipedia.org/wiki/Tanaka_and_Johnston_analysis | Free |
| R6 | 2018 AAP/EFP grading | Grade A/B/C from % bone loss / age (<0.25, 0.25-1.0, >1.0 **[memory]**; one search summary said <0.5, to confirm) or CAL loss over 5 years (0, <2, >=2 mm); smoking and HbA1c modifiers | https://aap.onlinelibrary.wiley.com/doi/full/10.1002/JPER.18-0006 | Free |
| R7 | Recession, screening, peri-implant | Cairo RT1-RT3; BPE codes 0-4 and * per sextant; peri-implantitis without baseline = bone loss >=3 mm + PD >=6 mm + bleeding/suppuration **[search]** | https://www.efp.org/fileadmin/uploads/efp/Documents/Campaigns/New_Classification/Guidance_Notes/report-04.pdf ; https://www.bsperio.org.uk | Free |
| R8 | AAE Case Difficulty Assessment | 17 criteria in 3 groups, each low/moderate/high; overall: moderate = 1-2 moderate factors; high = 3+ moderate or any high **[read]** | https://www.aae.org/specialty/wp-content/uploads/sites/2/2022/01/CaseDifficultyAssessmentFormFINAL2022.pdf | **Flag.** Form text: "may be reproduced but may not be amended or altered in any way" |
| R9 | PAI and endo outcome | PAI 1-5 (1-2 healthy, 3-5 disease); AAE outcome healed / healing / non-healed **[search]** | Orstavik 1986, https://onlinelibrary.wiley.com/doi/abs/10.1111/j.1600-9657.1986.tb00119.x | Free; reference radiographs not reusable |
| R10 | ACP Prosthodontic Diagnostic Index | Edentulous: mandibular bone height (>=21, 16-20, 11-15, <=10 mm), maxillary ridge type A-D, muscle attachments A-E, jaw relation I-III, modifiers; class = worst criterion **[read]**. Partial: location/extent, abutments, occlusion, ridge. Dentate: tooth condition, occlusal scheme **[search]** | https://www.prosthodontics.org/assets/1/7/Complete_Edentulism_Checklist.pdf | No notice in the PDF; ask ACP before copying checklist wording |
| R11 | Kennedy, Seibert, Cawood-Howell | Kennedy I-IV + modifications per arch; Seibert I-III; Cawood-Howell I-VI **[search]** | Cawood & Howell 1988 IJOMS 17:232 | Free |
| R12 | ITI SAC + Esthetic Risk Assessment | Straightforward / Advanced / Complex for surgery and prosthetics; 12 esthetic risk factors each low/medium/high **[search]** | https://www.iti.org/resources/sac-classification/ | **Flag.** ITI tool and book tables are ITI/Quintessence; use category names in own words |
| R13 | Bone quality | Misch D1-D4 (>1250, 850-1250, 350-850, 150-350 HU) **[search]**; Lekholm & Zarb quality 1-4, quantity A-E **[memory]** | https://pmc.ncbi.nlm.nih.gov/articles/PMC3235676/ | Free |
| R14 | PES / WES | 5 pink + 5 white items scored 0-2; max 10 each; >=6 each (>=12 total) acceptable **[search]** | Belser 2009; Furhauser 2005 https://onlinelibrary.wiley.com/doi/10.1111/j.1600-0501.2005.01193.x | Free |
| R15 | Third molar | Winter angulation; Pell & Gregory class I-III and position A-C; Pederson difficulty; Rood & Shehab 7 signs (4 root, 3 canal) **[search]** | https://pmc.ncbi.nlm.nih.gov/articles/PMC11144674/ | Free |
| R16 | MRONJ staging | At risk, stage 0, 1, 2, 3 **[search]** | https://www.joms.org/article/S0278-2391(22)00148-3/fulltext | Free |
| R17 | ICDAS / ICCMS | Codes 0-6 per surface + activity **[search]** | https://www.iccms-web.com | Open and free; photos not reusable |
| R18 | Caries risk | AAPD forms 0-5 y and >=6 y; CAMBRA low/moderate/high/extreme **[search]** | https://www.aapd.org/media/Policies_Guidelines/BP_CariesRiskAssessment.pdf | **Flag.** Forms copyrighted; keep own-words factors as today |
| R19 | BEWE tooth wear | 0-3 per sextant; total <=2 none, 3-8 low, 9-13 medium, >=14 high **[search]** | https://www.nature.com/articles/s41415-020-1246-y | Free |
| R20 | FDI restoration criteria | Esthetic/functional/biological, 1-5; 1-3 acceptable, 4 repair, 5 replace **[search]** | https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10264483/ | Open-access paper; own wording |
| R21 | IADT trauma, EAPD MIH | Injury type per tooth + follow-up; MIH mild / severe **[search]** | https://onlinelibrary.wiley.com/doi/10.1111/edt.12578 ; https://www.eapd.eu/uploads/files/MIH_Best_Practice.pdf | Free |
| R22 | DC/TMD Axis I + II | Symptom questionnaire, full exam form, decision trees; Axis II: GCPS, JFLS, PHQ-9/4, GAD-7, OBC | https://inform-iadr.com/index.php/tmd-assessmentdiagnosis/dc-tmd/ | "No permission required to reproduce, translate, display or distribute" **[search]**; wording must not be changed; official Arabic version exists |
| R23 | Sleep | STOP-Bang, Epworth, Mallampati, AHI bands, custom titratable appliance (AASM/AADSM 2015) | https://aasm.org/resources/clinicalguidelines/oral_appliance-osa.pdf | **Flags:** STOP-Bang, Epworth (section 5) |
| R24 | Oral medicine | OPMD list (WHO Collaborating Centre 2021); Thongprasom 0-5 for lichen planus; Challacombe dryness 1-10 (1-3 mild, 4-6 moderate, 7-10 severe) **[search]** | https://onlinelibrary.wiley.com/doi/10.1111/odi.13704 ; https://www.challacombescale.co.uk/ | OPMD, Thongprasom free; Challacombe: record the total only |
| R25 | ASA physical status | I-VI (already used) | https://www.asahq.org/research-and-publications/requests-to-reprint | ASA asks for a credit line ("Based on ...") **[search]** |

## 3. Per specialty: have / add / build

Build: **G** = generic schema engine as it is · **G+** = small engine extension · **C** = custom tool. Priority 1 = most cases, 2 = useful, 3 = niche.

**Orthodontics** (have: orthoAnalysis, ceph)

| Add | P | Source | Build |
|---|---|---|---|
| Tooth chart (missing, impacted, planned extractions): switch on existing `teeth` | 1 | R2 | none |
| Complete Steiner + Tweed triangle (SND, U1-NA, L1-NB, FMIA, GoGn-SN) | 1 | R3 | G |
| Alternative sets: McNamara, Ricketts, Downs, Jarabak | 2 | R3 | G+ (choose a set; sex/age norms need a norm lookup) |
| ABO Discrepancy Index total | 2 | R1 | G+ (needs ceph values from another tool; lingual vs buccal crossbite; per-tooth open bite) |
| CVM stage, facial/profile exam (lip competence, smile arc) | 2 | R4 | G |
| Mixed-dentition space analysis, Little's index | 2 | R5 | G |
| IOTN / PAR / ICON | 3 | not verified | hold (licence unclear) |

**Clear aligners** (have: orthoAnalysis)

| Add | P | Source | Build |
|---|---|---|---|
| Tooth chart; ceph optional (both exist) | 1 | R2 | none |
| Aligner plan: IPR per contact, attachment teeth, elastics, aligner count, refinements | 1 | manufacturer-neutral record | G (repeat + tooth picker) |
| DI complexity, Bolton already present | 2 | R1 | G+ |

**Endodontics** (have: teeth, canals)

| Add | P | Source | Build |
|---|---|---|---|
| Pulp/periapical tests per tooth with a control tooth (cold, EPT, percussion, palpation, probing, mobility) | 1 | AAE terminology | G (new fields in the `canals` tooth group) |
| PAI before / at recall + outcome | 1 | R9 | G |
| Case difficulty (low/moderate/high) | 2 | R8 | G, licence decision first |
| Medical screen: switch on `medicalRisk` | 2 | R25 | none |

**Periodontics** (have: teeth, perioChart)

| Add | P | Source | Build |
|---|---|---|---|
| Grade from % bone loss / age; teeth lost to periodontitis; full-mouth plaque and bleeding % | 1 | R6 | C (inside perioChart) |
| Medical screen (smoking, HbA1c): switch on `medicalRisk` | 1 | R6 | none |
| Recession type RT1-3, phenotype, keratinized width | 2 | R7 | G |
| Peri-implant status per implant | 2 | R7 | G |
| BPE screen, per-tooth prognosis | 3 | R7 | G |

**Prosthodontics** (have: teeth, shade)

| Add | P | Source | Build |
|---|---|---|---|
| Prosthodontic diagnosis: Kennedy class per arch, PDI class, ridge class | 1 | R10, R11 | G (Kennedy from the tooth chart automatically = C) |
| Abutment evaluation per tooth (crown-root ratio, mobility, ferrule, endo status) | 1 | textbook | G |
| Occlusion record (vertical dimension, freeway space, guidance, CR-MI) | 2 | ACP parameters of care | G |
| Tooth wear (BEWE) | 2 | R19 | G |

**Implantology** (have: teeth, implantSite)

| Add | P | Source | Build |
|---|---|---|---|
| Medical screen: switch on `medicalRisk` | 1 | R25 | none |
| Esthetic risk (12 factors) + SAC class | 1 | R12 | G, own wording |
| Surgery record: torque, ISQ, lot/brand; Lekholm-Zarb as alternative to Misch | 2 | R13 | G |
| Follow-up: PES/WES, peri-implant status, bone level | 2 | R14, R7 | G |

**Oral surgery** (have: teeth, medicalRisk)

| Add | P | Source | Build |
|---|---|---|---|
| Third-molar record per tooth (Winter, Pell & Gregory, nerve signs, difficulty score) | 1 | R15 | G |
| Lesion / cyst record (site, size, radiographic features, biopsy, histopathology) | 2 | textbook | G |
| MRONJ stage | 2 | R16 | G |
| Fracture record (site, Le Fort level, displacement, occlusion, fixation) | 3 | textbook | G |

**Paediatric** (have: teeth, pedoRisk)

| Add | P | Source | Build |
|---|---|---|---|
| Trauma record per tooth | 1 | R21 | G |
| Pulp therapy / crown record per tooth | 1 | AAPD pulp therapy | G |
| MIH severity per tooth; age-specific risk lists (0-5, 6+) | 2 | R21, R18 | G |
| Mixed-dentition space analysis (shared with ortho) | 2 | R5 | G |

**Cosmetic** (have: shade, smileDesign)

| Add | P | Source | Build |
|---|---|---|---|
| Tooth chart: switch on `teeth` | 1 | n/a | none |
| Facial analysis (facial midline, interpupillary line, thirds, lip mobility) | 1 | Fradeani-style checklist, own wording | G |
| PES/WES before and after | 2 | R14 | G |
| Width and length per anterior tooth; bleaching shade change | 2 | Sterrett 1999 | G (repeat) |

**Restorative** (have: teeth, shade)

| Add | P | Source | Build |
|---|---|---|---|
| Caries record per tooth (surface, ICDAS code, activity, radiographic depth, pulp status, material) | 1 | R17 | G as a list; surface-by-surface drawing = C |
| Adult caries risk | 1 | R18 | G, own wording |
| Restoration review at recall (FDI 1-5) | 2 | R20 | G |
| Tooth wear (BEWE) | 2 | R19 | G |

**Oral medicine** (have: medicalRisk)

| Add | P | Source | Build |
|---|---|---|---|
| Lesion record (site, size, colour, surface, border, consistency, duration, pain 0-10, habits, biopsy, dysplasia grade) | 1 | R24 | G (repeat); body-map drawing = C, P3 |
| OPMD type, lichen planus score | 2 | R24 | G |
| Dry mouth (Challacombe total, salivary flow) | 2 | R24 | G, total only |
| TNM stage | 3 | AJCC | free text only (licensed) |

**TMD / occlusion** (have: tmdExam)

| Add | P | Source | Build |
|---|---|---|---|
| DC/TMD history items, extra palpation sites, sounds by movement, locking; full diagnosis tree | 1 | R22 | G (tree in review code) |
| Axis II totals (GCPS, JFLS, PHQ, GAD-7, OBC) | 2 | R22 | G |
| Occlusion + splint record; imaging findings | 2 | Okeson | G |

**Sleep** (have: sleepScreen)

| Add | P | Source | Build |
|---|---|---|---|
| Appliance record: protrusive range, start %, titration log, side-effect check, AHI with appliance and % change | 1 | R23 | G (repeat + computed) |
| Baseline TMJ exam: switch on `tmdExam` | 1 | AADSM practice | none |
| Sleep-study detail (ODI, lowest SpO2), tonsil/tongue grade | 2 | R23 | G |

**General** (have: teeth)

| Add | P | Source | Build |
|---|---|---|---|
| Medical screen: switch on `medicalRisk` | 1 | R25 | none |
| BPE screen, caries risk, soft-tissue (oral cancer) screen | 1 | R7, R18 | G |
| DMFT from the tooth chart | 2 | WHO | C (reads the chart) |

Summary: about 80% of the additions fit the existing engine. Engine extensions needed: (a) analysis sets (show one group of fields), (b) norm chosen by sex/age, (c) a computed value that reads another tool or a choice field (today `compute` only sees numbers of the same group). Custom work: perio grade/extent inside perioChart, surface-level caries drawing, lesion body map, chart-derived Kennedy/DMFT. Also `KNOWN_WIDGET_IDS` and the 12-tools-per-specialty limit in `packages/shared/src/content.ts` must grow with each new tool.

## 4. What a dentist should customise (Settings > My specialty templates > new "Clinical records" tab)

| Setting | What it means for the dentist | Recommendation |
|---|---|---|
| Which tools appear, and their order | Their Clinical step shows only what they use | Yes. Offer any known tool, not only the specialty's standard ones |
| Analysis set (Steiner / Tweed / McNamara / Ricketts / Downs / Jarabak; Misch vs Lekholm-Zarb; STOP-Bang vs plain risk count) | Pick the school they were trained in | Yes, multi-select; shared measurements keep one key (IMPA is IMPA everywhere) |
| Norm values with "Reset to standard" | Use population norms (for example Egyptian samples) | Yes, for the normal value/range and band limits only; never the allowed entry range |
| Hide fields | Shorter forms | Yes, as display-only hiding |
| Own simple fields (number / choice / text) | Record things we did not foresee | Yes, max about 10 per tool, no formulas, no chips |
| Per-tool "include in exports" | Keep a record without a slide | Yes |

Risks found in the code:

1. **Templates cannot change tools today.** `overlayStandard` (`features/content/merge.ts`) forces `widgets: std.widgets`, and `SECTION_KEYS` (`features/templates/types.ts`) leaves widgets out. The new tab needs its own section in the template row, diff/rebase and the update banner, so an owner-added tool still reaches customised dentists.
2. **A removed tool hides old data.** `ClinicalStep` and `widgetSlides` loop over `sp.widgets` only; data stays in `c.widgets` but disappears from the form and from exports, while `steps.ts` still marks the step done. Show a "this case has records in a tool you removed" notice and keep exporting tools that hold data.
3. **Hiding must never remove a field from the schema.** Top-level unknown keys survive parsing, but inside repeat groups `coerceGroups` keeps only simple values; tooth lists, multi-choices, score ticks and nested groups would be lost on the next save. Likewise a value outside a field's min-max, or a choice that no longer exists, is silently dropped by `coerceField`. Rule: only add keys and options, never rename or delete; dentists never edit min/max or built-in options.
4. **Norm edits re-word old cases.** Cases store raw values; wording and flags are recomputed at export (`interpret` in `toTable`). Past files do not change, future exports of old cases do. Stamp the norm set used into the widget data and print a footnote ("Norms: custom"). Bands using `at: low/high` follow an edited norm; bands with fixed limits (overjet 6/9, crowding 4/8) do not, so both must be edited together.
5. **Schema versions are not used.** `formatVersion` is written but nothing migrates on it, and parsers are cached per schema object. A per-dentist effective schema must be built once per template revision.
6. **Ceph OCR** knows 13 keys (`CEPH_KEYS`); new measurements need labels there or "read from tracing" skips them.
7. **Learning keys / chips.** Chips find their column by label, so a renamed column already loses them. `suggest.ts` writes to `c.problem[index]` and learns under `problem.${index}`, while the editor and exports use the column slot (`slotKey`). On a template with moved or removed columns a chip can land in the wrong column: check before adding chip-producing tools. Custom fields should not produce chips.
8. **Arabic/exports.** Custom labels are typed once and shown as typed in both languages. More tools mean more slides.
9. **Privacy.** Templates live in `db.templates` and the Drive library backup; no patient data. Custom labels must not go into usage events.
10. **Sign-off.** `docs/clinical-norms.md` stays the owner-approved standard; custom norms need an in-app line saying they are the dentist's own.

## 5. Licence flags

| Item | Status | Suggested handling |
|---|---|---|
| STOP-Bang | UHN proprietary; non-academic use including routine patient screening must contact UHN **[read]** (https://www.uhncommercialization.ca/licencing/express-licenses) | Get a licence or ship the plain risk-factor count |
| Epworth | Copyright M. W. Johns; licence via Mapi Research Trust, fees for commercial/IT users **[search]** | Keep total-only |
| AAE case difficulty form | Reproduce unaltered only **[read]** | Ask AAE, or own-words low/moderate/high factors |
| AJCC TNM | Written licence from ACS for any software **[search]** | Free text only |
| AAPD / ADA / CAMBRA risk forms, ACP PDI checklists, ITI SAC tool | Copyrighted forms; terms not verified | Own wording + citation, or ask |
| OHIP-14, IOTN/PAR/ICON, Challacombe images | Terms not verified | Leave out or total-only |
| ASA | Credit line requested | Add credit |
| DC/TMD, PHQ-9, GAD-7 | Free to reproduce; do not alter wording | Use official English and Arabic text |
| Trademarks (VITA, Invisalign, ClinCheck, Digital Smile Design) | Names only | Neutral labels; brand names only as dentist-chosen presets |

This is not legal advice; anything flagged should be confirmed in writing before release.

## 6. Needs the owner's clinical sign-off

1. Which additions are priority 1 per specialty (section 3).
2. Default ceph set and exact norm values for the new sets (several are from memory); adult-only norms or sex/age-specific.
3. ABO DI: ABO counts overjet 1-3 mm as normal, the app uses 1-3.5 mm (IOTN). Keep both?
4. Perio grade: allow the app to propose A/B/C from % bone loss / age (and confirm the cut-offs), or keep "dentist decides".
5. Third-molar difficulty: which scale (Pederson original or a modified one) and its bands.
6. Caries record: full ICDAS 0-6 or the merged ICCMS initial/moderate/extensive.
7. TMD: let the app name disc-displacement diagnoses from the DC/TMD tree, or stay at "consistent with".
8. Oral medicine: lesion vocabulary and whether dysplasia is graded mild/moderate/severe or low/high.
9. Dentist-edited norms: allowed at all, and how visibly exports say "custom norms".
10. STOP-Bang, Epworth, AAE form: licence, or own-words alternative.
11. Which existing tools to switch on elsewhere (medicalRisk for implant/perio/endo/general, teeth for ortho/aligner/cosmetic, tmdExam for sleep).
