# Clinical sign-off: what the app records, and the judgement calls that are yours

For the owner (a dentist). Plain language, no code. Two parts: **A** what each specialty now records, **B** every judgement call that needs your clinical decision.

How to use it: read A once (does each specialty record what you would expect?), then go down B and write **Agree**, **Change to ...** or **Remove** in the last column. Every number and sentence behind this is listed in full in `docs/clinical-norms.md` (generated from the app, so it cannot drift).

Rules the app follows everywhere: it only **suggests**, you always confirm; nothing is diagnosed; patient data never leaves your device; forms and questionnaires that are copyrighted (STOP-Bang, Epworth, AAE difficulty form, ITI forms, DC/TMD questionnaire text, CAMBRA) are **not copied**: the app uses its own words and cites the source.

Source status used in B (taken from what each builder wrote down, so treat "not stated" as unverified):

- **Read**: the source document was opened and read.
- **Part**: only an abstract, one section, or a draft manuscript was read.
- **Secondary**: taken from a review, a summary or a tabulation in a later paper, not the original.
- **Unverified**: textbook knowledge or the app's own rule; no source was opened.

---

## A. What the app now records, by specialty

Every specialty also keeps its photos, problem list, plan and rationale as before. "Tooth chart" = the existing chart of missing / caries / restored / root-treated / implant teeth.

| Specialty | Clinical records (in this order) |
|---|---|
| **Orthodontics** | Tooth chart (new here); bite and alignment analysis, now with the Tanaka-Johnston space prediction and Little's irregularity index; cephalometric table with **choosable analyses** (Steiner, Tweed, McNamara, Ricketts, Downs, Jarabak), sex- and age-specific norms, growth stage (CVM) and a **suggested skeletal class** you confirm; **case complexity** based on the ABO Discrepancy Index (labelled "not an official ABO score"). |
| **Clear aligners** | Tooth chart (new here); bite and alignment analysis; **aligner plan** (number of aligners per arch, days and hours, IPR contacts, attachments, elastics and auxiliaries, refinements, length of the series); case complexity. |
| **Endodontics** | Tooth chart; root canals: per tooth the **pulp and percussion tests with a control tooth**, probing and mobility, periapical index (PAI), **suggested pulpal and periapical diagnosis** (one control each, you confirm), per canal working length and technique, and the **outcome at review**; medical risk (new here). |
| **Periodontics** | Tooth chart; periodontal chart, now with **suggested stage, grade and extent** (you confirm), plaque score and full-mouth totals; medical risk (new here). |
| **Prosthodontics** | Tooth chart; shade guide; **prosthodontic diagnosis** (Kennedy class and modifications per arch, the ACP-style complexity class for edentulous mouths, ridge classes); **abutment evaluation** (crown-root ratio, mobility, ferrule, remaining walls, root canal status, probing, with a suggested abutment grade). |
| **Implants** | Tooth chart; implant site plan; medical risk (new here); **esthetic risk and complexity** (12 factors, suggested surgical and prosthetic class); **implant surgery record** (system, lot, diameter, length, insertion torque, ISQ, bone quality, healing). |
| **Oral surgery** | Tooth chart; medical risk; **third molar record** (Winter, Pell and Gregory, depth and ramus score, root form, nerve-proximity signs, suggested difficulty); **jaw lesion / cyst record** (site, size, radiographic features, biopsy, histopathology). |
| **Paediatric dentistry** | Tooth chart; children's risk; **dental trauma** (injury type, date and time, dry time, storage medium, emergency care, suggested follow-up schedule); **pulp therapy and crowns** (pulp status, treatment, materials, space maintainers, recall). |
| **Cosmetic dentistry** | Tooth chart (new here); shade guide; smile design; **facial analysis** (profile, lip posture, incisal plane cant, midline, facial thirds, lip mobility). |
| **Restorative** | Tooth chart; shade guide; **caries record** (per tooth and surface: ICDAS code, activity, radiographic depth, planned management and material); **adult caries risk** (signs, risk and protective factors, suggested band, DMFT). |
| **General dentistry** | Tooth chart; medical risk (new here); **gum screening (BPE)**; adult caries risk; **oral cancer screening** (sites examined, findings, habits, suggested referral). |
| **Oral medicine** | Medical risk; **oral mucosal lesion record** (site, colour, surface, size, duration, habits, type of potentially malignant disorder, biopsy and histology, suggested referral). |
| **TMD** | Jaw joint exam, now following the **DC/TMD structure** (pain history, familiar pain, opening, sounds, locking) with **suggested diagnoses per side** you confirm. |
| **Sleep dentistry** | Sleep screening (risk-factor count in our own words, Epworth total, Mallampati, BMI, neck, AHI) with the **oral appliance record** (advancement, AHI with the appliance, **titration log with dates**); jaw joint exam (new here). |

