# Tooth chart options: review list

The two tooth charts of a case (the one that records what is in the mouth today, and the one that plans the treatment) choose from lists of options. Each list is a tree: a main option such as "Extraction" can have sub-options ("simple", "surgical", and under "surgical": "with cyst removal"), up to three levels. This file lists every option the app ships with, so you can read it the way a dentist will see it.

## How to read it

- Each line is one option: its code (the id stored inside saved cases; it never changes), its English name, its Arabic name, and its mark (the small picture drawn on the tooth).
- A level of indentation is one level of sub-option. Pick the main option, then a kind, then (sometimes) a more exact kind. Several sub-options of one main option can be ticked on the same tooth (caries on the mesial AND the distal surface), but a tooth never holds an option together with its own main option or its own sub-option: choosing "Just Extraction" clears the kinds below it, and choosing a kind clears the bare main option.
- "like its main option" (or "like the option above") means the sub-option is drawn exactly like it, so pictures of older cases do not change. A dentist can give an option of their own a different mark later.
- "in a path" is the short name used inside a line such as "Extraction · surgical · with cyst" (the summary table, the chart legend and the plan chips); it is shown only where it is more than the full name written in small letters.
- "on its own" is how a finding is named where it stands alone (the problem list, the key findings, the Records summary), when the path would read oddly ("Calculus" instead of "Pocket · calculus"). An option without it reads as its path.
- Caries-risk (DMFT) count: "M" means a tooth lost to decay. "Missing" and "Missing · extracted" count as M; "Congenitally missing" and "Not erupted yet" are not counted at all (not as M, D or F).
- The 13 findings and the 21 planned items at the top level are the ones that have always been in the app: their codes, names and marks are unchanged.

## How to review

1. Read the English and Arabic names: are they the words a dentist uses, in both languages? Is anything missing from a branch, or in the wrong place?
2. Write your change next to the line (or tell me the code and the new words). Each branch is one short block in `apps/web/src/features/specialties/widgets/teeth/builtinTree.ts`, and this list is rebuilt from it.
3. Arabic follows the words the charts already used (for example caries تسوس, restoration حشوة, crown تاج, implant زرعة, extraction خلع, mobile متحرك).

## Counts

167 findings options (24 main) and 181 planned options (30 main).

To rebuild this file after the tree changes: `node --import tsx scripts/toothOptionsDoc.mjs` (from the repo root).

## Findings (what is in the mouth today)

- `missing` · Missing · <span dir="rtl">مفقود</span> · mark: missing, grey
  - `missing.congenital` · Congenitally missing · <span dir="rtl">مفقود خلقياً</span> · mark: like its main option · on its own: Congenitally missing / <span dir="rtl">مفقود خلقياً</span>
  - `missing.extracted` · Extracted · <span dir="rtl">مخلوع</span> · mark: like its main option
  - `missing.unerupted` · Not erupted yet · <span dir="rtl">لم يبزغ بعد</span> · mark: like its main option · on its own: Not erupted yet / <span dir="rtl">لم يبزغ بعد</span>
  - `missing.denture` · Replaced by a removable denture · <span dir="rtl">معوّض بطقم متحرك</span> · mark: like its main option · in a path: denture / <span dir="rtl">معوّض بطقم متحرك</span> · on its own: Missing, has a denture / <span dir="rtl">مفقود ومعوّض بطقم</span>
  - `missing.spaceClosed` · Space closed · <span dir="rtl">المسافة مغلقة</span> · mark: like its main option · on its own: Missing, space closed / <span dir="rtl">مفقود والمسافة مغلقة</span>
- `caries` · Caries · <span dir="rtl">تسوس</span> · mark: caries, red
  - `caries.initial` · Initial (enamel) · <span dir="rtl">مبدئي (في المينا)</span> · mark: like its main option · in a path: initial / <span dir="rtl">مبدئي</span>
  - `caries.dentine` · Into dentine · <span dir="rtl">وصل إلى العاج</span> · mark: like its main option
  - `caries.deep` · Deep (near the pulp) · <span dir="rtl">عميق (قريب من اللب)</span> · mark: like its main option · in a path: deep / <span dir="rtl">عميق</span>
  - `caries.root` · Root caries · <span dir="rtl">تسوس جذري</span> · mark: like its main option
  - `caries.secondary` · Secondary (around a filling) · <span dir="rtl">تسوس ثانوي (حول حشوة)</span> · mark: like its main option · in a path: secondary / <span dir="rtl">تسوس ثانوي</span>
  - `caries.surface` · By surface · <span dir="rtl">حسب السطح</span> · mark: like its main option
    - `caries.surface.occlusal` · Occlusal (O) · <span dir="rtl">إطباقي (O)</span> · mark: like the option above · in a path: occlusal / <span dir="rtl">إطباقي</span> · on its own: Caries · occlusal / <span dir="rtl">تسوس · إطباقي</span>
    - `caries.surface.mesial` · Mesial (M) · <span dir="rtl">أنسي (M)</span> · mark: like the option above · in a path: mesial / <span dir="rtl">أنسي</span> · on its own: Caries · mesial / <span dir="rtl">تسوس · أنسي</span>
    - `caries.surface.distal` · Distal (D) · <span dir="rtl">وحشي (D)</span> · mark: like the option above · in a path: distal / <span dir="rtl">وحشي</span> · on its own: Caries · distal / <span dir="rtl">تسوس · وحشي</span>
    - `caries.surface.buccal` · Buccal (B) · <span dir="rtl">دهليزي (B)</span> · mark: like the option above · in a path: buccal / <span dir="rtl">دهليزي</span> · on its own: Caries · buccal / <span dir="rtl">تسوس · دهليزي</span>
    - `caries.surface.lingual` · Lingual / palatal (L) · <span dir="rtl">لساني / حنكي (L)</span> · mark: like the option above · in a path: lingual / palatal / <span dir="rtl">لساني / حنكي</span> · on its own: Caries · lingual / palatal / <span dir="rtl">تسوس · لساني / حنكي</span>
    - `caries.surface.cervical` · Cervical (V) · <span dir="rtl">عنقي (V)</span> · mark: like the option above · in a path: cervical / <span dir="rtl">عنقي</span> · on its own: Caries · cervical / <span dir="rtl">تسوس · عنقي</span>
    - `caries.surface.incisal` · Incisal (I) · <span dir="rtl">قاطعي (I)</span> · mark: like the option above · in a path: incisal / <span dir="rtl">قاطعي</span> · on its own: Caries · incisal / <span dir="rtl">تسوس · قاطعي</span>
  - `caries.arrested` · Arrested · <span dir="rtl">متوقف</span> · mark: like its main option
  - `caries.rampant` · Rampant · <span dir="rtl">منتشر</span> · mark: like its main option
