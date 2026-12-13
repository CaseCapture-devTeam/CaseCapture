/* Ported verbatim from the v1 prototype (legacy/CaseCapture Premium.html). Do not edit here —
   extend specialties in ./catalog.ts, which layers new fields on top of this data. */
export interface LegacyColumn { label: string; presets: string[]; /** Presets that name a normal state (a finding, not a problem). Problem columns only. */ neutral?: string[] }
export interface LegacyPlanRow { label: string; presets: string[]; why?: string[] }
export interface LegacySpecialty { name: string; icon: string; desc: string; titles: { problem: string; steps: string; plan: string }; problem: LegacyColumn[]; steps: LegacyColumn[]; plan: LegacyPlanRow[]; findings: string[]; cc: string[] }
export interface LegacyPhotoCat { id: string; label: string; kind: string }

export const LEGACY_SPECIALTIES: Record<string, LegacySpecialty> = {
  ortho: { name:'Orthodontics', icon:'🦷', desc:'Braces, aligners, growth & alignment',
    titles:{problem:'Problem list', steps:'Treatment steps', plan:'Treatment plan'},
    problem:[
      {label:'Pathology', presets:["Mouth breather","Digit-sucking habit","Tongue thrust","Bruxism","Active caries","Poor oral hygiene","Gingivitis"]},
      {label:'Skeletal', presets:["Class I skeletal","Class II skeletal","Class III skeletal","Increased FMA","Decreased FMA","Maxillary deficiency","Mandibular retrognathia","Mandibular prognathism"], neutral:["Class I skeletal"]},
      {label:'Dental', presets:["Increased overjet","Increased overbite","Anterior open bite","Anterior crossbite","Posterior crossbite","Upper crowding","Lower crowding","Spacing","Midline shift","Impacted canine","Palatally positioned laterals"]},
      {label:'Soft tissue', presets:["Convex profile","Straight profile","Concave profile","Competent lips","Incompetent lips","Gummy smile","Lip trap","Deep mentolabial fold"], neutral:["Straight profile","Competent lips"]}],
    steps:[
      {label:'Initial', presets:["Extractions","Bond upper & lower","Bond upper","Bond lower","Levelling & alignment","Place separators","Records & impressions","Fit bands"]},
      {label:'In progress', presets:["Space closure","Open space for laterals","Correct midline","Torque control","Class II elastics","Class III elastics","Coordinate arches"]},
      {label:'Finishing', presets:["Detailing & finishing","Settling occlusion","Establish proper intercuspation","Debond","Deliver retainers","Composite build-ups"]}],
    plan:[
      {label:'Appliance', presets:["Roth","MBT","Self-ligating","Damon","Lingual","Clear aligners"], why:["Best control for this malocclusion","Patient preference / esthetics","Cost-effective option","Proven, predictable results","Suits oral-hygiene ability"]},
      {label:'Extractions', presets:["Non-extraction","UR4 / UL4 / LR4 / LL4","UR5 / UL5","Upper 4s only","Therapeutic extraction"], why:["To relieve crowding","To reduce incisor protrusion","To improve the facial profile","To camouflage the skeletal discrepancy","To create space for alignment"]},
      {label:'Anchorage', presets:["Minimum","Moderate","Maximum","TAD / miniscrew","Headgear","TPA reinforced"], why:["Maximum retraction required","Close space without proclining incisors","Reinforced to protect molar position","Only moderate space needs"]},
      {label:'Special procedure', presets:["Quad Helix","Rapid Maxillary Expansion","TPA","Lip bumper","Miniscrew","Surgical exposure","None"], why:["Correct the transverse discrepancy","Expand the constricted arch","Reinforce anchorage","Facilitate alignment/eruption"]},
      {label:'Additional dental TTT', presets:["Composite build-up","Crown / veneer","Whitening","Perio referral","Restorative referral","None"], why:["Improve tooth morphology","Manage caries before movement","Final esthetic refinement"]},
      {label:'Retention', presets:["Hawley retainer","Essix / vacuum-formed","Fixed bonded retainer","Upper Hawley + lower bonded"], why:["Prevent relapse","Maintain the corrected positions","Ensure long-term stability"]}],
    findings:["Mouth Breather","Deep bite","Open bite","Crowding","Spacing","Class II","Class III","Midline shift","Increased OJ","Impacted canine","Gummy smile","Crossbite"],
    cc:["My teeth are crowded","I don't like my smile","My front teeth stick out","There's a gap between my teeth","My teeth are crooked","Children are bullying me because of my teeth","I have difficulty chewing","My bite feels wrong","My upper teeth protrude","My lower jaw is too far back"] },

  endo: { name:'Endodontics', icon:'🩺', desc:'Root canals, pulp & apical disease',
    titles:{problem:'Diagnosis', steps:'Treatment sequence', plan:'Treatment plan'},
    problem:[
      {label:'Pulpal diagnosis', presets:["Reversible pulpitis","Symptomatic irreversible pulpitis","Asymptomatic irreversible pulpitis","Pulp necrosis","Previously treated","Previously initiated"]},
      {label:'Periapical diagnosis', presets:["Normal apical tissues","Symptomatic apical periodontitis","Asymptomatic apical periodontitis","Acute apical abscess","Chronic apical abscess","Condensing osteitis"], neutral:["Normal apical tissues"]},
      {label:'Clinical / Radiographic', presets:["Deep caries","Tender to percussion","Sinus tract","Swelling","Widened PDL","Periapical radiolucency","Calcified canal","Root resorption","Cracked tooth"]},
      {label:'', presets:[]}],
    steps:[
      {label:'Access & disinfection', presets:["Local anesthesia","Rubber dam isolation","Access cavity","Locate canals","Working length (apex locator)","Confirmatory radiograph"]},
      {label:'Cleaning & shaping', presets:["Establish glide path","Rotary NiTi shaping","NaOCl irrigation","EDTA","Ultrasonic activation","Ca(OH)₂ medicament"]},
      {label:'Obturation & restore', presets:["Master cone fit","Warm vertical / lateral obturation","Post space","Core build-up","Cuspal coverage / crown","Post-op radiograph"]}],
    plan:[
      {label:'Diagnosis', presets:["Irreversible pulpitis","Pulp necrosis + apical periodontitis","Acute apical abscess","Retreatment case"], why:["Confirmed by pulp testing","Radiographic apical changes","Symptomatic on percussion"]},
      {label:'Technique', presets:["Single visit","Multiple visits","Rotary NiTi","Reciprocating","Non-surgical retreatment","Apicoectomy"], why:["Adequate for this pulpal status","Persistent infection needs medicament","Failed previous treatment"]},
      {label:'Irrigation protocol', presets:["NaOCl + EDTA","Ultrasonic activation","Chlorhexidine final rinse"], why:["Maximize disinfection","Remove smear layer"]},
      {label:'Final restoration', presets:["Composite","Onlay","Full crown","Post & core + crown"], why:["Cuspal protection needed","Structurally compromised tooth","Restore function & seal"]}],
    findings:["Tender to percussion","No response to cold","Lingering pain to hot","Sinus tract","Swelling","Deep caries","Cracked tooth","Periapical lesion"],
    cc:["I have severe tooth pain","My tooth hurts with hot and cold","There's swelling around my tooth","A tooth broke and it aches","I have a pimple on my gum","It hurts when I bite down"] },

  perio: { name:'Periodontics', icon:'🦴', desc:'Gums, bone & implants support',
    titles:{problem:'Diagnosis & findings', steps:'Treatment phases', plan:'Treatment plan'},
    problem:[
      {label:'Diagnosis', presets:["Plaque-induced gingivitis","Periodontitis Stage I","Stage II","Stage III","Stage IV","Grade A","Grade B","Grade C","Peri-implant mucositis","Peri-implantitis"]},
      {label:'Risk factors', presets:["Smoking","Diabetes","Poor oral hygiene","Plaque-retentive restorations","Genetic susceptibility","Stress"]},
      {label:'Clinical findings', presets:["Bleeding on probing","Deep pockets (>5mm)","Gingival recession","Furcation involvement","Tooth mobility","Suppuration","Radiographic bone loss","Heavy calculus"]},
      {label:'', presets:[]}],
    steps:[
      {label:'Phase I – Non-surgical', presets:["Oral hygiene instruction","Scaling & root planing","Remove plaque-retentive factors","Local antimicrobial","Occlusal adjustment"]},
      {label:'Re-evaluation', presets:["Re-probe pockets","Assess bleeding on probing","Plaque score","Decide surgical need"]},
      {label:'Phase II – Surgical / Maintenance', presets:["Open-flap debridement","Osseous surgery","GTR / bone graft","Soft-tissue graft","Crown lengthening","Supportive maintenance recall"]}],
    plan:[
      {label:'Diagnosis', presets:["Generalized Stage III Grade B","Localized Stage II","Gingivitis","Peri-implantitis"], why:["Based on CAL & bone loss","Rate of progression","Extent of involvement"]},
      {label:'Prognosis', presets:["Good","Fair","Questionable","Hopeless"], why:["Depends on hygiene & compliance","Attachment level & mobility"]},
      {label:'Non-surgical therapy', presets:["SRP full mouth","SRP by quadrant","Adjunctive antibiotics"], why:["Reduce bacterial load","Arrest disease progression"]},
      {label:'Surgical therapy', presets:["Flap surgery","Regenerative (GTR/graft)","Resective","None"], why:["Residual deep pockets","Regenerate lost support","Access for debridement"]},
      {label:'Maintenance', presets:["3-month recall","6-month recall","Home-care reinforcement"], why:["Prevent recurrence","Long-term stability"]}],
    findings:["Generalized bleeding on probing","Localized deep pockets","Gingival recession","Grade II mobility","Furcation involvement","Heavy calculus","Radiographic bone loss"],
    cc:["My gums bleed when I brush","My gums are swollen","My teeth feel loose","I have persistent bad breath","My gums are receding","Food packs between my teeth"] },

  prostho: { name:'Prosthodontics', icon:'👑', desc:'Crowns, bridges & dentures',
    titles:{problem:'Findings', steps:'Clinical stages', plan:'Prosthetic plan'},
    problem:[
      {label:'Missing / failing teeth', presets:["Single missing tooth","Multiple missing teeth","Failing restoration","Fractured tooth","Non-restorable tooth","Retained root"]},
      {label:'Occlusion & function', presets:["Loss of vertical dimension","Worn dentition","Occlusal interference","Parafunction / bruxism","Adequate inter-arch space","Reduced inter-arch space"], neutral:["Adequate inter-arch space"]},
      {label:'Findings', presets:["Discolored tooth","Short clinical crown","Subgingival margin","Insufficient tooth structure","Endodontically treated","Periodontally involved"]},
      {label:'', presets:[]}],
    steps:[
      {label:'Assessment & prep', presets:["Diagnostic wax-up","Shade selection","Tooth preparation","Gingival retraction","Core build-up"]},
      {label:'Impression & provisional', presets:["Final impression / scan","Bite registration","Fabricate provisional","Cement provisional"]},
      {label:'Try-in & cementation', presets:["Framework try-in","Bisque / esthetic try-in","Occlusal adjustment","Final cementation","Polish & review"]}],
    plan:[
      {label:'Prosthesis type', presets:["Single crown","3-unit bridge","Cantilever bridge","Maryland bridge","Inlay / Onlay","Veneer","Removable partial denture","Complete denture"], why:["Restore form & function","Replace missing teeth","Conserve tooth structure","Patient preference"]},
      {label:'Abutments', presets:["Adjacent vital teeth","Endo-treated abutment","Implant abutment"], why:["Sufficient support","Distribute load"]},
      {label:'Material', presets:["Zirconia","Lithium disilicate (e.max)","PFM","Full gold","Composite"], why:["Strength for posterior","Esthetics for anterior","Minimal thickness needed"]},
      {label:'Shade', presets:["A1","A2","A3","B1","Bleach","Custom shade"], why:["Match adjacent teeth","Patient wants brighter"]},
      {label:'Provisional', presets:["Direct chairside","Lab-processed","None"], why:["Protect prep","Test esthetics & function"]}],
    findings:["Missing posterior tooth","Failing large restoration","Fractured cusp","Worn anterior edges","Discolored non-vital tooth"],
    cc:["I want to replace a missing tooth","My crown fell off","I want a nicer smile","My tooth is broken","I can't chew well","My denture doesn't fit"] },

  surgery: { name:'Oral Surgery', icon:'🩻', desc:'Extractions, impactions & lesions',
    titles:{problem:'Diagnosis', steps:'Surgical sequence', plan:'Surgical plan'},
    problem:[
      {label:'Diagnosis', presets:["Impacted 3rd molar","Impacted canine","Retained root","Periapical cyst","Dentigerous cyst","Odontogenic infection","Soft-tissue lesion"]},
      {label:'Clinical / Radiographic', presets:["Pericoronitis","Deep caries / non-restorable","Proximity to IAN canal","Sinus proximity","Bony expansion","Radiolucency","Tooth mobility"]},
      {label:'Medical considerations', presets:["Fit & well","Anticoagulant therapy","Diabetes","Bisphosphonates","Immunocompromised","Cardiac history"], neutral:["Fit & well"]},
      {label:'', presets:[]}],
    steps:[
      {label:'Assessment', presets:["History & examination","Radiographic / CBCT assessment","Medical risk assessment","Consent"]},
      {label:'Procedure', presets:["Local anesthesia","Flap raised","Bone removal","Tooth sectioning","Delivery / enucleation","Socket debridement"]},
      {label:'Post-op & follow-up', presets:["Hemostasis achieved","Suturing","Post-op instructions","Analgesics / antibiotics","Review & suture removal"]}],
    plan:[
      {label:'Procedure', presets:["Simple extraction","Surgical extraction","Impacted 3rd molar removal","Surgical exposure","Biopsy","Cyst enucleation","Apicoectomy"], why:["Non-restorable tooth","Recurrent pericoronitis","Orthodontic exposure","Definitive diagnosis"]},
      {label:'Anesthesia', presets:["Local","Local + sedation","General anesthesia"], why:["Patient anxiety","Extent of surgery","Medical status"]},
      {label:'Bone management', presets:["None","Bone removal","Bone graft / socket preservation"], why:["Access to tooth","Preserve ridge for implant"]},
      {label:'Closure', presets:["Primary closure","Sutures","Open socket"], why:["Protect wound","Promote healing"]},
      {label:'Follow-up', presets:["Review in 1 week","Suture removal","Histopathology"], why:["Assess healing","Confirm diagnosis"]}],
    findings:["Impacted tooth","Pericoronitis","Cystic radiolucency","Retained root","Facial swelling","Limited mouth opening"],
    cc:["My wisdom tooth hurts","I have swelling in my jaw","I need a tooth removed","There's a lump in my mouth","My gum flap keeps getting infected"] },

  pedo: { name:'Pedodontics', icon:'🧒', desc:'Children’s dentistry & prevention',
    titles:{problem:'Findings', steps:'Care plan', plan:'Treatment plan'},
    problem:[
      {label:'Behaviour', presets:["Cooperative","Anxious","Pre-cooperative","Uncooperative","Special needs"], neutral:["Cooperative"]},
      {label:'Dental findings', presets:["Early childhood caries","Rampant caries","Deep carious lesion","Pulpally involved tooth","Retained primary tooth","Ectopic eruption","Enamel hypoplasia","Traumatized tooth"]},
      {label:'Caries risk', presets:["Low risk","Moderate risk","High risk","Frequent sugar intake","Poor plaque control","Nighttime bottle"], neutral:["Low risk"]},
      {label:'', presets:[]}],
    steps:[
      {label:'Preventive', presets:["Oral hygiene instruction","Diet counseling","Fluoride application","Fissure sealants","Parental guidance"]},
      {label:'Restorative / pulp', presets:["Composite / GIC restoration","Stainless steel crown","Indirect pulp cap","Pulpotomy","Pulpectomy","Extraction"]},
      {label:'Follow-up', presets:["Space maintainer","Recall in 3 months","Recall in 6 months","Behaviour reinforcement"]}],
    plan:[
      {label:'Behaviour management', presets:["Tell-show-do","Positive reinforcement","Nitrous oxide sedation","GA","Parental presence"], why:["Build cooperation","Manage anxiety","Extent of treatment"]},
      {label:'Preventive', presets:["Fluoride varnish","Sealants","Diet advice"], why:["High caries risk","Protect erupting molars"]},
      {label:'Restorative', presets:["Composite","GIC","Stainless steel crown","Strip crown"], why:["Extent of caries","Durability in children","Multi-surface lesion"]},
      {label:'Pulp therapy', presets:["Indirect pulp cap","Pulpotomy","Pulpectomy","Extraction"], why:["Vital pulp exposure","Irreversible pulpitis","Non-restorable"]},
      {label:'Space management', presets:["Band & loop","Lingual arch","Distal shoe","None"], why:["Premature tooth loss","Maintain arch length"]}],
    findings:["Early childhood caries","Rampant caries","Ectopic eruption","Retained primary tooth","Space loss","Enamel defect","Dental trauma"],
    cc:["My child has tooth decay","My child has a toothache","A baby tooth needs to come out","My child grinds their teeth","There's a dark spot on my child's tooth","My child chipped a tooth"] },

  cosmetic: { name:'Cosmetic / Smile', icon:'✨', desc:'Veneers, whitening & smile design',
    titles:{problem:'Esthetic analysis', steps:'Smile makeover', plan:'Esthetic plan'},
    problem:[
      {label:'Esthetic concerns', presets:["Discoloration","Diastema / gaps","Chipped / worn edges","Misaligned teeth","Short teeth","Gummy smile","Uneven smile line"]},
      {label:'Tooth findings', presets:["Tetracycline staining","Fluorosis","Peg lateral","Enamel wear","Old discolored fillings","Microdontia"]},
      {label:'Gingival / soft tissue', presets:["Uneven gingival levels","Excess gingival display","Thin gingival biotype","Gingival recession","Adequate keratinized tissue"], neutral:["Adequate keratinized tissue"]},
      {label:'', presets:[]}],
    steps:[
      {label:'Design & mock-up', presets:["Photographs & analysis","Digital smile design","Diagnostic wax-up","Mock-up try-in","Shade selection"]},
      {label:'Preparation', presets:["Minimal / no-prep","Veneer preparation","Gingival contouring","Impression / scan","Temporaries"]},
      {label:'Delivery & polish', presets:["Try-in & shade check","Bonding / cementation","Occlusal adjustment","Finishing & polishing","Final photos"]}],
    plan:[
      {label:'Treatment', presets:["In-office whitening","Home whitening","Composite veneers","Porcelain veneers","Crowns","Edge bonding","Enameloplasty","Gingival contouring"], why:["Meets esthetic goal","Conservative option","Patient budget","Long-term durability"]},
      {label:'Material', presets:["Lithium disilicate (e.max)","Feldspathic porcelain","Composite","Zirconia"], why:["Best esthetics","Minimal thickness","Strength required"]},
      {label:'Shade', presets:["BL1","BL2","A1","B1","Custom"], why:["Patient wants brighter","Harmonize with face"]},
      {label:'Smile design', presets:["Golden proportion","Increase tooth display","Correct midline","Level incisal edges"], why:["Improve symmetry","Youthful appearance"]},
      {label:'Gingival management', presets:["Gingivectomy","Crown lengthening","None"], why:["Reduce gummy smile","Even gingival zenith"]}],
    findings:["Discoloration","Diastema","Worn incisal edges","Chipped tooth","Uneven gingival levels","Gummy smile","Peg lateral"],
    cc:["I want a brighter smile","I don't like the gaps in my teeth","My teeth are stained","I want whiter teeth","My front tooth is chipped","I want a Hollywood smile"] },

  resto: { name:'Restorative', icon:'🦷', desc:'Fillings & operative dentistry',
    titles:{problem:'Findings', steps:'Treatment', plan:'Restorative plan'},
    problem:[
      {label:'Caries / defects', presets:["Occlusal caries","Proximal caries","Cervical caries","Recurrent caries","Root caries","Non-carious cervical lesion","Fractured restoration"]},
      {label:'Clinical findings', presets:["Sensitivity to cold","Marginal breakdown","Cracked tooth","Wear facet","Open contact","Deep lesion near pulp"]},
      {label:'Caries risk', presets:["Low risk","Moderate risk","High risk","Xerostomia","Frequent snacking","Poor hygiene"], neutral:["Low risk"]},
      {label:'', presets:[]}],
    steps:[
      {label:'Diagnosis', presets:["Caries detection","Bitewing assessment","Vitality test","Shade selection"]},
      {label:'Restoration', presets:["Local anesthesia","Rubber dam","Caries removal","Liner / base","Matrix & wedge","Incremental composite","Cure & shape"]},
      {label:'Finishing & review', presets:["Occlusal check","Finishing & polishing","Contact & floss check","Recall"]}],
    plan:[
      {label:'Restoration type', presets:["Direct composite","Amalgam","GIC","Inlay","Onlay","Bulk-fill composite"], why:["Extent of lesion","Load-bearing area","Esthetic zone","Longevity"]},
      {label:'Material', presets:["Nanohybrid composite","Bulk-fill","RMGIC","Lithium disilicate"], why:["Esthetics","Strength","Fluoride release"]},
      {label:'Liner / base', presets:["Ca(OH)₂","RMGIC liner","None"], why:["Deep lesion near pulp","Pulp protection"]},
      {label:'Isolation', presets:["Rubber dam","Cotton rolls","None"], why:["Moisture control","Bonding quality"]}],
    findings:["Proximal caries","Occlusal caries","Recurrent caries","Fractured restoration","Cervical abrasion","Cold sensitivity"],
    cc:["I have a cavity","My filling fell out","A tooth is sensitive","There's a hole in my tooth","Food traps between my teeth","My old filling broke"] },

  implant: { name:'Implantology', icon:'🔩', desc:'Implant surgery & restoration',
    titles:{problem:'Site assessment', steps:'Implant sequence', plan:'Implant plan'},
    problem:[
      {label:'Edentulous site', presets:["Single-tooth gap","Multiple-tooth gap","Free-end saddle","Full-arch edentulous","Immediate (post-extraction)"]},
      {label:'Bone & soft tissue', presets:["Adequate bone volume","Insufficient bone width","Insufficient bone height","Sinus proximity","IAN canal proximity","Adequate keratinized tissue","Thin biotype"], neutral:["Adequate bone volume","Adequate keratinized tissue"]},
      {label:'Findings', presets:["Adjacent tooth angulation","Reduced inter-arch space","Parafunction","Good oral hygiene","Active periodontitis"], neutral:["Good oral hygiene"]},
      {label:'', presets:[]}],
    steps:[
      {label:'Planning', presets:["CBCT assessment","Surgical guide","Prosthetically driven planning","Medical assessment","Consent"]},
      {label:'Surgical placement', presets:["Flap / flapless","Osteotomy","Implant placement","Bone graft","Sinus lift","Cover screw / healing abutment"]},
      {label:'Prosthetic & review', presets:["Osseointegration check","Impression / scan","Abutment selection","Deliver crown / bridge","Occlusal check","Maintenance recall"]}],
    plan:[
      {label:'Implant system', presets:["Bone-level","Tissue-level","Narrow diameter","Standard diameter","Wide diameter"], why:["Suits site & load","Available bone width","Esthetic emergence"]},
      {label:'Bone augmentation', presets:["None","GBR / bone graft","Sinus lift","Ridge split"], why:["Insufficient volume","Establish primary stability"]},
      {label:'Loading protocol', presets:["Immediate","Early","Delayed / conventional"], why:["Good primary stability","Allow undisturbed healing"]},
      {label:'Prosthesis', presets:["Screw-retained crown","Cement-retained crown","Implant bridge","All-on-4","Overdenture"], why:["Retrievability","Esthetics","Full-arch rehabilitation"]},
      {label:'Follow-up', presets:["Review in 1 week","Osseointegration at 3–6 months","Annual maintenance"], why:["Monitor healing","Long-term success"]}],
    findings:["Missing tooth","Insufficient bone width","Sinus proximity","Adequate keratinized tissue","Adjacent tooth angulation"],
    cc:["I want a dental implant","I want fixed teeth","My denture is loose","I want to replace missing teeth permanently","I lost a tooth and want it replaced"] },

  general: { name:'General / Other', icon:'🩵', desc:'Flexible template for any case',
    titles:{problem:'Findings', steps:'Treatment plan', plan:'Plan'},
    problem:[
      {label:'Findings', presets:["Caries","Calculus","Gingivitis","Missing tooth","Fractured tooth","Sensitivity","Worn dentition"]},
      {label:'Diagnosis', presets:["Reversible pulpitis","Irreversible pulpitis","Periodontitis","Non-restorable tooth","Dental caries"]},
      {label:'Notes', presets:["Medically fit","Anxious patient","High caries risk","Good oral hygiene"], neutral:["Medically fit","Good oral hygiene"]},
      {label:'', presets:[]}],
    steps:[
      {label:'Phase 1', presets:["Emergency care","Oral hygiene instruction","Scaling & polishing","Caries stabilization"]},
      {label:'Phase 2', presets:["Restorations","Endodontics","Extractions","Periodontal therapy"]},
      {label:'Phase 3', presets:["Prosthetic rehabilitation","Review","Maintenance recall"]}],
    plan:[
      {label:'Diagnosis', presets:["Dental caries","Pulpitis","Periodontal disease","Missing teeth"], why:["Clinical & radiographic findings","Patient symptoms"]},
      {label:'Treatment', presets:["Restoration","Root canal","Extraction","Scaling & root planing","Prosthesis"], why:["Restore function","Relieve pain","Improve esthetics"]},
      {label:'Materials', presets:["Composite","GIC","Crown","Denture"], why:["Suits the case","Durability","Esthetics"]},
      {label:'Follow-up', presets:["Review in 1 week","Recall in 6 months","Maintenance"], why:["Monitor healing","Prevent recurrence"]}],
    findings:["Caries","Calculus","Gingivitis","Missing tooth","Fractured tooth","Sensitivity"],
    cc:["I have a toothache","I'm here for a checkup","My gums bleed","I broke a tooth","I have bad breath","A tooth is sensitive"] }
};