Two similarly named records are different on purpose: **Jaw lesion / cyst record** (surgery: a lesion *in the bone*, with radiographic features and biopsy) and **Oral mucosal lesion record** (oral medicine: a lesion *on the mouth lining*, with potentially malignant disorder type and referral). They never share chips or stored data.

---

## B. Judgement calls for you

"What the app does now" is what you will see if you say nothing.

### Orthodontics and aligners

| # | Question | What the app does now | Options | Source |
|---|---|---|---|---|
| 1 | McNamara norms when sex or age is missing | By sex (adult) from the 1984 paper as tabulated later; when sex or age under 18 is missing it uses the **average of the two means with the larger spread**, labelled "general norm" | Keep; ask for sex/age instead; drop the general norm | Secondary (2014 tabulation; paper not opened) |
| 2 | Ricketts age rule | Facial depth 87° ± 3 at 9 years plus 0.33° a year; convexity 2 ± 2 mm at 9 years minus 0.2 mm a year; both stop at 18 | Keep; use fixed adult values only | Secondary (yearly rates only in secondary sources) |
| 3 | Other cephalometric spreads (LAFH, U1-SN, Jarabak 123/143/130/396, Downs ranges, shared measurements keep one norm) | Commonly taught values; some spreads approximate; one norm per measurement even when analyses differ | Confirm each; give your own values | Secondary / Unverified |
| 4 | Tanaka-Johnston prediction | Half the four lower incisors + 10.5 mm (lower) or 11.0 mm (upper), per side; shortage below zero; whole-arch shortage graded mild 1 to under 4, moderate 4 to under 8, severe 8 or more; never suggests extraction | Keep; change the grades | Secondary |
| 5 | Little's irregularity grading | 0 perfect, 1-3 minimal, 4-6 moderate, 7-9 severe, 10+ very severe; decimals read 3.4 as minimal, 4.0 as moderate; same scale for the upper arch (Little described the lower) | Keep; lower arch only | Secondary |
| 6 | Case complexity (Discrepancy Index) points | 2016 ABO sheet limits (ANB 6°, SN-MP 38°, IMPA 99°); crowding bands from the 2004 article (the 2016 bands are only in a picture); overjet 1-3 mm counts nothing; overbite over 7 mm = 3 points (5 with palatal contact); half-unit molar = 2, full class = 4 | Keep; follow the 2004 limits instead; drop the tool | Read (ABO sheet); Part (crowding bands) |
| 7 | Case complexity wording | Always "based on the ABO Discrepancy Index (not an official ABO score)" | Enough credit; add more | Not applicable |
| 8 | IPR limit | No limit applied (entry check 0.05-2 mm only); no primary source found for the often-quoted 0.3-0.5 mm | Add a warning above a value you choose | Unverified |

### Endodontics

| # | Question | What the app does now | Options | Source |
|---|---|---|---|---|
| 9 | Suggested pulpal diagnosis | No response to every readable test = necrosis; lingering response or spontaneous pain = symptomatic irreversible pulpitis; short exaggerated response = reversible pulpitis; all normal = normal. Nothing suggested if the control tooth did not respond or the tests disagree. Never suggests asymptomatic irreversible pulpitis or previously treated | Keep; change any rule | Secondary (AAE terminology; test reading from reviews) |
| 10 | Suggested periapical diagnosis | Sinus tract = chronic abscess; swelling with pain = acute abscess; tender = symptomatic apical periodontitis; PAI 3+ not tender = asymptomatic; PAI 2 or less not tender = normal | Keep; change | Secondary |
| 11 | Outcome at review | PAI 2 or less = healed (not if symptoms); PAI 3+ lower than before = healing; not lower = not healed | Keep; treat reviews under 12 months differently | Secondary (Orstavik 1986) |
| 12 | One diagnosis control (change made in this release) | Old cases keep their saved diagnosis, shown as your own choice in the new control; nothing rewritten | Fine; or tell me if it looks wrong on an old case | Not applicable |
| 13 | Probing line and working length range | Over 3 mm is flagged (cracks, perio-endo); working length 8-30 mm usual (5-35 stored), also for primary teeth | Keep; change | Unverified (3 mm); Unverified (length) |