- `restoration` · Restoration / filling · <span dir="rtl">حشوة / ترميم</span> · mark: restoration, cyan · in a path: Restoration / <span dir="rtl">حشوة</span>
  - `restoration.amalgam` · Amalgam · <span dir="rtl">ملغم</span> · mark: like its main option · on its own: Amalgam filling / <span dir="rtl">حشوة ملغم</span>
  - `restoration.composite` · Composite · <span dir="rtl">كومبوزيت (بلون السن)</span> · mark: like its main option · in a path: composite / <span dir="rtl">كومبوزيت</span> · on its own: Composite filling / <span dir="rtl">حشوة كومبوزيت</span>
  - `restoration.gic` · GIC (glass ionomer) · <span dir="rtl">زجاجي أيونومر</span> · mark: like its main option · in a path: GIC / <span dir="rtl">زجاجي أيونومر</span> · on its own: GIC filling / <span dir="rtl">حشوة زجاجي أيونومر</span>
  - `restoration.temporary` · Temporary · <span dir="rtl">مؤقتة</span> · mark: like its main option · on its own: Temporary filling / <span dir="rtl">حشوة مؤقتة</span>
  - `restoration.defective` · Defective / leaking · <span dir="rtl">معيبة / متسربة</span> · mark: like its main option · on its own: Defective filling / <span dir="rtl">حشوة معيبة</span>
  - `restoration.inlayOnlay` · Inlay / onlay · <span dir="rtl">إنلاي / أونلاي</span> · mark: like its main option
  - `restoration.lost` · Lost / fractured · <span dir="rtl">مفقودة / مكسورة</span> · mark: like its main option · on its own: Lost / fractured filling / <span dir="rtl">حشوة مفقودة / مكسورة</span>
  - `restoration.overhang` · Overhanging margin · <span dir="rtl">حافة زائدة</span> · mark: like its main option · on its own: Overhanging filling / <span dir="rtl">حشوة بحافة زائدة</span>
  - `restoration.sealant` · Fissure sealant · <span dir="rtl">سادّ شقوق</span> · mark: like its main option · on its own: Fissure sealant / <span dir="rtl">سادّ شقوق</span>
  - `restoration.ceramic` · Ceramic · <span dir="rtl">خزفية</span> · mark: like its main option · on its own: Ceramic restoration / <span dir="rtl">ترميم خزفي</span>
- `rct` · Root canal treated · <span dir="rtl">معالج لبياً (علاج جذور)</span> · mark: rct, violet · in a path: Root canal / <span dir="rtl">علاج جذور</span>
  - `rct.adequate` · Adequate filling · <span dir="rtl">حشو جذور مناسب</span> · mark: like its main option
  - `rct.inadequate` · Inadequate filling · <span dir="rtl">حشو جذور غير مناسب</span> · mark: like its main option
  - `rct.periapical` · With a periapical lesion · <span dir="rtl">مع آفة حول الذروة</span> · mark: like its main option
  - `rct.post` · With a post · <span dir="rtl">مع وتد</span> · mark: like its main option
  - `rct.missedCanal` · Missed canal · <span dir="rtl">قناة غير معالجة</span> · mark: like its main option
  - `rct.separated` · Separated instrument · <span dir="rtl">أداة مكسورة</span> · mark: like its main option
  - `rct.perforation` · Perforation · <span dir="rtl">انثقاب</span> · mark: like its main option
  - `rct.pulpotomy` · Pulpotomy (primary tooth) · <span dir="rtl">بتر لب (سن لبني)</span> · mark: like its main option · in a path: pulpotomy / <span dir="rtl">بتر لب</span> · on its own: Pulpotomy / <span dir="rtl">بتر لب</span>
- `crown` · Crown · <span dir="rtl">تاج</span> · mark: crown, amber
  - `crown.pfm` · PFM (porcelain on metal) · <span dir="rtl">خزف على معدن</span> · mark: like its main option · in a path: PFM / <span dir="rtl">خزف على معدن</span>
  - `crown.zirconia` · Zirconia · <span dir="rtl">زركون</span> · mark: like its main option
  - `crown.fullMetal` · Full metal · <span dir="rtl">معدن كامل</span> · mark: like its main option
  - `crown.temporary` · Temporary · <span dir="rtl">مؤقت</span> · mark: like its main option
  - `crown.defective` · Defective / open margin · <span dir="rtl">معيب / حافة مفتوحة</span> · mark: like its main option
  - `crown.veneer` · Veneer · <span dir="rtl">قشرة (فينير)</span> · mark: like its main option · in a path: veneer / <span dir="rtl">قشرة</span>
  - `crown.emax` · IPS e.max (glass ceramic) · <span dir="rtl">إي ماكس (خزف زجاجي)</span> · mark: like its main option · in a path: IPS e.max / <span dir="rtl">إي ماكس</span>
  - `crown.ssc` · Stainless steel · <span dir="rtl">فولاذي</span> · mark: like its main option · on its own: Stainless steel crown / <span dir="rtl">تاج فولاذي</span>
  - `crown.implantSupported` · On an implant · <span dir="rtl">على زرعة</span> · mark: like its main option
- `abutment` · Bridge abutment · <span dir="rtl">دعامة جسر</span> · mark: abutment, amber
  - `abutment.conventional` · Conventional · <span dir="rtl">تقليدي</span> · mark: like its main option
  - `abutment.resinBonded` · Resin-bonded · <span dir="rtl">لاصق (راتنجي)</span> · mark: like its main option · in a path: resin-bonded / <span dir="rtl">لاصق</span>
  - `abutment.implant` · On an implant · <span dir="rtl">على زرعة</span> · mark: like its main option
  - `abutment.defective` · Defective · <span dir="rtl">معيب</span> · mark: like its main option
- `pontic` · Bridge pontic · <span dir="rtl">وسيط جسر</span> · mark: pontic, amber
  - `pontic.conventional` · Conventional · <span dir="rtl">تقليدي</span> · mark: like its main option
  - `pontic.resinBonded` · Resin-bonded · <span dir="rtl">لاصق (راتنجي)</span> · mark: like its main option · in a path: resin-bonded / <span dir="rtl">لاصق</span>
  - `pontic.implant` · On an implant · <span dir="rtl">على زرعة</span> · mark: like its main option
  - `pontic.defective` · Defective · <span dir="rtl">معيب</span> · mark: like its main option
- `implant` · Implant · <span dir="rtl">زرعة</span> · mark: implant, slate
  - `implant.restored` · With a crown · <span dir="rtl">مع تاج</span> · mark: like its main option
  - `implant.notRestored` · Not restored yet · <span dir="rtl">بدون تاج بعد</span> · mark: like its main option
  - `implant.periImplantitis` · Peri-implantitis · <span dir="rtl">التهاب حول الزرعة</span> · mark: like its main option · on its own: Peri-implantitis / <span dir="rtl">التهاب حول الزرعة</span>
  - `implant.failing` · Failing / loose · <span dir="rtl">فاشلة / متحركة</span> · mark: like its main option
  - `implant.mucositis` · Peri-implant mucositis · <span dir="rtl">التهاب الغشاء حول الزرعة</span> · mark: like its main option · on its own: Peri-implant mucositis / <span dir="rtl">التهاب الغشاء حول الزرعة</span>
- `impacted` · Impacted · <span dir="rtl">مطمور</span> · mark: impacted, green
  - `impacted.partial` · Partially erupted · <span dir="rtl">بازغ جزئياً</span> · mark: like its main option
  - `impacted.full` · Fully impacted · <span dir="rtl">مطمور بالكامل</span> · mark: like its main option · on its own: Fully impacted / <span dir="rtl">مطمور بالكامل</span>
  - `impacted.horizontal` · Horizontal · <span dir="rtl">أفقي</span> · mark: like its main option
  - `impacted.mesioAngular` · Mesio-angular · <span dir="rtl">مائل أنسياً</span> · mark: like its main option
  - `impacted.vertical` · Vertical · <span dir="rtl">عمودي</span> · mark: like its main option
  - `impacted.distoAngular` · Disto-angular · <span dir="rtl">مائل وحشياً</span> · mark: like its main option
  - `impacted.pericoronitis` · With pericoronitis · <span dir="rtl">مع التهاب حول التاج</span> · mark: like its main option · on its own: Pericoronitis / <span dir="rtl">التهاب حول التاج</span>