export const LEGACY_PHOTO_CATS: Record<string, LegacyPhotoCat[]> = {
  ortho:[
    {id:"extraoral",label:"Extraoral (face)",kind:"face"},
    {id:"intraoral",label:"Intraoral",kind:"intra"},
    {id:"opg",label:"Panoramic (OPG)",kind:"opg"},
    {id:"ceph",label:"Cephalometric (lateral)",kind:"ceph"},
    {id:"tracing",label:"Tracing / superimposition",kind:"rad"},
    {id:"during",label:"During-treatment photos",kind:"during"},
    {id:"final",label:"Final-result photos",kind:"final"}],
  endo:[
    {id:"intraoral",label:"Clinical / intraoral photo",kind:"intra"},
    {id:"preop",label:"Pre-op periapical",kind:"rad"},
    {id:"worklen",label:"Working-length film",kind:"rad"},
    {id:"postop",label:"Post-op / obturation film",kind:"rad"},
    {id:"during",label:"During treatment",kind:"during"},
    {id:"final",label:"Post-op result",kind:"final"}],
  perio:[
    {id:"intraoral",label:"Intraoral (gingiva)",kind:"intra"},
    {id:"extraoral",label:"Extraoral",kind:"face"},
    {id:"radiograph",label:"Radiographs (PA / bitewing)",kind:"rad"},
    {id:"chart",label:"Perio chart / probing",kind:"rad"},
    {id:"during",label:"During therapy",kind:"during"},
    {id:"final",label:"Re-evaluation / result",kind:"final"}],
  prostho:[
    {id:"intraoral",label:"Intraoral / prep photos",kind:"intra"},
    {id:"shade",label:"Shade selection",kind:"intra"},
    {id:"extraoral",label:"Extraoral / smile",kind:"face"},
    {id:"radiograph",label:"Radiographs",kind:"rad"},
    {id:"during",label:"Try-in / provisional",kind:"during"},
    {id:"final",label:"Final prosthesis",kind:"final"}],
  surgery:[
    {id:"extraoral",label:"Extraoral (face)",kind:"face"},
    {id:"intraoral",label:"Intraoral",kind:"intra"},
    {id:"opg",label:"Panoramic (OPG)",kind:"opg"},
    {id:"cbct",label:"CBCT / CT slice",kind:"rad"},
    {id:"ceph",label:"Cephalometric",kind:"ceph"},
    {id:"during",label:"Intra-op photos",kind:"during"},
    {id:"final",label:"Post-op result",kind:"final"}],
  pedo:[
    {id:"extraoral",label:"Extraoral",kind:"face"},
    {id:"intraoral",label:"Intraoral",kind:"intra"},
    {id:"opg",label:"Panoramic (OPG)",kind:"opg"},
    {id:"radiograph",label:"Bitewing / periapical",kind:"rad"},
    {id:"during",label:"During treatment",kind:"during"},
    {id:"final",label:"Result",kind:"final"}],
  cosmetic:[
    {id:"extraoral",label:"Portrait / smile",kind:"face"},
    {id:"intraoral",label:"Intraoral close-up",kind:"intra"},
    {id:"shade",label:"Shade / mock-up",kind:"intra"},
    {id:"during",label:"Before",kind:"during"},
    {id:"final",label:"After",kind:"final"}],
  resto:[
    {id:"intraoral",label:"Intraoral / tooth",kind:"intra"},
    {id:"shade",label:"Shade",kind:"intra"},
    {id:"radiograph",label:"Radiographs (PA / BW)",kind:"rad"},
    {id:"during",label:"During / isolation",kind:"during"},
    {id:"final",label:"Final restoration",kind:"final"}],
  implant:[
    {id:"extraoral",label:"Extraoral",kind:"face"},
    {id:"intraoral",label:"Intraoral / site",kind:"intra"},
    {id:"opg",label:"Panoramic (OPG)",kind:"opg"},
    {id:"cbct",label:"CBCT / planning",kind:"rad"},
    {id:"during",label:"Surgical / placement",kind:"during"},
    {id:"final",label:"Final restoration",kind:"final"}],
  general:[
    {id:"extraoral",label:"Extraoral (face)",kind:"face"},
    {id:"intraoral",label:"Intraoral",kind:"intra"},
    {id:"opg",label:"Panoramic (OPG)",kind:"opg"},
    {id:"ceph",label:"Cephalometric",kind:"ceph"},
    {id:"radiograph",label:"Other radiograph",kind:"rad"},
    {id:"during",label:"During treatment",kind:"during"},
    {id:"final",label:"Final result",kind:"final"}]
};

export const LEGACY_CASE_TYPES: Record<string, string[]> = {
  ortho:['Extraction Case','Non-Extraction Case','Therapeutic Diagnosis'],
  endo:['Root Canal Treatment','Retreatment','Surgical Endodontics'],
  perio:['Non-Surgical','Surgical','Maintenance'],
  prostho:['Fixed Prosthesis','Removable Prosthesis','Implant-Supported'],
  surgery:['Minor Oral Surgery','Impaction','Biopsy / Lesion'],
  pedo:['Preventive','Restorative','Interceptive'],
  cosmetic:['Veneers','Whitening','Smile Makeover'],
  resto:['Direct Restoration','Indirect Restoration','Full-Mouth'],
  implant:['Single Implant','Multiple Implants','Full-Arch'],
  general:['New Case','Treatment','Consultation']
};