### Periodontics, gum screening, caries, general

| # | Question | What the app does now | Options | Source |
|---|---|---|---|---|
| 14 | **Perio grade cut-offs** | Bone loss as % of age: **A below 0.25, B 0.25 to 1.0, C above 1.0**; suggestion only | Keep; change the numbers (one summary read "below 0.5") | Secondary; **primary text not opened** |
| 15 | **"Smoker / diabetic = at least B"** | Smoking under 10 a day = B, 10 or more = C; HbA1c under 7.0 = B, 7.0+ = C; when the amount is missing, "smoker" or "diabetes" from the medical record counts as at least B | Keep; only when the amount is known | Secondary |
| 16 | Stage, extent, teeth lost | Stage offered only when recession is entered on both sides of every probed tooth; extent localized under 30% of teeth, generalized from 30%, molar-incisor pattern; 1-4 teeth lost lifts to at least III, 5+ is only listed | Keep; change | Secondary |
| 17 | Plaque score and recession chip | Plaque shown as a percentage, **no target band** (quoted 20% figures could not be verified); any recession of 1 mm or more suggests the chip | Give me your target; raise recession to 2 mm | Unverified |
| 18 | **BPE chip and wording** | Codes 0-4 and * in our own words with the next step; code 1 chip "Gingivitis", 2 "Calculus", 3-4 plan "Periodontal disease" | Keep; no chip for 3-4 (BPE is a screen) | Part (BSP 2019 guidance, own wording) |
| 19 | **ICDAS wording** | Codes 0-6 in own words with ICCMS stage; code 5 less than half of the surface, 6 half or more; chips only for code 3+ or radiolucency into dentine | Keep; adjust wording | Part (ICDAS manual; ICCMS guide silent on the half-surface line) |
| 20 | **Caries risk bands** | HIGH: any active-decay sign, radiotherapy, dry mouth or dental sepsis, or 3+ ordinary risk factors with fewer protective ones; MODERATE: 1+ ordinary factor; LOW: none | Keep; change the balance | Secondary (CAMBRA, ADA, ICCMS agree on "any high item = high"; the factor balance is ours) |
| 21 | **DMFT rules** | 28 teeth (no third molars); M = every missing tooth (decay as the cause unknown); F = restored, root-treated or crowned with no caries mark; implants, pontics, planned extractions not counted | Keep; change | Unverified (WHO convention) |
| 22 | Caries risk: licence comfort | CAMBRA, ADA form and ICCMS cited only; no form copied | Comfortable; or remove the tool | Not applicable |
| 23 | **Soft-tissue (oral cancer) screening referral triggers** (UK NICE NG12 based) | Refer now: red or mixed patch, lump, hard area, hard neck node, numbness or unexplained pain, ulcer or white patch over 3 weeks; re-examine: ulcer, white or pigmented patch with a local cause | Agree for your country; use other lines | Part (NICE NG12; ADA 2010 guideline) |

### Prosthodontics and implants