- `extraction` · Extraction planned · <span dir="rtl">خلع مخطط</span> · mark: extraction, coral · in a path: Extraction / <span dir="rtl">خلع</span>
  - `extraction.simple` · Simple · <span dir="rtl">بسيط</span> · mark: like its main option
  - `extraction.surgical` · Surgical · <span dir="rtl">جراحي</span> · mark: like its main option
    - `extraction.surgical.cyst` · With cyst · <span dir="rtl">مع كيسة</span> · mark: like the option above
    - `extraction.surgical.bone` · With bone removal · <span dir="rtl">مع إزالة عظم</span> · mark: like the option above
  - `extraction.retainedRoot` · Retained root · <span dir="rtl">جذر متبقٍّ</span> · mark: like its main option · on its own: Retained root / <span dir="rtl">جذر متبقٍّ</span>
- `mobile` · Mobile · <span dir="rtl">متحرك</span> · mark: mobile, sky
  - `mobile.grade1` · Grade 1 (slight) · <span dir="rtl">الدرجة الأولى (خفيفة)</span> · mark: like its main option · in a path: grade 1 / <span dir="rtl">الدرجة الأولى</span>
  - `mobile.grade2` · Grade 2 (moderate) · <span dir="rtl">الدرجة الثانية (متوسطة)</span> · mark: like its main option · in a path: grade 2 / <span dir="rtl">الدرجة الثانية</span>
  - `mobile.grade3` · Grade 3 (severe) · <span dir="rtl">الدرجة الثالثة (شديدة)</span> · mark: like its main option · in a path: grade 3 / <span dir="rtl">الدرجة الثالثة</span>
- `fractured` · Fractured · <span dir="rtl">مكسور</span> · mark: fractured, ink
  - `fractured.enamel` · Enamel only · <span dir="rtl">في المينا فقط</span> · mark: like its main option
  - `fractured.crown` · Crown fracture · <span dir="rtl">كسر في التاج</span> · mark: like its main option · on its own: Crown fracture / <span dir="rtl">كسر في التاج</span>
    - `fractured.crown.noPulp` · Without pulp exposure · <span dir="rtl">دون انكشاف اللب</span> · mark: like the option above · on its own: Crown fracture, pulp not exposed / <span dir="rtl">كسر في التاج دون انكشاف اللب</span>
    - `fractured.crown.pulp` · With pulp exposure · <span dir="rtl">مع انكشاف اللب</span> · mark: like the option above · on its own: Crown fracture, pulp exposed / <span dir="rtl">كسر في التاج مع انكشاف اللب</span>
  - `fractured.root` · Root fracture · <span dir="rtl">كسر في الجذر</span> · mark: like its main option · on its own: Root fracture / <span dir="rtl">كسر في الجذر</span>
  - `fractured.cracked` · Cracked tooth · <span dir="rtl">سن مشروخ</span> · mark: like its main option · on its own: Cracked tooth / <span dir="rtl">سن مشروخ</span>
  - `fractured.cusp` · Cusp fracture · <span dir="rtl">كسر حدبة</span> · mark: like its main option · on its own: Cusp fracture / <span dir="rtl">كسر حدبة</span>
  - `fractured.verticalRoot` · Vertical root fracture · <span dir="rtl">كسر جذر عمودي</span> · mark: like its main option · on its own: Vertical root fracture / <span dir="rtl">كسر جذر عمودي</span>
- `pulp` · Pulp / periapical disease · <span dir="rtl">مرض اللب أو ما حول الذروة</span> · mark: triangle, red · in a path: Pulp / <span dir="rtl">لب</span>
  - `pulp.reversible` · Reversible pulpitis · <span dir="rtl">التهاب لب عكوس</span> · mark: like its main option · on its own: Reversible pulpitis / <span dir="rtl">التهاب لب عكوس</span>
  - `pulp.irreversible` · Irreversible pulpitis · <span dir="rtl">التهاب لب غير عكوس</span> · mark: like its main option · on its own: Irreversible pulpitis / <span dir="rtl">التهاب لب غير عكوس</span>
  - `pulp.necrosis` · Pulp necrosis · <span dir="rtl">تموّت اللب</span> · mark: like its main option · on its own: Pulp necrosis / <span dir="rtl">تموّت اللب</span>
  - `pulp.apicalPeriodontitis` · Apical periodontitis · <span dir="rtl">التهاب حول الذروة</span> · mark: like its main option · on its own: Apical periodontitis / <span dir="rtl">التهاب حول الذروة</span>
  - `pulp.acuteAbscess` · Acute abscess · <span dir="rtl">خراج حاد</span> · mark: like its main option · on its own: Acute abscess / <span dir="rtl">خراج حاد</span>
  - `pulp.sinusTract` · Chronic abscess / sinus tract · <span dir="rtl">خراج مزمن / ناسور</span> · mark: like its main option · in a path: sinus tract / <span dir="rtl">خراج مزمن / ناسور</span> · on its own: Chronic abscess / <span dir="rtl">خراج مزمن</span>
  - `pulp.internalResorption` · Internal resorption · <span dir="rtl">امتصاص داخلي</span> · mark: like its main option · on its own: Internal resorption / <span dir="rtl">امتصاص داخلي</span>
  - `pulp.externalResorption` · External resorption · <span dir="rtl">امتصاص خارجي</span> · mark: like its main option · on its own: External resorption / <span dir="rtl">امتصاص خارجي</span>
  - `pulp.openApex` · Open apex · <span dir="rtl">ذروة مفتوحة</span> · mark: like its main option · on its own: Open apex / <span dir="rtl">ذروة مفتوحة</span>
  - `pulp.calcified` · Calcified canal · <span dir="rtl">قناة متكلسة</span> · mark: like its main option · on its own: Calcified canal / <span dir="rtl">قناة متكلسة</span>
- `periodontal` · Pocket / bone loss · <span dir="rtl">جيب لثوي أو فقد عظمي</span> · mark: hatch, sky · in a path: Pocket / <span dir="rtl">جيب لثوي</span>
  - `periodontal.pocket45` · Pocket 4–5 mm · <span dir="rtl">جيب 4–5 مم</span> · mark: like its main option · on its own: Pocket 4–5 mm / <span dir="rtl">جيب 4–5 مم</span>
  - `periodontal.pocket6` · Pocket 6 mm or more · <span dir="rtl">جيب 6 مم أو أكثر</span> · mark: like its main option · on its own: Pocket 6 mm or more / <span dir="rtl">جيب 6 مم أو أكثر</span>
  - `periodontal.horizontal` · Horizontal bone loss · <span dir="rtl">فقد عظمي أفقي</span> · mark: like its main option · on its own: Horizontal bone loss / <span dir="rtl">فقد عظمي أفقي</span>
  - `periodontal.vertical` · Vertical bone defect · <span dir="rtl">عيب عظمي عمودي</span> · mark: like its main option · on its own: Vertical bone defect / <span dir="rtl">عيب عظمي عمودي</span>
  - `periodontal.furcation` · Furcation involvement · <span dir="rtl">إصابة مفترق الجذور</span> · mark: like its main option · on its own: Furcation involvement / <span dir="rtl">إصابة مفترق الجذور</span>
    - `periodontal.furcation.grade1` · Grade 1 · <span dir="rtl">الدرجة الأولى</span> · mark: like the option above · on its own: Furcation · grade 1 / <span dir="rtl">مفترق الجذور · الدرجة الأولى</span>
    - `periodontal.furcation.grade2` · Grade 2 · <span dir="rtl">الدرجة الثانية</span> · mark: like the option above · on its own: Furcation · grade 2 / <span dir="rtl">مفترق الجذور · الدرجة الثانية</span>
    - `periodontal.furcation.grade3` · Grade 3 · <span dir="rtl">الدرجة الثالثة</span> · mark: like the option above · on its own: Furcation · grade 3 / <span dir="rtl">مفترق الجذور · الدرجة الثالثة</span>
  - `periodontal.abscess` · Periodontal abscess · <span dir="rtl">خراج لثوي</span> · mark: like its main option · on its own: Gum abscess / <span dir="rtl">خراج لثوي</span>
  - `periodontal.calculus` · Calculus · <span dir="rtl">جير</span> · mark: like its main option · on its own: Calculus / <span dir="rtl">جير</span>
