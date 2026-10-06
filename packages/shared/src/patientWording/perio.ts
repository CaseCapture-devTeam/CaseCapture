import { labelWording, wordingMap } from './key.js';

/** Periodontics (gums). Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Diagnosis
  ['Plaque-induced gingivitis', 'Red, swollen gums caused by plaque, a sticky film of germs on the teeth', 'لثة محمرّة ومنتفخة سببها البلاك، وهو طبقة لزجة من الجراثيم على الأسنان'],
  ['Periodontitis Stage I', 'Gum inflammation affecting the bone around the teeth: early stage (1 of 4)', 'التهاب لثة يصل إلى العظم حول الأسنان: مرحلة مبكرة (1 من 4)'],
  ['Stage II', 'Gum inflammation affecting the bone around the teeth: moderate stage (2 of 4)', 'التهاب لثة يصل إلى العظم حول الأسنان: مرحلة متوسطة (2 من 4)'],
  ['Stage III', 'Gum inflammation affecting the bone around the teeth: advanced stage (3 of 4)', 'التهاب لثة يصل إلى العظم حول الأسنان: مرحلة متقدمة (3 من 4)'],
  ['Stage IV', 'Gum inflammation with extensive loss of bone around the teeth: stage 4 of 4', 'التهاب لثة مع فقدان كبير للعظم حول الأسنان: المرحلة 4 من 4'],
  ['Grade A', 'The gum condition is expected to progress slowly (grade A)', 'من المتوقع أن يتقدم التهاب اللثة ببطء (الدرجة أ)'],
  ['Grade B', 'The gum condition is expected to progress at a moderate pace (grade B)', 'من المتوقع أن يتقدم التهاب اللثة بوتيرة متوسطة (الدرجة ب)'],
  ['Grade C', 'The gum condition is likely to progress quickly (grade C), so it needs close care', 'من المرجح أن يتقدم التهاب اللثة بسرعة (الدرجة ج)، لذا يحتاج إلى عناية دقيقة'],
  ['Peri-implant mucositis', 'Inflamed gum around a dental implant, without bone loss', 'التهاب في اللثة حول الزرعة دون فقدان للعظم'],
  ['Peri-implantitis', 'Inflammation around a dental implant that is affecting the bone', 'التهاب حول الزرعة وصل إلى العظم المحيط بها'],

  // ---- Problem list / Risk factors
  ['Smoking', 'Smoking, which makes the gums heal less well', 'التدخين، وهو يضعف قدرة اللثة على الشفاء'],
  ['Diabetes', 'Diabetes, which can make gum problems harder to control', 'السكري، وقد يجعل السيطرة على مشاكل اللثة أصعب'],
  ['Poor oral hygiene', 'Your teeth and gums need more thorough cleaning', 'الأسنان واللثة بحاجة إلى تنظيف وعناية أدق'],
  ['Plaque-retentive restorations', 'Old fillings or crowns whose edges trap plaque', 'حشوات أو تلبيسات قديمة تحتجز حوافها البلاك'],
  ['Genetic susceptibility', 'A family tendency to gum problems', 'استعداد عائلي لمشاكل اللثة'],
  ['Stress', 'Stress, which can affect how well your gums cope', 'الضغط النفسي، وقد يؤثر في قدرة اللثة على المقاومة'],

  // ---- Problem list / Clinical findings
  ['Bleeding on probing', 'The gums bleed when gently checked with a small probe', 'اللثة تنزف عند فحصها بمسبار صغير'],
  ['Deep pockets (>5mm)', 'Deep gaps between the teeth and gums, more than 5 mm', 'فراغات عميقة بين الأسنان واللثة تزيد عن 5 مم'],
  ['Gingival recession', 'The gums have pulled back, showing more of the tooth root', 'انحسرت اللثة وظهر جزء أكبر من جذر السن'],
  ['Furcation involvement', 'The gum problem has reached the area between the roots of a back tooth', 'وصل الالتهاب إلى المنطقة بين جذور سن خلفي'],
  ['Tooth mobility', 'Some teeth are loose', 'بعض الأسنان متحركة'],
  ['Suppuration', 'Pus is coming out from around a tooth', 'خروج صديد من حول السن'],
  ['Radiographic bone loss', 'X-rays show some loss of the bone around the teeth', 'الأشعة تُظهر فقدانًا في العظم حول الأسنان'],
  ['Heavy calculus', 'A lot of hard tartar has built up on the teeth', 'تراكم كثير من الجير (الترسبات الصلبة) على الأسنان'],

  // ---- Treatment plan / Diagnosis
  ['Generalized Stage III Grade B', 'Gum inflammation in most of the mouth: advanced stage, moderate pace', 'التهاب لثة في معظم الفم: مرحلة متقدمة بوتيرة متوسطة'],
  ['Localized Stage II', 'Gum inflammation in a few areas of the mouth: moderate stage', 'التهاب لثة في مناطق محددة من الفم: مرحلة متوسطة'],
  ['Gingivitis', 'Red, swollen gums that bleed easily', 'لثة محمرّة ومنتفخة تنزف بسهولة'],

  // ---- Treatment plan / Prognosis (what we expect)
  ['Good', 'We expect this tooth or area to do well with treatment and care', 'نتوقع أن يستجيب هذا السن أو هذه المنطقة جيدًا للعلاج والعناية'],
  ['Fair', 'We expect a fair response, with regular follow-up', 'نتوقع استجابة مقبولة مع متابعة منتظمة'],
  ['Questionable', 'The outlook is uncertain, so we will watch this tooth closely', 'التوقعات غير مؤكدة، وسنتابع هذا السن عن قرب'],
  ['Hopeless', 'This tooth is unlikely to last and may need to be removed', 'من غير المرجح أن يبقى هذا السن، وقد يلزم خلعه'],

  // ---- Treatment plan / Non-surgical therapy
  ['SRP full mouth', 'Deep cleaning below the gums, done for the whole mouth', 'تنظيف عميق تحت اللثة للفم كله'],
  ['SRP by quadrant', 'Deep cleaning below the gums, one section of the mouth at a time', 'تنظيف عميق تحت اللثة، يُجرى لكل جزء من الفم على حدة'],
  ['Adjunctive antibiotics', 'Antibiotics alongside the cleaning to help the gums heal', 'مضاد حيوي إلى جانب التنظيف لمساعدة اللثة على الشفاء'],

  // ---- Treatment plan / Surgical therapy
  ['Flap surgery', 'A gum operation: the gum is lifted to clean the roots underneath', 'عملية في اللثة: ترفع اللثة لتنظيف الجذور تحتها'],
  ['Regenerative (GTR/graft)', 'A gum operation using a graft or membrane to help rebuild lost bone', 'عملية في اللثة بطعم أو غشاء للمساعدة في تعويض العظم المفقود'],
  ['Resective', 'A gum operation that reshapes gum and bone to remove deep pockets', 'عملية في اللثة تعيد تشكيل اللثة والعظم للتخلص من الجيوب العميقة'],
  ['None', 'No gum operation is needed', 'لا حاجة لعملية في اللثة'],

  // ---- Treatment plan / Maintenance
  ['3-month recall', 'Check-up and cleaning visits every 3 months', 'زيارات فحص وتنظيف كل 3 أشهر'],
  ['6-month recall', 'Check-up and cleaning visits every 6 months', 'زيارات فحص وتنظيف كل 6 أشهر'],
  ['Home-care reinforcement', 'Coaching you on how to clean well at home', 'تدريبك على العناية الجيدة بالفم والأسنان في المنزل'],

  // ---- Treatment steps / Phase I – Non-surgical
  ['Oral hygiene instruction', 'Showing you the best way to brush and clean between your teeth', 'توضيح أفضل طريقة لتنظيف الأسنان وما بينها'],
  ['Scaling & root planing', 'Deep cleaning of the teeth and roots below the gums', 'تنظيف عميق للأسنان والجذور تحت اللثة'],
  ['Remove plaque-retentive factors', 'Fixing or smoothing anything that traps plaque, like rough fillings', 'إصلاح أو تنعيم أي شيء يحتجز البلاك، مثل الحشوات الخشنة'],
  ['Local antimicrobial', 'Placing a germ-killing gel or chip in the deep gum pockets', 'وضع جل أو شريحة مطهّرة في جيوب اللثة العميقة'],
  ['Occlusal adjustment', 'Small adjustments so your upper and lower teeth meet comfortably', 'تعديلات صغيرة لتلتقي الأسنان العلوية والسفلية بارتياح'],

  // ---- Treatment steps / Re-evaluation
  ['Re-probe pockets', 'Measuring the gaps around your teeth again to see how the gums have healed', 'قياس الفراغات حول الأسنان مجددًا لمعرفة مدى شفاء اللثة'],
  ['Assess bleeding on probing', 'Checking whether your gums still bleed', 'فحص ما إذا كانت اللثة ما زالت تنزف'],
  ['Plaque score', 'Checking how clean your teeth are', 'فحص مدى نظافة الأسنان'],
  ['Decide surgical need', 'Deciding together whether a gum operation is needed', 'تحديد ما إذا كانت هناك حاجة لعملية في اللثة'],

  // ---- Treatment steps / Phase II – Surgical / Maintenance
  ['Open-flap debridement', 'Lifting the gum to clean the roots and the bone underneath', 'رفع اللثة لتنظيف الجذور والعظم تحتها'],
  ['Osseous surgery', 'Reshaping the bone around the teeth so the gum can fit tightly', 'إعادة تشكيل العظم حول الأسنان لتلتصق اللثة به جيدًا'],
  ['GTR / bone graft', 'Using a graft or membrane to help rebuild bone around the tooth', 'استخدام طعم أو غشاء للمساعدة في تعويض العظم حول السن'],
  ['Soft-tissue graft', 'Adding a small piece of gum tissue to cover exposed roots', 'إضافة قطعة صغيرة من نسيج اللثة لتغطية الجذور المكشوفة'],
  ['Crown lengthening', 'Reshaping the gum so more of the tooth shows, to hold a filling or crown', 'إعادة تشكيل اللثة ليظهر جزء أكبر من السن لتثبيت حشو أو تلبيسة'],
  ['Supportive maintenance recall', 'Regular check-up and cleaning visits to keep your gums healthy', 'زيارات فحص وتنظيف منتظمة للحفاظ على صحة اللثة'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Phase I – Non-surgical', 'First stage: treatment without surgery', 'المرحلة الأولى: علاج بدون جراحة'],
    ['Re-evaluation', 'Check-up: how your gums are doing', 'فحص للاطمئنان على حالة اللثة'],
    ['Phase II – Surgical / Maintenance', 'Next stage: surgery if needed, then upkeep', 'المرحلة الثانية: جراحة عند الحاجة ثم المتابعة'],
  ],
  planRows: [
    ['Diagnosis', 'Our diagnosis', 'التشخيص'],
    ['Prognosis', 'What to expect', 'المتوقع من العلاج'],
    ['Non-surgical therapy', 'Treatment without surgery', 'العلاج بدون جراحة'],
    ['Surgical therapy', 'Surgical treatment', 'العلاج الجراحي'],
    ['Maintenance', 'Keeping your gums healthy', 'الحفاظ على صحة اللثة'],
  ],
});