| # | Question | What the app does now | Options | Source |
|---|---|---|---|---|
| 24 | **Kennedy rules** | Class by free ends (two = I, one = II, none = III); IV only for one area across the midline; modifications = other areas; implant or pontic counts as replaced; planned extraction counts as present unless ticked; third molars ignored unless ticked | Keep; change | Secondary (Applegate rules from textbook) |
| 25 | **PDI mapping** (edentulous) | Bone height 21+ = I, 16-20 = II, 11-15 = III, 10 or less = IV; muscle attachment A = I, B = II; jaw Class I = I, Class II or III = III; other index criteria not included; labelled "based on the ACP PDI (not an official ACP form)" | Keep; add the missing criteria; ask the ACP for permission | Read (ACP checklist); mapping is ours |
| 26 | Ridge classes | Cawood and Howell I-VI, Seibert I-III in our own wording | Keep wording; change | Secondary |
| 27 | **Abutment grade rule** | Poor if mobility 3 or crown-root ratio worse than 1:1; questionable if any doubtful factor (ratio 1:1, mobility 2, probing 5 mm or more, ferrule under 1.5 mm, one wall or none, root canal poor or to do); otherwise favourable | Keep; ferrule 2 mm instead of 1.5; change 5 mm | Unverified (textbook); Secondary (Chapple 2018) |
| 28 | **Implant risk class rule** | **Any high factor = complex**; any medium = advanced; all low = straightforward (the ITI gives no formula); medium wording invented where the ITI has none; labelled "not the official ITI tool" | Keep; change; ask ITI for confirmation | Secondary (ITI page and summaries) |
| 29 | **ISQ and torque bands** | Torque under 35 Ncm marked low (protocols range 20-45); ISQ under 60 low (delayed loading), 60-70 medium, over 70 high | Keep; your own figures | Unverified (commonly quoted; original paper not opened) |
| 30 | Bone quality | Misch D1-D4 and Lekholm-Zarb 1-4; D4 or quality 4 suggests delayed loading | Keep | Secondary |
| 31 | Implant site limits already shipped (nerve 2 mm, bone width 6 / 2.5 mm, height 12 / 8 mm, restorative space) | Unchanged from the first release | Re-confirm if you wish | Secondary (Misch) |

### Surgery and oral medicine

| # | Question | What the app does now | Options | Source |
|---|---|---|---|---|
| 32 | **Pederson band for score 7** | Score = angulation 1-4 + depth 1-3 + ramus 1-3; total 3-4 slight, 5-6 moderate, **7-10 very difficult** (some tables list 7 in both upper bands); only a proposal | Keep; 7 as moderate | Secondary |
| 33 | **Rood and Shehab flag rule** | Seven signs; **any one sign** raises a flagged note and the "proximity to IAN canal" chip | Keep; two or more signs | Secondary |
| 34 | Jaw lesion lists | Locularity, border (ill-defined or moth-eaten is flagged), density, effects, ten typed diagnosis suggestions; biopsy type suggests "Biopsy" and "Histopathology" chips | Check the lists | Unverified (not matched to one source) |
| 35 | **Oral lesion referral triggers** (UK NICE based) | URGENT for red or mixed patch, ulcer over 3 weeks, induration, severe or high-grade dysplasia or carcinoma; SPECIALIST OPINION or biopsy for any lesion over 3 weeks, a potentially malignant disorder type, or mild or moderate dysplasia; the histology trigger and the "specialist opinion" level are ours | Agree; change | Part (NICE NG12, Scully 2008) |
| 36 | **Dysplasia grading systems** | Offers both mild / moderate / severe and low / high grade | Keep both; choose one | Unverified |
| 37 | Potentially malignant disorder list | The 2021 WHO Collaborating Centre list (leukoplakia, PVL, erythroplakia, lichen planus, lichenoid lesion, submucous fibrosis, actinic cheilitis, reverse-smoker palate, lupus, dyskeratosis congenita, chronic GVHD) | Check the list | Part (abstract and a review; full report not read) |
| 38 | Medical risk limits already shipped (INR 4.0, HbA1c 7 / 9, BP 140/90 and 180/110, trimester) | Unchanged | Your usual INR limit may be 3.5 | Secondary (SDCEP 2022) |

### Paediatric and cosmetic