- `recession` · Gum recession · <span dir="rtl">انحسار اللثة</span> · mark: bar, coral · in a path: Recession / <span dir="rtl">انحسار</span>
  - `recession.class1` · Class 1 (mild) · <span dir="rtl">الصنف الأول (خفيف)</span> · mark: like its main option · in a path: class 1 / <span dir="rtl">الصنف الأول</span>
  - `recession.class2` · Class 2 (moderate) · <span dir="rtl">الصنف الثاني (متوسط)</span> · mark: like its main option · in a path: class 2 / <span dir="rtl">الصنف الثاني</span>
  - `recession.class3` · Class 3 (severe) · <span dir="rtl">الصنف الثالث (شديد)</span> · mark: like its main option · in a path: class 3 / <span dir="rtl">الصنف الثالث</span>
- `wear` · Tooth wear · <span dir="rtl">تآكل السن</span> · mark: diamond, amber · in a path: Wear / <span dir="rtl">تآكل</span>
  - `wear.attrition` · Attrition (grinding) · <span dir="rtl">سحل (من الصرير)</span> · mark: like its main option · in a path: attrition / <span dir="rtl">سحل</span>
  - `wear.abrasion` · Abrasion (brushing) · <span dir="rtl">انسحال (من التفريش)</span> · mark: like its main option · in a path: abrasion / <span dir="rtl">انسحال</span>
  - `wear.erosion` · Erosion (acid) · <span dir="rtl">تآكل حمضي</span> · mark: like its main option · in a path: erosion / <span dir="rtl">تآكل حمضي</span>
  - `wear.abfraction` · Abfraction (neck lesion) · <span dir="rtl">آفة عنقية</span> · mark: like its main option · in a path: abfraction / <span dir="rtl">آفة عنقية</span>
- `discoloured` · Discoloured · <span dir="rtl">متغيّر اللون</span> · mark: star, slate · in a path: Discoloured / <span dir="rtl">تلوّن</span>
  - `discoloured.stain` · Surface stain · <span dir="rtl">تصبغ سطحي</span> · mark: like its main option · on its own: Stains / <span dir="rtl">تصبغات</span>
  - `discoloured.fluorosis` · Fluorosis · <span dir="rtl">تفلور</span> · mark: like its main option · on its own: Fluorosis / <span dir="rtl">تفلور</span>
  - `discoloured.tetracycline` · Tetracycline · <span dir="rtl">تتراسيكلين</span> · mark: like its main option · on its own: Tetracycline stain / <span dir="rtl">تصبغ التتراسيكلين</span>
  - `discoloured.nonVital` · Dark non-vital tooth · <span dir="rtl">سن داكن غير حي</span> · mark: like its main option · on its own: Dark tooth / <span dir="rtl">سن داكن</span>
  - `discoloured.whiteSpot` · White spot · <span dir="rtl">بقعة بيضاء</span> · mark: like its main option · on its own: White spot / <span dir="rtl">بقعة بيضاء</span>
- `enamelDefect` · Enamel defect · <span dir="rtl">عيب في المينا</span> · mark: letters “ED”, violet · in a path: Enamel defect / <span dir="rtl">عيب مينا</span>
  - `enamelDefect.hypoplasia` · Hypoplasia · <span dir="rtl">نقص تنسّج</span> · mark: like its main option · on its own: Enamel hypoplasia / <span dir="rtl">نقص تنسّج المينا</span>
  - `enamelDefect.mih` · MIH (molar-incisor hypomineralisation) · <span dir="rtl">نقص تمعدن الأرحاء والقواطع (MIH)</span> · mark: like its main option · in a path: MIH / <span dir="rtl">نقص التمعدن</span> · on its own: MIH / <span dir="rtl">نقص التمعدن (MIH)</span>
  - `enamelDefect.amelogenesis` · Amelogenesis imperfecta · <span dir="rtl">تكوّن المينا الناقص</span> · mark: like its main option · on its own: Amelogenesis imperfecta / <span dir="rtl">تكوّن المينا الناقص</span>
- `malposition` · Malposition · <span dir="rtl">سوء وضع السن</span> · mark: letters “MP”, green · in a path: Malposition / <span dir="rtl">سوء وضع</span>
  - `malposition.rotated` · Rotated · <span dir="rtl">ملتف</span> · mark: like its main option · on its own: Rotated tooth / <span dir="rtl">سن ملتف</span>
  - `malposition.tipped` · Tipped · <span dir="rtl">مائل</span> · mark: like its main option · on its own: Tipped tooth / <span dir="rtl">سن مائل</span>
  - `malposition.drifted` · Drifted · <span dir="rtl">منزاح</span> · mark: like its main option · on its own: Drifted tooth / <span dir="rtl">سن منزاح</span>
  - `malposition.overErupted` · Over-erupted · <span dir="rtl">بازغ زائد</span> · mark: like its main option · on its own: Over-erupted tooth / <span dir="rtl">سن بازغ زائد</span>
  - `malposition.infraOccluded` · Infra-occluded / ankylosed · <span dir="rtl">منخفض الإطباق / ملتصق</span> · mark: like its main option · in a path: infra-occluded / <span dir="rtl">منخفض الإطباق / ملتصق</span> · on its own: Infra-occluded tooth / <span dir="rtl">سن منخفض الإطباق</span>
  - `malposition.ectopic` · Ectopic · <span dir="rtl">خارج مكانه</span> · mark: like its main option · on its own: Ectopic tooth / <span dir="rtl">سن خارج مكانه</span>
  - `malposition.crossbite` · In crossbite · <span dir="rtl">في عضة معكوسة</span> · mark: like its main option · on its own: Crossbite / <span dir="rtl">عضة معكوسة</span>
  - `malposition.crowded` · Crowded · <span dir="rtl">مزدحم</span> · mark: like its main option · on its own: Crowding / <span dir="rtl">ازدحام</span>
  - `malposition.diastema` · Diastema / spacing · <span dir="rtl">فراغ بين الأسنان</span> · mark: like its main option · on its own: Diastema / <span dir="rtl">فراغ بين الأسنان</span>
- `developmental` · Developmental anomaly · <span dir="rtl">شذوذ نمائي</span> · mark: letters “DV”, steel · in a path: Developmental / <span dir="rtl">نمائي</span>
  - `developmental.retainedPrimary` · Retained primary tooth · <span dir="rtl">سن لبني متبقٍّ</span> · mark: like its main option · on its own: Retained primary tooth / <span dir="rtl">سن لبني متبقٍّ</span>
  - `developmental.supernumerary` · Supernumerary · <span dir="rtl">سن زائد</span> · mark: like its main option · on its own: Extra tooth / <span dir="rtl">سن زائد</span>
  - `developmental.pegShaped` · Peg-shaped / small · <span dir="rtl">وتدي / صغير</span> · mark: like its main option · on its own: Peg-shaped tooth / <span dir="rtl">سن وتدي</span>
  - `developmental.fused` · Fused / geminated · <span dir="rtl">ملتحم / توأمي</span> · mark: like its main option · on its own: Fused teeth / <span dir="rtl">أسنان ملتحمة</span>
