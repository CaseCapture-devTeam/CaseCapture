import { labelWording, wordingMap } from './key.js';

/** Prosthodontics (crowns, bridges, dentures). Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Missing / failing teeth
  ['Single missing tooth', 'One tooth is missing', 'سن واحد مفقود'],
  ['Multiple missing teeth', 'Several teeth are missing', 'عدة أسنان مفقودة'],
  ['Failing restoration', 'An existing filling, crown or bridge is worn or no longer working well', 'حشو أو تلبيسة أو جسر موجود متآكل أو لم يعد يؤدي وظيفته جيدًا'],
  ['Fractured tooth', 'A tooth is broken or cracked', 'سن مكسور أو متشقق'],
  ['Non-restorable tooth', 'A tooth too damaged to repair, so it will probably need to be removed', 'سن متضرر جدًا لا يمكن إصلاحه، وغالبًا سيلزم خلعه'],
  ['Retained root', 'Only the root of a tooth remains in the gum', 'بقي جذر السن فقط داخل اللثة'],

  // ---- Problem list / Occlusion & function
  ['Loss of vertical dimension', 'Your bite has become lower because teeth are worn down or missing', 'انخفضت العضة بسبب تآكل الأسنان أو فقدانها'],
  ['Worn dentition', 'Your teeth are worn down', 'الأسنان متآكلة'],
  ['Occlusal interference', 'Some teeth touch too early or in the wrong way when you bite', 'بعض الأسنان تتلامس مبكرًا أو بطريقة غير مناسبة عند العض'],
  ['Parafunction / bruxism', 'Grinding or clenching your teeth, often during sleep', 'صرير الأسنان أو الضغط عليها، غالبًا أثناء النوم'],
  ['Adequate inter-arch space', 'There is enough room between your upper and lower teeth for the new work', 'توجد مساحة كافية بين الأسنان العلوية والسفلية للتركيبة الجديدة'],
  ['Reduced inter-arch space', 'There is limited room between your upper and lower teeth for the new work', 'المساحة بين الأسنان العلوية والسفلية محدودة للتركيبة الجديدة'],

  // ---- Problem list / Findings
  ['Discolored tooth', 'A tooth that has changed colour', 'سن تغيّر لونه'],
  ['Short clinical crown', 'The visible part of the tooth is short', 'الجزء الظاهر من السن قصير'],
  ['Subgingival margin', 'The edge of the damage or old work lies below the gum line', 'حافة التلف أو الترميم القديم تحت خط اللثة'],
  ['Insufficient tooth structure', 'There is not much healthy tooth left to hold a restoration', 'لا يتبقى من السن السليم ما يكفي لتثبيت ترميم'],
  ['Endodontically treated', 'This tooth has had root canal treatment', 'سبق علاج عصب هذا السن'],
  ['Periodontally involved', 'The gum and bone around this tooth are affected', 'اللثة والعظم حول هذا السن متأثران'],

  // ---- Treatment plan / Prosthesis type
  ['Single crown', 'One cap (crown) that covers and protects a tooth', 'تلبيسة (تاج) واحدة تغطي السن وتحميه'],
  ['3-unit bridge', 'A fixed bridge of 3 joined units that replaces a missing tooth', 'جسر ثابت من 3 وحدات متصلة يعوّض سنًا مفقودًا'],
  ['Cantilever bridge', 'A fixed bridge held by a tooth on one side only, replacing a missing tooth', 'جسر ثابت يستند إلى سن من جهة واحدة لتعويض سن مفقود'],
  ['Maryland bridge', 'A bridge with thin wings glued to the back of the neighbouring teeth', 'جسر بجناحين رفيعين يُلصقان خلف الأسنان المجاورة'],
  ['Inlay / Onlay', 'A strong, custom-made filling that fits inside or over the top of a tooth', 'حشو قوي مصنوع خصيصًا يوضع داخل السن أو فوق سطحه'],
  ['Veneer', 'A thin shell bonded to the front of a tooth to improve its look', 'قشرة رقيقة تُلصق على واجهة السن لتحسين مظهره'],
  ['Removable partial denture', 'A removable set of replacement teeth that fills the gaps', 'طقم جزئي متحرك يعوّض الأسنان المفقودة ويمكن إخراجه'],
  ['Complete denture', 'A removable full set of replacement teeth', 'طقم أسنان كامل متحرك'],

  // ---- Treatment plan / Abutments (the teeth that support the new ones)
  ['Adjacent vital teeth', 'The healthy teeth next to the gap will support the new teeth', 'الأسنان السليمة المجاورة للفراغ ستحمل الأسنان الجديدة'],
  ['Endo-treated abutment', 'A tooth that has had root canal treatment will support the new teeth', 'سن سبق علاج عصبه سيحمل الأسنان الجديدة'],
  ['Implant abutment', 'A dental implant will support the new teeth', 'زرعة سنية ستحمل الأسنان الجديدة'],

  // ---- Treatment plan / Material
  ['Zirconia', 'Zirconia: a very strong, tooth-coloured ceramic', 'زيركون: خزف قوي جدًا بلون السن'],
  ['Lithium disilicate (e.max)', 'A strong, natural-looking glass ceramic (e.max)', 'خزف زجاجي قوي بمظهر طبيعي (إيماكس)'],
  ['PFM', 'A crown with a metal core and a tooth-coloured porcelain outside', 'تلبيسة بقلب معدني وغلاف خزفي بلون السن'],
  ['Full gold', 'A crown made entirely of gold alloy, very durable', 'تلبيسة مصنوعة بالكامل من سبيكة ذهب، متينة جدًا'],
  ['Composite', 'A tooth-coloured resin material', 'مادة راتنجية بلون السن'],

  // ---- Treatment plan / Shade (tooth colour on the shade guide)
  ['A1', 'Tooth colour A1: a very light natural shade', 'لون السن أ1: درجة طبيعية فاتحة جدًا'],
  ['A2', 'Tooth colour A2: a light natural shade', 'لون السن أ2: درجة طبيعية فاتحة'],
  ['A3', 'Tooth colour A3: a medium natural shade', 'لون السن أ3: درجة طبيعية متوسطة'],
  ['B1', 'Tooth colour B1: a very light, slightly yellowish natural shade', 'لون السن ب1: درجة فاتحة جدًا تميل قليلًا إلى الأصفر'],
  ['Bleach', 'A very light, bright shade, like whitened teeth', 'درجة فاتحة ناصعة، مثل الأسنان المبيّضة'],
  ['Custom shade', 'A colour matched specially to your own teeth', 'لون يُختار خصيصًا ليطابق أسنانك'],

  // ---- Treatment plan / Provisional (temporary tooth)
  ['Direct chairside', 'A temporary tooth made at the chair during your visit', 'سن مؤقت يُصنع في العيادة أثناء الزيارة نفسها'],
  ['Lab-processed', 'A sturdier temporary tooth made in the lab', 'سن مؤقت أمتن يُصنع في المختبر'],
  ['None', 'No temporary tooth is needed', 'لا حاجة لسن مؤقت'],

  // ---- Treatment steps / Assessment & prep
  ['Diagnostic wax-up', 'A wax model that shows how your new teeth will look', 'نموذج شمعي يوضح شكل الأسنان الجديدة'],
  ['Shade selection', 'Choosing the colour of your new teeth to match the others', 'اختيار لون الأسنان الجديدة لتناسب بقية أسنانك'],
  ['Tooth preparation', 'Gently reshaping the tooth so the new work fits over it', 'تهيئة السن وتشكيله برفق ليناسب التركيبة الجديدة'],
  ['Gingival retraction', 'Gently moving the gum aside to see and record the edge of the tooth', 'إبعاد اللثة برفق لرؤية حافة السن وتسجيلها بدقة'],
  ['Core build-up', 'Rebuilding the missing part of the tooth', 'إعادة بناء الجزء المفقود من السن'],

  // ---- Treatment steps / Impression & provisional
  ['Final impression / scan', 'A mould or digital scan of the prepared tooth, sent to the lab', 'طبعة أو مسح رقمي للسن بعد تهيئته، يُرسل إلى المختبر'],
  ['Bite registration', 'Recording how your upper and lower teeth meet', 'تسجيل كيفية التقاء الأسنان العلوية بالسفلية'],
  ['Fabricate provisional', 'Making a temporary tooth to use while the final one is made', 'صنع سن مؤقت يُستخدم حتى يجهز السن النهائي'],
  ['Cement provisional', 'Fixing the temporary tooth in place', 'تثبيت السن المؤقت في مكانه'],

  // ---- Treatment steps / Try-in & cementation
  ['Framework try-in', 'Trying in the metal frame of your new teeth to check the fit', 'تجربة الهيكل المعدني للأسنان الجديدة للتأكد من ملاءمته'],
  ['Bisque / esthetic try-in', 'Trying in the new teeth before they are finished, to check fit and look', 'تجربة الأسنان الجديدة قبل إتمامها للتأكد من الملاءمة والمظهر'],
  ['Occlusal adjustment', 'Small adjustments so your upper and lower teeth meet comfortably', 'تعديلات صغيرة لتلتقي الأسنان العلوية والسفلية بارتياح'],
  ['Final cementation', 'Fixing your new teeth firmly in place', 'تثبيت الأسنان الجديدة بإحكام في مكانها'],
  ['Polish & review', 'A final polish, then a check that everything feels comfortable', 'تلميع أخير ثم التأكد من أن كل شيء مريح'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Assessment & prep', 'Checking and preparing your teeth', 'فحص الأسنان وتجهيزها'],
    ['Impression & provisional', 'A mould or scan, and a temporary version', 'طبعة أو مسح رقمي ونسخة مؤقتة'],
    ['Try-in & cementation', 'Trying it in and fixing it in place', 'تجربة التركيبة وتثبيتها في مكانها'],
  ],
  planRows: [
    ['Prosthesis type', 'Type of replacement', 'نوع التركيبة'],
    ['Abutments', 'Teeth or implants that hold it', 'الأسنان أو الزرعات الحاملة للتركيبة'],
    ['Material', 'The material used', 'المادة المستخدمة'],
    ['Shade', 'Tooth colour', 'لون الأسنان'],
    ['Provisional', 'Temporary version', 'النسخة المؤقتة'],
  ],
});
