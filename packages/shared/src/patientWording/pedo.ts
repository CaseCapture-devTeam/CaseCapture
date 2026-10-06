import { labelWording, wordingMap } from './key.js';

/**
 * Paediatric dentistry. The patient is a child, so the wording speaks to the parent about "your child" ("طفلك").
 * Rows: chip as the dentist sees it, English for the patient, Arabic for the patient.
 */
export default wordingMap([
  // ---- Problem list / Behaviour
  ['Cooperative', 'Your child is relaxed and cooperates well', 'طفلك هادئ ويتعاون جيدًا'],
  ['Anxious', 'Your child feels nervous about dental visits', 'طفلك قلق من زيارة الأسنان'],
  ['Pre-cooperative', 'Your child is too young to cooperate fully yet', 'طفلك صغير على التعاون الكامل في الوقت الحالي'],
  ['Uncooperative', 'Your child finds it hard to stay calm and still during treatment', 'يصعب على طفلك الهدوء والثبات أثناء العلاج'],
  ['Special needs', 'Your child has special needs, so we adapt the care to them', 'لدى طفلك احتياجات خاصة، لذا نهيّئ الرعاية بما يناسبها'],

  // ---- Problem list / Dental findings
  ['Early childhood caries', 'Tooth decay in the baby teeth of a very young child', 'تسوس في الأسنان اللبنية لطفل صغير جدًا'],
  ['Rampant caries', 'Decay affecting many teeth at the same time', 'تسوس يصيب عدة أسنان في وقت واحد'],
  ['Deep carious lesion', 'A deep cavity close to the nerve of the tooth', 'تسوس عميق قريب من عصب السن'],
  ['Pulpally involved tooth', 'Decay has reached the nerve of the tooth', 'وصل التسوس إلى عصب السن'],
  ['Retained primary tooth', 'A baby tooth that is still in place when it should have fallen out', 'سن لبني ما زال في مكانه رغم أن موعد سقوطه قد حان'],
  ['Ectopic eruption', 'A tooth is coming through in the wrong place or direction', 'سن يظهر في مكان أو اتجاه غير صحيح'],
  ['Enamel hypoplasia', 'The hard outer layer of the tooth (enamel) is thin or weak', 'الطبقة الخارجية الصلبة للسن (المينا) رقيقة أو ضعيفة'],
  ['Traumatized tooth', 'A tooth that has been injured, for example by a fall or a knock', 'سن تعرّض لإصابة، مثل سقطة أو ضربة'],

  // ---- Problem list / Caries risk
  ['Low risk', 'Your child has a low chance of new tooth decay', 'احتمال ظهور تسوس جديد عند طفلك منخفض'],
  ['Moderate risk', 'Your child has a moderate chance of new tooth decay', 'احتمال ظهور تسوس جديد عند طفلك متوسط'],
  ['High risk', 'Your child has a high chance of new tooth decay, so extra prevention helps', 'احتمال ظهور تسوس جديد عند طفلك مرتفع، لذا تفيد الوقاية الإضافية'],
  ['Frequent sugar intake', 'Frequent sugary snacks or drinks, which make decay more likely', 'كثرة السكريات في الأكل والشرب تزيد احتمال التسوس'],
  ['Poor plaque control', 'Plaque is not being cleared well enough from the teeth', 'لا تُزال طبقة البلاك عن الأسنان بما يكفي'],
  ['Nighttime bottle', 'Milk or sweet drinks in a bottle at night, which can harm baby teeth', 'الرضاعة بالزجاجة ليلًا بالحليب أو مشروب محلّى، وقد تضر الأسنان اللبنية'],

  // ---- Treatment plan / Behaviour management
  ['Tell-show-do', 'Explaining, showing, then doing each step gently so your child feels safe', 'شرح كل خطوة ثم عرضها ثم تنفيذها بلطف ليشعر طفلك بالأمان'],
  ['Positive reinforcement', 'Praise and small rewards to help your child feel confident', 'الثناء ومكافآت صغيرة لتعزيز ثقة طفلك بنفسه'],
  ['Nitrous oxide sedation', 'A mild relaxing gas through a small nose mask that helps your child stay calm', 'غاز مهدّئ خفيف عبر قناع صغير على الأنف يساعد طفلك على الهدوء'],
  ['GA', 'Treatment while your child is fully asleep under general anaesthesia', 'علاج طفلك أثناء نومه الكامل تحت تخدير عام'],
  ['Parental presence', 'A parent stays with your child during treatment', 'وجود أحد الوالدين مع الطفل أثناء العلاج'],

  // ---- Treatment plan / Preventive
  ['Fluoride varnish', 'A protective coating painted on the teeth to make them stronger', 'طبقة واقية تُدهن على الأسنان لتقويتها'],
  ['Sealants', 'A thin protective coating on the chewing surfaces of the back teeth', 'طبقة رقيقة واقية على أسطح المضغ في الأضراس'],
  ['Diet advice', 'Advice on food and drinks that are kind to teeth', 'نصائح حول الأطعمة والمشروبات الصديقة للأسنان'],

  // ---- Treatment plan / Restorative
  ['Composite', 'A tooth-coloured filling', 'حشو بلون السن'],
  ['GIC', 'A filling that gives off fluoride to help protect the tooth', 'حشو يُطلق الفلورايد للمساعدة في حماية السن'],
  ['Stainless steel crown', 'A strong metal cap (crown) that covers and protects a baby tooth', 'تلبيسة (تاج) معدنية قوية تغطي السن اللبني وتحميه'],
  ['Strip crown', 'A tooth-coloured cap (crown) that rebuilds a front tooth', 'تلبيسة (تاج) بلون السن تعيد بناء سن أمامي'],

  // ---- Treatment plan / Pulp therapy (treating the nerve of the tooth)
  ['Indirect pulp cap', 'Protecting the nerve by sealing the deepest part of the cavity with a medicated lining', 'حماية العصب بسدّ أعمق جزء من التجويف ببطانة علاجية'],
  ['Pulpotomy', 'Removing the affected top part of the nerve of a baby tooth, to keep the tooth', 'إزالة الجزء العلوي المصاب من عصب السن اللبني للحفاظ عليه'],
  ['Pulpectomy', 'Cleaning the whole nerve out of the root canals of a baby tooth', 'تنظيف العصب بالكامل من قنوات جذر السن اللبني'],
  ['Extraction', 'Removing the tooth', 'خلع السن'],

  // ---- Treatment plan / Space management
  ['Band & loop', 'A small metal ring and wire that keeps the space of a missing baby tooth', 'حلقة معدنية صغيرة وسلك يحفظان مكان سن لبني مفقود'],
  ['Lingual arch', 'A thin wire behind the lower teeth that keeps space for the teeth to come', 'سلك رفيع خلف الأسنان السفلية يحفظ المساحة للأسنان القادمة'],
  ['Distal shoe', 'A small space holder that guides the first adult back tooth into place', 'حافظ مسافة صغير يوجّه أول ضرس دائم إلى مكانه'],
  ['None', 'No space holder is needed', 'لا حاجة لحافظ مسافة'],

  // ---- Treatment steps / Preventive
  ['Oral hygiene instruction', 'Showing you and your child the best way to brush and clean', 'توضيح أفضل طريقة لتنظيف الأسنان لك ولطفلك'],
  ['Diet counseling', 'Talking about food and drinks that are kind to teeth', 'الحديث عن الأطعمة والمشروبات الصديقة للأسنان'],
  ['Fluoride application', 'Applying fluoride to make the teeth stronger', 'وضع الفلورايد لتقوية الأسنان'],
  ['Fissure sealants', 'A thin protective coating on the chewing surfaces of the back teeth', 'طبقة رقيقة واقية على أسطح المضغ في الأضراس'],
  ['Parental guidance', 'Advice for parents on caring for their child’s teeth at home', 'نصائح للوالدين حول العناية بأسنان الطفل في المنزل'],

  // ---- Treatment steps / Restorative / pulp
  ['Composite / GIC restoration', 'Filling the cavity with a tooth-coloured or fluoride-releasing filling', 'حشو التجويف بحشو بلون السن أو حشو يُطلق الفلورايد'],
  // (Stainless steel crown, Indirect pulp cap, Pulpotomy, Pulpectomy and Extraction are also steps here: their plain words are given once, in the plan list above)

  // ---- Treatment steps / Follow-up
  ['Space maintainer', 'Fitting a small device that keeps room for the adult tooth', 'تركيب جهاز صغير يحفظ المكان للسن الدائم'],
  ['Recall in 3 months', 'A check-up visit in 3 months', 'زيارة متابعة بعد 3 أشهر'],
  ['Recall in 6 months', 'A check-up visit in 6 months', 'زيارة متابعة بعد 6 أشهر'],
  ['Behaviour reinforcement', 'Encouraging and praising your child to build confidence at the dentist', 'تشجيع الطفل ومدحه لبناء ثقته بعيادة الأسنان'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Preventive', 'Protecting your child\'s teeth', 'حماية أسنان طفلك'],
    ['Restorative / pulp', 'Repairing teeth and treating the nerve', 'إصلاح الأسنان وعلاج العصب'],
    ['Follow-up', 'Check-up visits', 'زيارات المتابعة'],
  ],
  planRows: [
    ['Behaviour management', 'Helping your child feel at ease', 'مساعدة طفلك على الشعور بالراحة'],
    ['Preventive', 'Protection for the teeth', 'حماية الأسنان'],
    ['Restorative', 'Repairing teeth', 'إصلاح الأسنان'],
    ['Pulp therapy', 'Treating the nerve of the tooth', 'علاج عصب السن'],
    ['Space management', 'Keeping room for the adult teeth', 'الحفاظ على مساحة للأسنان الدائمة'],
  ],
});