- `trauma` · Trauma · <span dir="rtl">رضّ (إصابة)</span> · mark: letters “TR”, ink · in a path: Trauma / <span dir="rtl">رضّ</span>
  - `trauma.concussion` · Concussion · <span dir="rtl">ارتجاج</span> · mark: like its main option
  - `trauma.subluxation` · Subluxation · <span dir="rtl">تقلقل</span> · mark: like its main option
  - `trauma.lateral` · Lateral luxation · <span dir="rtl">انزياح جانبي</span> · mark: like its main option
  - `trauma.intrusion` · Intrusion · <span dir="rtl">انغراس</span> · mark: like its main option
  - `trauma.extrusion` · Extrusion · <span dir="rtl">بروز</span> · mark: like its main option
  - `trauma.avulsion` · Avulsion · <span dir="rtl">انقلاع</span> · mark: like its main option
  - `trauma.replanted` · Replanted · <span dir="rtl">معاد زرعه</span> · mark: like its main option
- `appliance` · Appliance on tooth · <span dir="rtl">جهاز على السن</span> · mark: letters “AP”, slate · in a path: Appliance / <span dir="rtl">جهاز</span>
  - `appliance.bracket` · Bracket / band · <span dir="rtl">حاصرة / طوق</span> · mark: like its main option
  - `appliance.retainer` · Fixed retainer · <span dir="rtl">مثبّت ثابت</span> · mark: like its main option
  - `appliance.spaceMaintainer` · Space maintainer · <span dir="rtl">حافظ مسافة</span> · mark: like its main option
  - `appliance.splint` · Splint · <span dir="rtl">جبيرة</span> · mark: like its main option
  - `appliance.clasp` · Denture clasp · <span dir="rtl">مشبك طقم</span> · mark: like its main option
- `sensitive` · Sensitivity · <span dir="rtl">حساسية</span> · mark: letters “S”, sky
- `other` · Other (note) · <span dir="rtl">أخرى (ملاحظة)</span> · mark: other, steel · in a path: Other / <span dir="rtl">أخرى</span>

### Findings shown first, per specialty

| Specialty | Shown first (then the rest, in the order of the tree) |
| --- | --- |
| ortho | `malposition`, `missing`, `impacted`, `developmental`, `extraction`, `appliance`, `caries`, `restoration` |
| aligner | `malposition`, `missing`, `impacted`, `caries`, `restoration`, `crown`, `implant`, `recession` |
| endo | `pulp`, `caries`, `restoration`, `rct`, `crown`, `fractured`, `trauma`, `missing` |
| perio | `periodontal`, `recession`, `mobile`, `missing`, `implant`, `caries`, `restoration`, `crown` |
| prostho | `missing`, `crown`, `abutment`, `pontic`, `implant`, `rct`, `restoration`, `wear`, `malposition`, `extraction` |
| fullrehab | `missing`, `caries`, `restoration`, `crown`, `abutment`, `pontic`, `implant`, `rct`, `wear`, `periodontal`, `fractured`, `mobile`, `extraction` |
| implant | `missing`, `implant`, `extraction`, `periodontal`, `impacted`, `crown`, `pontic`, `abutment` |
| surgery | `impacted`, `extraction`, `missing`, `fractured`, `trauma`, `pulp`, `implant`, `developmental` |
| pedo | `caries`, `restoration`, `pulp`, `trauma`, `enamelDefect`, `developmental`, `missing`, `appliance`, `extraction` |
| cosmetic | `discoloured`, `restoration`, `crown`, `fractured`, `wear`, `malposition`, `enamelDefect`, `recession`, `caries`, `missing` |
| resto | `caries`, `restoration`, `wear`, `sensitive`, `fractured`, `crown`, `rct`, `pulp`, `missing` |
| general | `caries`, `restoration`, `missing`, `pulp`, `rct`, `crown`, `periodontal`, `extraction`, `implant` |
| tmd | `wear`, `fractured`, `mobile`, `missing`, `malposition`, `restoration`, `crown` |

## Plan (what the dentist plans to do)

- `extraction` · Extraction · <span dir="rtl">خلع</span> · mark: extraction
  - `extraction.simple` · Simple · <span dir="rtl">بسيط</span> · mark: like its main option
  - `extraction.surgical` · Surgical · <span dir="rtl">جراحي</span> · mark: like its main option
    - `extraction.surgical.cyst` · With cyst removal · <span dir="rtl">مع إزالة كيسة</span> · mark: like the option above
    - `extraction.surgical.bone` · With bone removal · <span dir="rtl">مع إزالة عظم</span> · mark: like the option above
    - `extraction.surgical.sectioning` · With sectioning · <span dir="rtl">مع تقسيم السن</span> · mark: like the option above
  - `extraction.socket` · With socket preservation · <span dir="rtl">مع حفظ الحُفرة</span> · mark: like its main option
  - `extraction.rootTip` · Root tip · <span dir="rtl">طرف الجذر</span> · mark: like its main option
  - `extraction.coronectomy` · Coronectomy · <span dir="rtl">قطع التاج وترك الجذور</span> · mark: like its main option
  - `extraction.alveoloplasty` · With alveoloplasty · <span dir="rtl">مع تسوية العظم السنخي</span> · mark: like its main option
- `restoration` · Filling / restoration · <span dir="rtl">حشوة / ترميم</span> · mark: restoration · in a path: Restoration / <span dir="rtl">حشوة</span>
  - `restoration.composite` · Composite · <span dir="rtl">كومبوزيت (بلون السن)</span> · mark: like its main option · in a path: composite / <span dir="rtl">كومبوزيت</span>
  - `restoration.amalgam` · Amalgam · <span dir="rtl">ملغم</span> · mark: like its main option
  - `restoration.gic` · GIC (glass ionomer) · <span dir="rtl">زجاجي أيونومر</span> · mark: like its main option · in a path: GIC / <span dir="rtl">زجاجي أيونومر</span>
  - `restoration.temporary` · Temporary · <span dir="rtl">مؤقتة</span> · mark: like its main option
  - `restoration.class` · By class · <span dir="rtl">حسب الصنف</span> · mark: like its main option
    - `restoration.class.i` · Class I · <span dir="rtl">الصنف الأول</span> · mark: like the option above
    - `restoration.class.ii` · Class II · <span dir="rtl">الصنف الثاني</span> · mark: like the option above
    - `restoration.class.iii` · Class III · <span dir="rtl">الصنف الثالث</span> · mark: like the option above
    - `restoration.class.iv` · Class IV · <span dir="rtl">الصنف الرابع</span> · mark: like the option above
    - `restoration.class.v` · Class V · <span dir="rtl">الصنف الخامس</span> · mark: like the option above
  - `restoration.coreBuildUp` · Core build-up · <span dir="rtl">بناء نواة</span> · mark: like its main option
  - `restoration.bonding` · Direct bonding / edge build-up · <span dir="rtl">بناء تجميلي مباشر</span> · mark: like its main option · in a path: direct bonding / <span dir="rtl">بناء تجميلي مباشر</span>
  - `restoration.diastema` · Diastema closure · <span dir="rtl">إغلاق فراغ</span> · mark: like its main option
  - `restoration.replace` · Replace old filling · <span dir="rtl">استبدال حشوة قديمة</span> · mark: like its main option
  - `restoration.repair` · Repair filling · <span dir="rtl">إصلاح حشوة</span> · mark: like its main option
- `rct` · Root canal treatment · <span dir="rtl">علاج جذور</span> · mark: rct · in a path: Root canal / <span dir="rtl">علاج جذور</span>
  - `rct.singleVisit` · Single visit · <span dir="rtl">جلسة واحدة</span> · mark: like its main option
  - `rct.multiVisit` · Multiple visits · <span dir="rtl">عدة جلسات</span> · mark: like its main option
  - `rct.apexification` · Apexification · <span dir="rtl">إغلاق الذروة</span> · mark: like its main option
  - `rct.pulpCap` · Pulp cap · <span dir="rtl">تغطية اللب</span> · mark: like its main option
  - `rct.emergency` · Emergency access · <span dir="rtl">فتح إسعافي</span> · mark: like its main option
  - `rct.regenerative` · Regenerative · <span dir="rtl">علاج تجديدي</span> · mark: like its main option
  - `rct.indirectCap` · Indirect pulp cap · <span dir="rtl">تغطية لب غير مباشرة</span> · mark: like its main option