| # | Question | What the app does now | Options | Source |
|---|---|---|---|---|
| 39 | **IADT follow-up schedules** | The schedule suggested for each injury type from IADT 2020; enamel infraction on its own: no follow-up if no other injury | Check every row against the final printed guideline | Part (permanent-teeth rows read from accepted manuscripts, not the final print) |
| 40 | **Primary-tooth infraction and primary tooth injuries** | Primary tooth enamel fracture or infraction: no follow-up; primary avulsion is never replanted (a replant entry is flagged) | Keep; change | Part |
| 41 | Dry-time groups for avulsion | About 15 minutes or less most viable; under 60 minutes viable but compromised with a medium; over 60 minutes likely non-viable | Keep | Part (IADT 2020) |
| 42 | **AAPD pulp therapy revision** | Terms, indications and material lists follow the **2014** text; AAPD has since revised (newer text on calcium silicate cements). Recall: 6 months, or 12 for young permanent teeth | Send me the current text and I will update | Read (2014 text); **outdated risk** |
| 43 | Space maintainer and crown types | The usual vocabulary (band and loop, crown and loop, distal shoe, lingual arch, Nance, transpalatal; stainless steel, zirconia, strip crown) | Add or remove | Unverified |
| 44 | Children's risk limits already shipped | Cavity or white spot, or 3+ factors = high; dental age more than 1 year apart marked | Unchanged | Secondary |
| 45 | **Kokich note on smile design** (looked wrong) | The note said "Kokich found dentists notice 2 mm and lay people 4 mm" for gingival display. **I could not verify it**, so the note now says the 3 mm gingival and 2 mm midline limits are commonly used ones, not Kokich's; a secondary summary says orthodontists needed a 4 mm midline deviation before rating it less attractive, so our 2 mm is stricter | Keep 3 mm and 2 mm; or tell me your limits; I can read the paper if you obtain it | **Unverified** (full text not read) |
| 46 | Incisal plane cant | 1 mm or more: dentists rate less attractive; 3 mm or more: lay people too; chips "Uneven smile line", "Level incisal edges" | Keep | Secondary |
| 47 | Facial analysis values | Soft-tissue convexity 12 ± 4 (Legan-Burstone, found only in a later paper); facial thirds and lip proportions shown with **no limit**; lip mobility with no limit | Keep; remove the convexity norm; give me limits | Secondary |

### TMD and sleep

| # | Question | What the app does now | Options | Source |
|---|---|---|---|---|
| 48 | **DC/TMD own wording vs official text** | Items in our own words; the official DC/TMD may be reproduced unchanged (INfORM), but the journal copy carries a Quintessence notice | Keep our wording (recommended); use the official English and Arabic text | Read (decision rules, Schiffman 2014 tables 2-3); licence reading Secondary |
| 49 | **DC/TMD history is not asked per side** | The pain history is shared by the right and left proposals | Acceptable; ask per side | Read |
| 50 | **Degenerative joint disease without imaging** | Proposed as a screening result only (sensitivity 0.55, specificity 0.61 without imaging) | Keep; remove | Secondary |
| 51 | Opening, movement and pain limits | Unassisted opening under 35 mm limited, 35-40 borderline; assisted under 40; lateral under 7, protrusive under 6; pain 1-4 mild, 5-6 moderate, 7-10 severe | Keep; change | Secondary |
| 52 | **OSA risk-count cut-offs and licence comfort** | The licensed 8-item tool is no longer named; the app counts the same eight plain factors in our own words, cut-offs 3 and 5, BMI over 35, age over 50, neck over 40 cm (limits come from that tool's validation papers). Old saved answers still count | Comfortable that the numbers match; or use a different count and limits | Secondary |
| 53 | Epworth | Only the total from the patient's own form is recorded (licensed questionnaire not copied); bands 11 / 13 / 16; AHI 5 / 15 / 30 | Keep | Secondary |
| 54 | **Appliance result targets** | Reports all three: AHI with the appliance under 5, under 10, or more than 50% lower than before; it does **not** pick "success" | Keep; choose one as your target | Secondary (AASM / AADSM 2015 guideline) |

### Language

| # | Question | What the app does now | Options | Source |
|---|---|---|---|---|
| 55 | **Arabic clinical terms** | Clinical terms are in English inside Arabic text where you decided so; the Arabic names of injury types, lesion terms, disorders and the new records were written by the builders and are **not yet checked by an Arabic-speaking dentist**. Please check especially the two lesion records: "سجل آفة / كيس الفك" (jaw lesion / cyst) and "سجل آفة الغشاء المخاطي للفم" (oral mucosal lesion) | Review the Arabic list in `docs/clinical-norms.md` | Unverified |

---

When you are done, reply with the row numbers and your decision for each. Rows left unanswered stay as "what the app does now".
