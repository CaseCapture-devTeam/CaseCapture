import { labelWording, wordingMap } from './key.js';

/** Full-mouth rehabilitation (a whole-mouth plan in phases). Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Teeth & restorations
  ['Multiple failing restorations', 'Several fillings, crowns or bridges are worn or no longer working well', 'عدة حشوات أو تلبيسات أو جسور متآكلة أو لم تعد تؤدي وظيفتها جيدًا'],
  ['Multiple missing teeth', 'Several teeth are missing', 'عدة أسنان مفقودة'],
  ['Extensive caries', 'Decay has affected many of your teeth', 'التسوس أصاب عددًا كبيرًا من الأسنان'],
  ['Non-restorable teeth', 'Some teeth are too damaged to repair, so they will probably need to be removed', 'بعض الأسنان متضررة جدًا لا يمكن إصلاحها، وغالبًا سيلزم خلعها'],
  ['Fractured teeth', 'Some teeth are broken or cracked', 'بعض الأسنان مكسورة أو متشققة'],
  ['Retained roots', 'Only the roots of some teeth remain in the gum', 'بقيت جذور بعض الأسنان فقط داخل اللثة'],
  ['Endodontically treated teeth', 'Some of your teeth have had root canal treatment', 'سبق علاج العصب لبعض الأسنان'],
  ['Short clinical crowns', 'The visible part of some teeth is short', 'الجزء الظاهر من بعض الأسنان قصير'],

  // ---- Problem list / Occlusion & TMJ
  ['Loss of vertical dimension', 'Your bite has become lower because teeth are worn down or missing', 'انخفضت العضة بسبب تآكل الأسنان أو فقدانها'],
  ['Generalised tooth wear', 'Most of your teeth are worn down', 'معظم الأسنان متآكلة'],
  ['Missing posterior support', 'The back teeth that share the chewing load are missing', 'الأسنان الخلفية التي تتشارك حمل المضغ مفقودة'],
  ['Collapsed bite', 'Your bite has closed down and your teeth no longer meet as they should', 'انطبقت العضة ولم تعد الأسنان تلتقي كما ينبغي'],
  ['Bruxism / parafunction', 'Grinding or clenching your teeth, often during sleep', 'صرير الأسنان أو الضغط عليها، غالبًا أثناء النوم'],
  ['Occlusal interferences', 'Some teeth touch too early or in the wrong way when you bite', 'بعض الأسنان تتلامس مبكرًا أو بطريقة غير مناسبة عند العض'],
  ['Tooth drifting or tilting', 'Some teeth have moved or tilted out of their usual position', 'تحركت بعض الأسنان أو مالت عن موضعها المعتاد'],
  ['TMJ pain or clicking', 'Pain or clicking in the jaw joint, just in front of your ear', 'ألم أو طقطقة في مفصل الفك أمام الأذن مباشرة'],
  ['Muscle tenderness', 'Tender or tired chewing muscles', 'ألم أو إرهاق في عضلات المضغ'],

  // ---- Problem list / Periodontium
  ['Generalised periodontitis', 'The gums and bone around most of your teeth are affected', 'اللثة والعظم حول معظم الأسنان متأثران'],
  ['Gingival recession', 'The gums have pulled back from some teeth', 'انحسرت اللثة عن بعض الأسنان'],
  ['Mobile teeth', 'Some teeth are loose', 'بعض الأسنان متحركة'],
  ['Furcation involvement', 'Gum disease has reached the area between the roots of some back teeth', 'وصل التهاب اللثة إلى المنطقة بين جذور بعض الأسنان الخلفية'],
  ['Poor oral hygiene', 'Plaque and tartar are building up on your teeth', 'يتراكم البلاك والجير على الأسنان'],
  ['Insufficient keratinised tissue', 'There is little firm gum tissue around some teeth', 'نسيج اللثة المتين حول بعض الأسنان قليل'],
  ['Inadequate ridge bone volume', 'There is not enough jawbone in some areas to hold implants', 'عظم الفك في بعض المناطق غير كافٍ لتثبيت الزرعات'],
  ['Gingivitis', 'Your gums are red, swollen or bleed easily', 'اللثة محمرّة أو متورمة أو تنزف بسهولة'],

  // ---- Problem list / Aesthetics & function
  ['Unesthetic smile', 'You would like your smile to look better', 'الرغبة في تحسين مظهر الابتسامة'],
  ['Short or worn front teeth', 'Your front teeth look short or worn', 'تبدو الأسنان الأمامية قصيرة أو متآكلة'],
  ['Discolored teeth', 'Some teeth have changed colour', 'تغيّر لون بعض الأسنان'],
  ['Uneven gum line', 'The edge of your gums is uneven', 'حافة اللثة غير متساوية'],
  ['Difficulty chewing', 'It is hard to chew your food comfortably', 'صعوبة في مضغ الطعام بارتياح'],
  ['Speech difficulty', 'Some sounds are hard to say clearly', 'صعوبة في نطق بعض الأصوات بوضوح'],
  ['Loose or ill-fitting denture', 'Your denture is loose or does not fit well', 'الطقم متحرك أو غير مناسب'],
  ['Reduced lower face height', 'The lower part of your face looks shorter than before', 'يبدو الجزء السفلي من الوجه أقصر من السابق'],

  // ---- Treatment plan / Diagnosis
  ['Worn dentition with loss of vertical dimension', 'Teeth worn down, which has lowered your bite', 'تآكل في الأسنان أدى إلى انخفاض العضة'],
  ['Failing dentition', 'Many teeth and old repairs are no longer working well', 'عدة أسنان وترميمات قديمة لم تعد تؤدي وظيفتها جيدًا'],
  ['Periodontally compromised dentition', 'The health of the gums and bone is affecting several teeth', 'صحة اللثة والعظم تؤثر على عدة أسنان'],
  ['Partially edentulous arches', 'Some teeth are missing in the upper or lower jaw', 'أسنان مفقودة في الفك العلوي أو السفلي'],
  ['Combination of the above', 'More than one of these problems together', 'أكثر من مشكلة من هذه المشكلات معًا'],

  // ---- Treatment plan / Vertical dimension
  ['Maintain current vertical dimension', 'Your bite height will stay as it is now', 'ستبقى العضة بارتفاعها الحالي'],
  ['Increase by 2 mm', 'Raising your bite by about 2 mm to make room for the new teeth', 'رفع العضة بنحو 2 مم لإفساح مكان للأسنان الجديدة'],
  ['Increase by 3 mm', 'Raising your bite by about 3 mm to make room for the new teeth', 'رفع العضة بنحو 3 مم لإفساح مكان للأسنان الجديدة'],
  ['Increase by 4 mm', 'Raising your bite by about 4 mm to make room for the new teeth', 'رفع العضة بنحو 4 مم لإفساح مكان للأسنان الجديدة'],
  ['Increase by 5 mm', 'Raising your bite by about 5 mm to make room for the new teeth', 'رفع العضة بنحو 5 مم لإفساح مكان للأسنان الجديدة'],

  // ---- Treatment plan / Occlusal scheme
  ['Mutually protected occlusion', 'A bite where the back teeth take the chewing and the front teeth guide the jaw', 'عضة تتحمل فيها الأسنان الخلفية المضغ وتوجّه الأسنان الأمامية حركة الفك'],
  ['Canine guidance', 'Your pointed side teeth guide your jaw when it moves sideways', 'الأنياب توجّه الفك عند حركته إلى الجانب'],
  ['Group function', 'Several side teeth share the load when your jaw moves sideways', 'عدة أسنان جانبية تتشارك الحمل عند حركة الفك إلى الجانب'],
  ['Anterior guidance', 'Your front teeth guide the way your jaw moves', 'الأسنان الأمامية توجّه حركة الفك'],
  ['Bilateral balanced occlusion', 'Teeth meet evenly on both sides, which helps keep dentures steady', 'تلتقي الأسنان بالتساوي من الجانبين، مما يساعد على ثبات الطقم'],
  ['Reconstruct in centric relation', 'Rebuilding your bite from a relaxed, comfortable jaw position', 'إعادة بناء العضة انطلاقًا من وضع مريح ومسترخٍ للفك'],
  ['Maintain maximum intercuspation', 'Keeping the way your teeth fit together now', 'الحفاظ على طريقة التقاء الأسنان الحالية'],

  // ---- Treatment plan / Prosthesis type
  ['Full-coverage crowns', 'Caps (crowns) that cover and protect each tooth', 'تلبيسات (تيجان) تغطي كل سن وتحميه'],
  ['Fixed bridges', 'Fixed bridges that replace missing teeth', 'جسور ثابتة تعوّض الأسنان المفقودة'],
  ['Implant-supported fixed prosthesis', 'Fixed teeth held in place by dental implants', 'أسنان ثابتة تحملها زرعات الأسنان'],
  ['Implant-retained overdenture', 'A removable denture that clips onto dental implants', 'طقم متحرك يثبت على زرعات الأسنان'],
  ['Removable partial denture', 'A removable set of replacement teeth that fills the gaps', 'طقم جزئي متحرك يعوّض الأسنان المفقودة ويمكن إخراجه'],
  ['Complete denture', 'A removable full set of replacement teeth', 'طقم أسنان كامل متحرك'],
  ['Combined fixed and removable', 'A mix of fixed teeth and a removable denture', 'مزيج من أسنان ثابتة وطقم متحرك'],
  ['Onlays and partial coverage', 'Strong custom-made fillings that cover part of a tooth', 'حشوات قوية مصنوعة خصيصًا تغطي جزءًا من السن'],

  // ---- Treatment plan / Sequence & provisionals
  ['Treat one arch at a time', 'Treating the upper or lower jaw first, then the other', 'علاج أحد الفكين أولًا ثم الفك الآخر'],
  ['Treat quadrant by quadrant', 'Treating one quarter of the mouth at a time', 'علاج ربع الفم في كل مرة'],
  ['Full-arch provisionals first', 'Temporary teeth for the whole jaw first, to try the new bite', 'أسنان مؤقتة للفك كله أولًا لتجربة العضة الجديدة'],
  ['Upper and lower together', 'Treating both jaws at the same time', 'علاج الفكين في الوقت نفسه'],
  ['Immediate provisional on implants', 'Temporary teeth placed on your implants during the same visit', 'أسنان مؤقتة تُركَّب على الزرعات خلال الزيارة نفسها'],
  ['Staged: control, then rebuild', 'First calming down problems, then rebuilding step by step', 'تهدئة المشكلات أولًا ثم إعادة البناء خطوة بخطوة'],

  // ---- Treatment plan / Maintenance
  ['Night guard', 'A guard worn at night to protect your teeth', 'واقٍ يُلبس ليلًا لحماية الأسنان'],
  ['Cleaning visits every 3 months', 'Cleaning and check-up visits every 3 months', 'زيارات تنظيف وفحص كل 3 أشهر'],
  ['Review in 6 months', 'A check-up visit in 6 months', 'زيارة متابعة بعد 6 أشهر'],
  ['Annual radiographs', 'A yearly X-ray to check your teeth, gums and bone', 'أشعة سنوية لمتابعة الأسنان واللثة والعظم'],
  ['Implant maintenance', 'Regular care visits to keep your implants healthy', 'زيارات عناية منتظمة للحفاظ على صحة الزرعات'],
  ['Occlusal check at each visit', 'Checking how your teeth meet at every visit', 'فحص التقاء الأسنان في كل زيارة'],

  // ---- Treatment steps / Stabilisation & disease control
  ['Emergency pain relief', 'Treating any pain or infection first', 'علاج أي ألم أو التهاب أولًا'],
  ['Caries control', 'Stopping decay from spreading with simple fillings', 'منع انتشار التسوس بحشوات بسيطة'],
  ['Extraction of hopeless teeth', 'Removing teeth that cannot be saved', 'خلع الأسنان التي لا يمكن إنقاذها'],
  ['Oral hygiene instruction', 'Showing you the best way to clean your teeth and gums', 'تعليمك أفضل طريقة لتنظيف الأسنان واللثة'],
  ['Scaling and root planing', 'A deep clean below the gum line to calm the gums', 'تنظيف عميق تحت اللثة لتهدئتها'],
  ['Full-mouth records and photos', 'Photos, X-rays and moulds of your whole mouth to plan your treatment', 'صور وأشعة وطبعات للفم كاملًا لتخطيط العلاج'],
  ['Diagnostic wax-up', 'A wax model that shows how your new teeth will look', 'نموذج شمعي يوضح شكل الأسنان الجديدة'],
  ['Occlusal splint', 'A guard you wear to relax your jaw and protect your teeth', 'واقٍ يُلبس لإراحة الفك وحماية الأسنان'],
  ['Diagnostic mock-up', 'Trying the new tooth shapes in your mouth before any treatment', 'تجربة أشكال الأسنان الجديدة في الفم قبل بدء العلاج'],

  // ---- Treatment steps / Endodontic & periodontal treatment
  ['Root canal treatment', 'Treating the nerve of the tooth to save it', 'علاج عصب السن للحفاظ عليه'],
  ['Root canal retreatment', 'Treating the nerve of a tooth again to clear a lasting infection', 'إعادة علاج عصب السن للتخلص من التهاب مستمر'],
  ['Post and core build-up', 'Rebuilding the inside of a weak tooth so it can hold a crown', 'إعادة بناء داخل السن الضعيف ليحمل التلبيسة'],
  ['Non-surgical periodontal therapy', 'Careful cleaning of the gums and roots to help your gums heal', 'تنظيف دقيق للثة والجذور لمساعدة اللثة على الالتئام'],
  ['Periodontal re-evaluation', 'Check-up: how your gums are doing after treatment', 'فحص للاطمئنان على حالة اللثة بعد العلاج'],
  ['Periodontal surgery', 'A gum operation to treat deeper gum problems', 'عملية في اللثة لعلاج مشكلات اللثة الأعمق'],
  ['Crown lengthening', 'Reshaping the gum so more of the tooth shows, to hold a filling or crown', 'إعادة تشكيل اللثة ليظهر جزء أكبر من السن لتثبيت حشو أو تلبيسة'],
  ['Gum grafting', 'Adding a small piece of gum tissue to cover exposed roots', 'إضافة قطعة صغيرة من نسيج اللثة لتغطية الجذور المكشوفة'],

  // ---- Treatment steps / Surgery & implants
  ['Implant placement', 'Placing the implants in the jawbone', 'وضع الزرعات في عظم الفك'],
  ['Immediate implant', 'Placing an implant right after a tooth is removed', 'وضع زرعة مباشرة بعد خلع السن'],
  ['Bone grafting', 'Adding bone material where the jawbone needs building up', 'إضافة مادة عظمية حيث يحتاج العظم إلى تدعيم'],
  ['Sinus lift', 'Raising the floor of the sinus to make room for more bone', 'رفع قاع الجيب الأنفي لإتاحة مساحة لمزيد من العظم'],
  ['Ridge augmentation', 'Building up the jaw ridge so it can hold implants', 'تدعيم حافة الفك لتحمل الزرعات'],
  ['Healing and osseointegration', 'Waiting while the implants bond with your bone', 'فترة انتظار تلتحم خلالها الزرعات بالعظم'],
  ['Implant uncovering', 'A small step to uncover the implants so teeth can be attached', 'خطوة صغيرة لكشف الزرعات تمهيدًا لتركيب الأسنان'],
  ['Soft tissue contouring', 'Shaping the gum around the implants for a natural look', 'تشكيل اللثة حول الزرعات لمظهر طبيعي'],

  // ---- Treatment steps / Provisional restorations
  ['Tooth preparation', 'Gently reshaping the tooth so the new work fits over it', 'تهيئة السن وتشكيله برفق ليناسب التركيبة الجديدة'],
  ['Full-arch provisional restorations', 'Temporary teeth for the whole upper or lower jaw', 'أسنان مؤقتة للفك العلوي أو السفلي كاملًا'],
  ['Increase vertical dimension on provisionals', 'Setting the new bite height on your temporary teeth', 'ضبط ارتفاع العضة الجديد على الأسنان المؤقتة'],
  ['Aesthetic and phonetic check', 'Checking how the new teeth look and how you speak with them', 'التأكد من مظهر الأسنان الجديدة ووضوح النطق بها'],
  ['Bite registration', 'Recording how your upper and lower teeth meet', 'تسجيل كيفية التقاء الأسنان العلوية بالسفلية'],
  ['Provisional adjustment', 'Small changes to the temporary teeth until they feel comfortable', 'تعديلات صغيرة على الأسنان المؤقتة حتى تصبح مريحة'],
  ['Adaptation period', 'A period of getting used to your new bite', 'فترة للتعوّد على العضة الجديدة'],
  ['Provisional review', 'A check-up visit to see how the temporary teeth are working', 'زيارة متابعة لمعرفة أداء الأسنان المؤقتة'],

  // ---- Treatment steps / Definitive prosthetics
  ['Final impressions or scans', 'A mould or digital scan of your teeth, sent to the lab', 'طبعة أو مسح رقمي للأسنان يُرسل إلى المختبر'],
  ['Facebow and bite registration', 'Recording the position of your jaw and how your teeth meet', 'تسجيل وضع الفك وكيفية التقاء الأسنان'],
  ['Framework try-in', 'Trying in the metal frame of your new teeth to check the fit', 'تجربة الهيكل المعدني للأسنان الجديدة للتأكد من ملاءمته'],
  ['Bisque try-in', 'Trying in the new teeth before they are finished, to check fit and look', 'تجربة الأسنان الجديدة قبل إتمامها للتأكد من الملاءمة والمظهر'],
  ['Definitive crowns and bridges', 'Fitting your final crowns and bridges', 'تركيب التلبيسات والجسور النهائية'],
  ['Implant-supported prostheses', 'Attaching your new teeth to the implants', 'تثبيت الأسنان الجديدة على الزرعات'],
  ['Overdenture delivery', 'Fitting your denture that clips onto implants', 'تركيب الطقم الذي يثبت على الزرعات'],
  ['Removable denture delivery', 'Fitting your removable denture', 'تركيب الطقم المتحرك'],
  ['Final cementation or delivery', 'Fixing your new teeth firmly in place', 'تثبيت الأسنان الجديدة بإحكام في مكانها'],

  // ---- Treatment steps / Occlusion check & maintenance
  ['Occlusal adjustment', 'Small adjustments so your upper and lower teeth meet comfortably', 'تعديلات صغيرة لتلتقي الأسنان العلوية والسفلية بارتياح'],
  ['Night guard delivery', 'Giving you a guard to wear at night to protect your new teeth', 'تسليمك واقيًا يُلبس ليلًا لحماية الأسنان الجديدة'],
  ['Post-insertion review', 'A check-up visit after your new teeth are fitted', 'زيارة متابعة بعد تركيب الأسنان الجديدة'],
  ['Radiographic review', 'X-rays to check your teeth, implants and bone', 'أشعة لفحص الأسنان والزرعات والعظم'],
  ['Hygiene and maintenance visit', 'A cleaning visit to keep everything healthy', 'زيارة تنظيف للحفاظ على صحة كل شيء'],
  ['Implant check and cleaning', 'Checking and cleaning around your implants', 'فحص وتنظيف المنطقة حول الزرعات'],
  ['Six-month review', 'A check-up visit six months later', 'زيارة متابعة بعد ستة أشهر'],
  ['Annual review', 'A yearly check-up visit', 'زيارة متابعة سنوية'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Stabilisation & disease control', 'Calming down problems and protecting your teeth', 'تهدئة المشكلات وحماية الأسنان'],
    ['Endodontic & periodontal treatment', 'Treating the nerves of teeth and your gums', 'علاج أعصاب الأسنان واللثة'],
    ['Surgery & implants', 'Preparing the jaw and placing implants', 'تهيئة الفك ووضع الزرعات'],
    ['Provisional restorations', 'Temporary teeth to try your new bite', 'أسنان مؤقتة لتجربة العضة الجديدة'],
    ['Definitive prosthetics', 'Your final new teeth', 'أسنانك الجديدة النهائية'],
    ['Occlusion check & maintenance', 'Checking your bite and keeping everything healthy', 'فحص العضة والحفاظ على صحة كل شيء'],
  ],
  planRows: [
    ['Diagnosis', 'What we found', 'ما وجدناه'],
    ['Vertical dimension', 'Height of your bite', 'ارتفاع العضة'],
    ['Occlusal scheme', 'How your teeth will meet', 'طريقة التقاء الأسنان'],
    ['Prosthesis type', 'Type of replacement', 'نوع التركيبة'],
    ['Sequence & provisionals', 'Order of treatment and temporary teeth', 'ترتيب العلاج والأسنان المؤقتة'],
    ['Maintenance', 'Looking after the result', 'الحفاظ على النتيجة'],
  ],
});