- `retreatment` · Root canal retreatment · <span dir="rtl">إعادة علاج الجذور</span> · mark: retreatment · in a path: Retreatment / <span dir="rtl">إعادة علاج</span>
  - `retreatment.nonSurgical` · Non-surgical · <span dir="rtl">غير جراحية</span> · mark: like its main option
  - `retreatment.apicoectomy` · Apicoectomy · <span dir="rtl">قطع ذروة الجذر</span> · mark: like its main option
  - `retreatment.postRemoval` · Post removal · <span dir="rtl">إزالة وتد</span> · mark: like its main option
  - `retreatment.retrieval` · Instrument retrieval · <span dir="rtl">استخراج أداة مكسورة</span> · mark: like its main option
  - `retreatment.perforationRepair` · Perforation repair · <span dir="rtl">إصلاح انثقاب</span> · mark: like its main option
- `postCore` · Post and core · <span dir="rtl">وتد وبناء</span> · mark: postCore · in a path: Post & core / <span dir="rtl">وتد وبناء</span>
  - `postCore.fibre` · Fibre post · <span dir="rtl">وتد ليفي</span> · mark: like its main option
  - `postCore.cast` · Cast post · <span dir="rtl">وتد مصبوب</span> · mark: like its main option
- `crown` · Crown · <span dir="rtl">تاج</span> · mark: crown
  - `crown.zirconia` · Zirconia · <span dir="rtl">زركون</span> · mark: like its main option
  - `crown.pfm` · PFM (porcelain on metal) · <span dir="rtl">خزف على معدن</span> · mark: like its main option · in a path: PFM / <span dir="rtl">خزف على معدن</span>
  - `crown.emax` · IPS e.max (glass ceramic) · <span dir="rtl">إي ماكس (خزف زجاجي)</span> · mark: like its main option · in a path: IPS e.max / <span dir="rtl">إي ماكس</span>
  - `crown.fullMetal` · Full metal · <span dir="rtl">معدن كامل</span> · mark: like its main option
  - `crown.temporary` · Temporary · <span dir="rtl">مؤقت</span> · mark: like its main option
  - `crown.implantSupported` · On an implant · <span dir="rtl">على زرعة</span> · mark: like its main option
  - `crown.endocrown` · Endocrown · <span dir="rtl">إندوكراون</span> · mark: like its main option
  - `crown.gold` · Gold · <span dir="rtl">ذهب</span> · mark: like its main option
  - `crown.strip` · Strip crown (composite) · <span dir="rtl">تاج شريطي (كومبوزيت)</span> · mark: like its main option · in a path: strip crown / <span dir="rtl">تاج شريطي</span>
  - `crown.recement` · Re-cement · <span dir="rtl">إعادة تثبيت</span> · mark: like its main option
- `onlay` · Onlay / inlay · <span dir="rtl">أونلاي / إنلاي</span> · mark: onlay · in a path: Onlay / <span dir="rtl">أونلاي</span>
  - `onlay.inlay` · Inlay · <span dir="rtl">إنلاي</span> · mark: like its main option
  - `onlay.onlay` · Onlay · <span dir="rtl">أونلاي</span> · mark: like its main option
  - `onlay.overlay` · Overlay · <span dir="rtl">أوفرلاي</span> · mark: like its main option
- `veneer` · Veneer · <span dir="rtl">قشرة (فينير)</span> · mark: veneer · in a path: Veneer / <span dir="rtl">فينير</span>
  - `veneer.ceramic` · Ceramic · <span dir="rtl">خزفي</span> · mark: like its main option
  - `veneer.composite` · Composite · <span dir="rtl">كومبوزيت</span> · mark: like its main option
  - `veneer.noPrep` · No-prep · <span dir="rtl">بدون تحضير</span> · mark: like its main option
- `bridgeAbutment` · Bridge abutment · <span dir="rtl">دعامة جسر</span> · mark: bridgeAbutment
  - `bridgeAbutment.conventional` · Conventional · <span dir="rtl">تقليدي</span> · mark: like its main option
  - `bridgeAbutment.resinBonded` · Resin-bonded · <span dir="rtl">لاصق (راتنجي)</span> · mark: like its main option · in a path: resin-bonded / <span dir="rtl">لاصق</span>
  - `bridgeAbutment.implant` · On an implant · <span dir="rtl">على زرعة</span> · mark: like its main option
  - `bridgeAbutment.cantilever` · Cantilever · <span dir="rtl">كابولي</span> · mark: like its main option
- `bridgePontic` · Bridge pontic · <span dir="rtl">وسيط جسر</span> · mark: bridgePontic
  - `bridgePontic.conventional` · Conventional · <span dir="rtl">تقليدي</span> · mark: like its main option
  - `bridgePontic.resinBonded` · Resin-bonded · <span dir="rtl">لاصق (راتنجي)</span> · mark: like its main option · in a path: resin-bonded / <span dir="rtl">لاصق</span>
  - `bridgePontic.implant` · On an implant · <span dir="rtl">على زرعة</span> · mark: like its main option
  - `bridgePontic.cantilever` · Cantilever · <span dir="rtl">كابولي</span> · mark: like its main option
- `implant` · Implant · <span dir="rtl">زرعة</span> · mark: implant
  - `implant.immediate` · Immediate placement · <span dir="rtl">زرع فوري</span> · mark: like its main option
  - `implant.delayed` · Delayed placement · <span dir="rtl">زرع مؤجل</span> · mark: like its main option
  - `implant.boneGraft` · With bone graft · <span dir="rtl">مع ترقيع عظمي</span> · mark: like its main option
  - `implant.sinusLift` · With sinus lift · <span dir="rtl">مع رفع الجيب</span> · mark: like its main option
    - `implant.sinusLift.lateral` · Lateral window · <span dir="rtl">نافذة جانبية</span> · mark: like the option above
    - `implant.sinusLift.crestal` · Crestal approach · <span dir="rtl">من قمة العرف</span> · mark: like the option above
  - `implant.gbr` · GBR (guided bone regeneration) · <span dir="rtl">تجديد العظم الموجَّه</span> · mark: like its main option · in a path: GBR / <span dir="rtl">تجديد العظم الموجَّه</span>
  - `implant.immediateLoading` · Immediate loading · <span dir="rtl">تحميل فوري</span> · mark: like its main option
  - `implant.secondStage` · Second stage (uncovering) · <span dir="rtl">المرحلة الثانية (كشف الزرعة)</span> · mark: like its main option · in a path: second stage / <span dir="rtl">المرحلة الثانية</span>
  - `implant.removal` · Implant removal · <span dir="rtl">إزالة زرعة</span> · mark: like its main option
  - `implant.periTreatment` · Peri-implantitis treatment · <span dir="rtl">علاج التهاب حول الزرعة</span> · mark: like its main option · in a path: treat peri-implantitis / <span dir="rtl">علاج التهاب حول الزرعة</span>
  - `implant.softTissue` · Soft-tissue graft · <span dir="rtl">طُعم نسيج رخو</span> · mark: like its main option
  - `implant.attachment` · Overdenture attachment · <span dir="rtl">وصلة طقم فوق الزرعات</span> · mark: like its main option
- `scaling` · Scaling and root planing · <span dir="rtl">تنظيف وتسوية الجذور</span> · mark: scaling · in a path: Scaling / <span dir="rtl">تنظيف</span>
  - `scaling.supra` · Supragingival · <span dir="rtl">فوق اللثة</span> · mark: like its main option
  - `scaling.rootPlaning` · Root planing · <span dir="rtl">تسوية الجذور</span> · mark: like its main option
  - `scaling.laser` · Laser · <span dir="rtl">ليزر</span> · mark: like its main option
  - `scaling.subgingival` · Subgingival · <span dir="rtl">تحت اللثة</span> · mark: like its main option
  - `scaling.maintenance` · Maintenance visit · <span dir="rtl">جلسة متابعة لثوية</span> · mark: like its main option
- `perioSurgery` · Gum surgery · <span dir="rtl">جراحة لثة</span> · mark: perioSurgery
  - `perioSurgery.flap` · Flap surgery · <span dir="rtl">جراحة شريحة</span> · mark: like its main option
  - `perioSurgery.graft` · Gum graft · <span dir="rtl">طُعم لثوي</span> · mark: like its main option
  - `perioSurgery.crownLengthening` · Crown lengthening · <span dir="rtl">إطالة التاج</span> · mark: like its main option
  - `perioSurgery.regenerative` · Regenerative · <span dir="rtl">علاج تجديدي</span> · mark: like its main option
  - `perioSurgery.gingivectomy` · Gingivectomy / contouring · <span dir="rtl">قطع أو تجميل اللثة</span> · mark: like its main option · in a path: gingivectomy / <span dir="rtl">قطع أو تجميل اللثة</span>
  - `perioSurgery.rootCoverage` · Root coverage · <span dir="rtl">تغطية الجذر</span> · mark: like its main option
  - `perioSurgery.pocketReduction` · Pocket reduction · <span dir="rtl">تقليل الجيوب</span> · mark: like its main option
  - `perioSurgery.frenectomy` · Frenectomy · <span dir="rtl">قطع اللجام</span> · mark: like its main option
- `orthoMove` · Orthodontic movement · <span dir="rtl">حركة تقويمية</span> · mark: orthoMove · in a path: Tooth movement / <span dir="rtl">حركة تقويمية</span>
  - `orthoMove.intrusion` · Intrusion · <span dir="rtl">غرس السن</span> · mark: like its main option
  - `orthoMove.extrusion` · Extrusion · <span dir="rtl">سحب السن للخارج</span> · mark: like its main option
  - `orthoMove.uprighting` · Uprighting · <span dir="rtl">تعديل الميلان</span> · mark: like its main option
  - `orthoMove.derotation` · De-rotation · <span dir="rtl">تدوير السن</span> · mark: like its main option
  - `orthoMove.ipr` · IPR (slenderising) · <span dir="rtl">تحجيم بين السنّي</span> · mark: like its main option · in a path: IPR / <span dir="rtl">تحجيم بين السنّي</span>
  - `orthoMove.tad` · TAD (mini-screw) · <span dir="rtl">مسمار تثبيت مؤقت</span> · mark: like its main option · in a path: TAD / <span dir="rtl">مسمار تثبيت مؤقت</span>
  - `orthoMove.spaceClosure` · Space closure · <span dir="rtl">إغلاق مسافة</span> · mark: like its main option
  - `orthoMove.spaceOpening` · Space opening · <span dir="rtl">فتح مسافة</span> · mark: like its main option
  - `orthoMove.distalisation` · Distalisation · <span dir="rtl">إرجاع للخلف</span> · mark: like its main option
  - `orthoMove.torque` · Torque · <span dir="rtl">تورك</span> · mark: like its main option
  - `orthoMove.bracket` · Bracket / band · <span dir="rtl">حاصرة / طوق</span> · mark: like its main option
  - `orthoMove.attachment` · Aligner attachment · <span dir="rtl">ملحق للمصفّف</span> · mark: like its main option
- `whitening` · Whitening · <span dir="rtl">تبييض</span> · mark: whitening
  - `whitening.inOffice` · In the clinic · <span dir="rtl">في العيادة</span> · mark: like its main option
  - `whitening.home` · At home · <span dir="rtl">في المنزل</span> · mark: like its main option
  - `whitening.internal` · Internal (non-vital) · <span dir="rtl">داخلي (سن ميت)</span> · mark: like its main option · in a path: internal / <span dir="rtl">داخلي</span>
- `sealant` · Fissure sealant · <span dir="rtl">سادّ شقوق</span> · mark: sealant · in a path: Sealant / <span dir="rtl">سادّ شقوق</span>
  - `sealant.resin` · Resin · <span dir="rtl">راتنجي</span> · mark: like its main option
  - `sealant.gic` · GIC (glass ionomer) · <span dir="rtl">زجاجي أيونومر</span> · mark: like its main option · in a path: GIC / <span dir="rtl">زجاجي أيونومر</span>
  - `sealant.prr` · PRR (preventive resin restoration) · <span dir="rtl">حشوة راتنجية وقائية</span> · mark: like its main option · in a path: PRR / <span dir="rtl">حشوة راتنجية وقائية</span>
- `pulpotomy` · Pulpotomy · <span dir="rtl">بتر لب</span> · mark: pulpotomy
  - `pulpotomy.mta` · MTA · <span dir="rtl">MTA</span> · mark: like its main option
  - `pulpotomy.formocresol` · Formocresol · <span dir="rtl">الفورموكريزول</span> · mark: like its main option
  - `pulpotomy.pulpectomy` · Pulpectomy · <span dir="rtl">استئصال اللب</span> · mark: like its main option
- `ssc` · Stainless-steel crown · <span dir="rtl">تاج فولاذي</span> · mark: ssc · in a path: SS crown / <span dir="rtl">تاج فولاذي</span>
  - `ssc.hall` · Hall technique · <span dir="rtl">تقنية هول</span> · mark: like its main option
  - `ssc.conventional` · Conventional · <span dir="rtl">تقليدي</span> · mark: like its main option
  - `ssc.zirconia` · Zirconia · <span dir="rtl">زركون</span> · mark: like its main option
- `spaceMaintainer` · Space maintainer · <span dir="rtl">حافظ مسافة</span> · mark: spaceMaintainer
  - `spaceMaintainer.bandLoop` · Band and loop · <span dir="rtl">حلقة وعروة</span> · mark: like its main option
  - `spaceMaintainer.lingualArch` · Lingual arch · <span dir="rtl">قوس لساني</span> · mark: like its main option
  - `spaceMaintainer.nance` · Nance appliance · <span dir="rtl">جهاز نانس</span> · mark: like its main option
  - `spaceMaintainer.distalShoe` · Distal shoe · <span dir="rtl">حذاء وحشي</span> · mark: like its main option
  - `spaceMaintainer.removable` · Removable · <span dir="rtl">متحرك</span> · mark: like its main option
- `observe` · Observe / monitor · <span dir="rtl">مراقبة / متابعة</span> · mark: observe · in a path: Monitor / <span dir="rtl">متابعة</span>
  - `observe.threeMonths` · Review in 3 months · <span dir="rtl">مراجعة بعد 3 أشهر</span> · mark: like its main option
  - `observe.sixMonths` · Review in 6 months · <span dir="rtl">مراجعة بعد 6 أشهر</span> · mark: like its main option
  - `observe.fluoride` · With fluoride · <span dir="rtl">مع الفلورايد</span> · mark: like its main option
- `rootResection` · Hemisection / root amputation · <span dir="rtl">شطر السن أو بتر جذر</span> · mark: letters “HS” · in a path: Root resection / <span dir="rtl">بتر جذر</span>
  - `rootResection.hemisection` · Hemisection · <span dir="rtl">شطر السن</span> · mark: like its main option
  - `rootResection.amputation` · Root amputation · <span dir="rtl">بتر جذر</span> · mark: like its main option
  - `rootResection.bicuspidisation` · Bicuspidisation · <span dir="rtl">فصل إلى ضاحكين</span> · mark: like its main option
- `splint` · Splint / fixed retainer · <span dir="rtl">جبيرة أو مثبّت ثابت</span> · mark: bar · in a path: Splint / <span dir="rtl">جبيرة</span>
  - `splint.periodontal` · Periodontal splint · <span dir="rtl">جبيرة لثوية</span> · mark: like its main option
  - `splint.trauma` · Trauma splint · <span dir="rtl">جبيرة رضّية</span> · mark: like its main option
  - `splint.retainer` · Fixed orthodontic retainer · <span dir="rtl">مثبّت تقويمي ثابت</span> · mark: like its main option · in a path: fixed retainer / <span dir="rtl">مثبّت تقويمي ثابت</span>
- `occlusalAdjust` · Occlusal adjustment · <span dir="rtl">تعديل الإطباق</span> · mark: letters “OA”
  - `occlusalAdjust.selective` · Selective grinding · <span dir="rtl">سحل انتقائي</span> · mark: like its main option
  - `occlusalAdjust.highSpot` · High-spot removal · <span dir="rtl">إزالة نقطة عالية</span> · mark: like its main option
- `denture` · Removable denture tooth · <span dir="rtl">سن في طقم متحرك</span> · mark: letters “RD” · in a path: Denture / <span dir="rtl">طقم متحرك</span>
  - `denture.acrylic` · Acrylic partial · <span dir="rtl">جزئي أكريلي</span> · mark: like its main option
  - `denture.cast` · Cast partial (metal) · <span dir="rtl">جزئي معدني</span> · mark: like its main option · in a path: cast partial / <span dir="rtl">جزئي معدني</span>
  - `denture.flexible` · Flexible partial · <span dir="rtl">جزئي مرن</span> · mark: like its main option
  - `denture.complete` · Complete denture · <span dir="rtl">طقم كامل</span> · mark: like its main option
  - `denture.overdenture` · Overdenture · <span dir="rtl">طقم فوق جذور أو زرعات</span> · mark: like its main option
  - `denture.immediate` · Immediate denture · <span dir="rtl">طقم فوري</span> · mark: like its main option
  - `denture.clasp` · Clasp / rest on this tooth · <span dir="rtl">مشبك / مرتكز على هذا السن</span> · mark: like its main option · in a path: clasp / rest / <span dir="rtl">مشبك / مرتكز</span>
- `exposure` · Surgical exposure · <span dir="rtl">كشف جراحي</span> · mark: triangle · in a path: Exposure / <span dir="rtl">كشف جراحي</span>
  - `exposure.bonding` · Exposure and bonding (traction) · <span dir="rtl">كشف ولصق (شدّ تقويمي)</span> · mark: like its main option · in a path: exposure and bonding / <span dir="rtl">كشف ولصق</span>
  - `exposure.operculectomy` · Operculectomy · <span dir="rtl">استئصال الغطاء اللثوي</span> · mark: like its main option
- `lesionSurgery` · Cyst / lesion surgery · <span dir="rtl">جراحة كيس أو آفة</span> · mark: hatch · in a path: Lesion surgery / <span dir="rtl">جراحة آفة</span>
  - `lesionSurgery.enucleation` · Enucleation · <span dir="rtl">استئصال كامل</span> · mark: like its main option
  - `lesionSurgery.marsupialisation` · Marsupialisation · <span dir="rtl">تجييب الكيس</span> · mark: like its main option
  - `lesionSurgery.biopsy` · Biopsy · <span dir="rtl">خزعة</span> · mark: like its main option
  - `lesionSurgery.curettage` · Apical curettage · <span dir="rtl">تجريف ذروي</span> · mark: like its main option
  - `lesionSurgery.drainage` · Incision and drainage · <span dir="rtl">شق وتصريف</span> · mark: like its main option
- `replant` · Replantation / transplantation · <span dir="rtl">إعادة زرع أو نقل سن</span> · mark: letters “RP” · in a path: Replant / transplant / <span dir="rtl">زرع أو نقل سن</span>
  - `replant.replantation` · Replantation · <span dir="rtl">إعادة زرع</span> · mark: like its main option
  - `replant.autotransplant` · Autotransplantation · <span dir="rtl">نقل سن ذاتي</span> · mark: like its main option
- `fluoride` · Fluoride / preventive · <span dir="rtl">فلورايد أو وقاية</span> · mark: letters “F” · in a path: Preventive / <span dir="rtl">وقاية</span>
  - `fluoride.varnish` · Fluoride varnish · <span dir="rtl">ورنيش الفلورايد</span> · mark: like its main option
  - `fluoride.sdf` · SDF (silver diamine fluoride) · <span dir="rtl">فلوريد ثنائي أمين الفضة (SDF)</span> · mark: like its main option · in a path: SDF / <span dir="rtl">فلوريد ثنائي أمين الفضة</span>
  - `fluoride.remineralising` · Remineralising · <span dir="rtl">إعادة تمعدن</span> · mark: like its main option
  - `fluoride.infiltration` · Resin infiltration · <span dir="rtl">ارتشاح راتنجي</span> · mark: like its main option
  - `fluoride.desensitising` · Desensitising · <span dir="rtl">إزالة الحساسية</span> · mark: like its main option
- `recontour` · Recontouring · <span dir="rtl">إعادة تشكيل السن</span> · mark: diamond · in a path: Recontouring / <span dir="rtl">إعادة تشكيل</span>
  - `recontour.enameloplasty` · Enameloplasty · <span dir="rtl">تشكيل المينا</span> · mark: like its main option
  - `recontour.microabrasion` · Microabrasion · <span dir="rtl">سحل مجهري</span> · mark: like its main option
- `other` · Other (note) · <span dir="rtl">أخرى (ملاحظة)</span> · mark: other · in a path: Other / <span dir="rtl">أخرى</span>

### Planned options shown first, per specialty

| Specialty | Shown first (then the rest, in the order of the tree) |
| --- | --- |
| ortho | `extraction`, `orthoMove`, `restoration`, `observe`, `exposure`, `splint` |
| aligner | `orthoMove`, `extraction`, `restoration`, `whitening`, `recontour` |
| endo | `rct`, `retreatment`, `postCore`, `crown`, `onlay`, `restoration`, `extraction`, `rootResection` |
| perio | `scaling`, `perioSurgery`, `extraction`, `implant`, `observe`, `splint`, `rootResection`, `occlusalAdjust` |
| prostho | `crown`, `bridgeAbutment`, `bridgePontic`, `implant`, `onlay`, `veneer`, `postCore`, `extraction`, `denture`, `occlusalAdjust` |
| fullrehab | `crown`, `bridgeAbutment`, `bridgePontic`, `implant`, `extraction`, `onlay`, `veneer`, `postCore`, `rct`, `scaling`, `perioSurgery`, `denture`, `occlusalAdjust` |
| implant | `implant`, `extraction`, `bridgePontic`, `bridgeAbutment`, `crown`, `denture`, `lesionSurgery` |
| surgery | `extraction`, `lesionSurgery`, `exposure`, `implant`, `replant`, `observe`, `restoration` |
| pedo | `pulpotomy`, `ssc`, `spaceMaintainer`, `sealant`, `restoration`, `extraction`, `fluoride`, `replant` |
| cosmetic | `veneer`, `whitening`, `crown`, `onlay`, `restoration`, `recontour` |
| resto | `restoration`, `onlay`, `crown`, `rct`, `postCore`, `extraction`, `fluoride` |
| general | `restoration`, `crown`, `rct`, `extraction`, `scaling`, `implant`, `fluoride` |
| tmd | `occlusalAdjust`, `crown`, `onlay`, `restoration`, `observe` |
