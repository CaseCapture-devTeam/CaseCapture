import { labelWording, wordingMap } from './key.js';

/** TMD / Occlusion (jaw joint and bite). Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Symptoms
  ['Joint pain', 'Pain in the jaw joint, just in front of the ear', 'ألم في مفصل الفك أمام الأذن'],
  ['Muscle pain', 'Aching in the jaw or face muscles', 'ألم في عضلات الفك أو الوجه'],
  ['Clicking', 'A clicking sound from the jaw joint when opening or closing', 'صوت طقطقة من مفصل الفك عند الفتح أو الإغلاق'],
  ['Crepitus', 'A grating or crunching feeling in the jaw joint', 'إحساس بخشخشة أو احتكاك في مفصل الفك'],
  ['Locking', 'The jaw gets stuck and will not open or close fully', 'الفك يعلق ولا ينفتح أو ينغلق بالكامل'],
  ['Headache', 'Headaches, sometimes linked to the jaw muscles', 'صداع، وقد يرتبط بعضلات الفك'],
  ['Ear pain', 'Pain around the ear, which can come from the jaw joint', 'ألم حول الأذن، وقد يكون مصدره مفصل الفك'],

  // ---- Problem list / Examination
  ['Limited opening', 'Your mouth does not open as wide as usual', 'الفم لا ينفتح بالقدر المعتاد'],
  ['Deviation on opening', 'Your jaw swings to one side as you open, then returns to the middle', 'الفك يميل إلى جانب عند الفتح ثم يعود إلى المنتصف'],
  ['Deflection on opening', 'Your jaw moves to one side as you open and stays there', 'الفك يميل إلى جانب عند الفتح ويبقى فيه'],
  ['Masseter tenderness', 'The large cheek muscle (masseter) is tender when pressed', 'عضلة الخد الكبيرة (الماضغة) مؤلمة عند الضغط'],
  ['Temporalis tenderness', 'The temple muscle is tender when pressed', 'عضلة الصدغ مؤلمة عند الضغط'],
  ['Joint tenderness', 'The jaw joint is tender when pressed', 'مفصل الفك مؤلم عند الضغط'],

  // ---- Problem list / Contributing factors
  ['Bruxism', 'Grinding or clenching your teeth, often during sleep', 'صرير الأسنان أو الضغط عليها، غالبًا أثناء النوم'],
  ['Clenching', 'Pressing your teeth together tightly, often without noticing', 'الضغط القوي بين الأسنان، وغالبًا دون الانتباه'],
  ['Stress', 'Stress, which can tighten the jaw muscles', 'الضغط النفسي، وقد يشدّ عضلات الفك'],
  ['Poor sleep', 'Poor sleep, which can make jaw problems worse', 'قلة النوم الجيد، وقد تزيد مشاكل الفك'],
  ['Occlusal interference', 'Some teeth touch too early or in the wrong way when you bite', 'بعض الأسنان تتلامس مبكرًا أو بطريقة غير مناسبة عند العض'],
  ['Trauma', 'A past injury to the jaw or face', 'إصابة سابقة في الفك أو الوجه'],

  // ---- Problem list / Diagnosis (DC/TMD); the same chips are used in the plan list
  ['Myalgia', 'Pain in the jaw muscles', 'ألم في عضلات الفك'],
  ['Local myalgia', 'Pain in one spot of the jaw muscles', 'ألم في موضع واحد من عضلات الفك'],
  ['Myofascial pain', 'Pain spreading through the jaw muscles and the tissue around them', 'ألم ينتشر في عضلات الفك والنسيج المحيط بها'],
  ['Myofascial pain with referral', 'Muscle pain that also spreads to other areas, such as the head or ear', 'ألم عضلي ينتشر أيضًا إلى مناطق أخرى مثل الرأس أو الأذن'],
  ['Arthralgia', 'Pain in the jaw joint', 'ألم في مفصل الفك'],
  ['Headache attributed to TMD', 'Headache that comes from the jaw joint or jaw muscles', 'صداع سببه مفصل الفك أو عضلاته'],
  ['Disc displacement with reduction', 'The cushion in the jaw joint slips out of place, then clicks back when you open', 'وسادة مفصل الفك تنزلق من مكانها ثم تعود بطقطقة عند الفتح'],
  ['Disc displacement with reduction and intermittent locking', 'The joint cushion slips out and clicks back, and sometimes the jaw gets stuck', 'وسادة المفصل تنزلق وتعود بطقطقة، وأحيانًا يعلق الفك'],
  ['Disc displacement without reduction', 'The cushion in the jaw joint stays out of place, so the mouth may not open fully', 'وسادة مفصل الفك تبقى خارج مكانها، فقد لا ينفتح الفم بالكامل'],
  ['Degenerative joint disease', 'Wear-and-tear changes in the jaw joint', 'تغيّرات تآكلية في مفصل الفك'],
  ['Subluxation', 'The jaw slips forward out of its socket for a moment when opened wide, then goes back', 'ينزلق الفك للأمام لحظة عند فتح الفم على اتساع ثم يعود'],

  // ---- Treatment plan / Splint therapy
  ['Upper stabilisation splint', 'A clear hard plastic guard worn over the upper teeth to relax the jaw', 'واقٍ بلاستيكي صلب شفاف يُلبس على الأسنان العلوية لإرخاء الفك'],
  ['Lower stabilisation splint', 'A clear hard plastic guard worn over the lower teeth to relax the jaw', 'واقٍ بلاستيكي صلب شفاف يُلبس على الأسنان السفلية لإرخاء الفك'],
  ['None', 'No guard is needed', 'لا حاجة لواقٍ للأسنان'],

  // ---- Treatment plan / Adjuncts
  ['Physiotherapy', 'Exercises and treatment for the jaw from a physiotherapist', 'تمارين وعلاج للفك على يد أخصائي علاج طبيعي'],
  ['Medication', 'Medicines to ease pain and relax the muscles', 'أدوية لتخفيف الألم وإرخاء العضلات'],
  ['Occlusal adjustment', 'Small adjustments so your upper and lower teeth meet comfortably', 'تعديلات صغيرة لتلتقي الأسنان العلوية والسفلية بارتياح'],
  ['Botox referral', 'A visit to a specialist to consider Botox injections for the muscles', 'زيارة لأخصائي لدراسة حقن البوتوكس في العضلات'],

  // ---- Treatment steps / Conservative
  ['Education & reassurance', 'Explaining the condition and what to expect', 'شرح الحالة وما يمكن توقّعه'],
  ['Soft diet', 'Eating soft foods for a while to rest the jaw', 'تناول أطعمة طرية لفترة لإراحة الفك'],
  ['Jaw exercises', 'Gentle jaw exercises to improve movement and ease tension', 'تمارين لطيفة للفك لتحسين الحركة وتخفيف الشد'],
  ['Heat / cold', 'Warm or cold packs on the jaw to ease the pain', 'كمادات دافئة أو باردة على الفك لتخفيف الألم'],
  ['NSAIDs', 'Anti-inflammatory pain medicine, taken as advised', 'مسكنات مضادة للالتهاب تُؤخذ حسب الإرشاد'],
  ['Habit reversal', 'Learning to notice and stop clenching or grinding', 'التدرّب على ملاحظة الضغط أو الصرير على الأسنان والتوقف عنه'],

  // ---- Treatment steps / Appliance
  ['Stabilisation splint', 'A hard plastic guard that protects the teeth and relaxes the jaw', 'واقٍ بلاستيكي صلب يحمي الأسنان ويُرخي الفك'],
  ['Anterior repositioning splint', 'A guard that holds the jaw slightly forward to support the joint cushion', 'واقٍ يُبقي الفك متقدمًا قليلًا لدعم وسادة المفصل'],
  ['Splint adjustment', 'Adjusting your guard so it fits and feels comfortable', 'تعديل الواقي ليناسب الفم ويكون مريحًا'],

  // ---- Treatment steps / Review / referral
  ['Review in 4 weeks', 'A check-up visit in 4 weeks', 'زيارة متابعة بعد 4 أسابيع'],
  ['Physiotherapy referral', 'A visit to a physiotherapist for the jaw', 'تحويل إلى أخصائي علاج طبيعي للفك'],
  ['Maxillofacial referral', 'A visit to a jaw and face specialist', 'تحويل إلى أخصائي جراحة الوجه والفكين'],
  ['Imaging (MRI/CBCT)', 'A scan (MRI or 3D X-ray) to see the jaw joint in detail', 'مسح (رنين مغناطيسي أو أشعة مقطعية) لرؤية مفصل الفك بالتفصيل'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Conservative', 'Gentle care without surgery', 'رعاية لطيفة بدون جراحة'],
    ['Appliance', 'Wearing a guard', 'ارتداء واقٍ للأسنان'],
    ['Review / referral', 'Review, or referral to a specialist', 'المراجعة أو التحويل إلى أخصائي'],
  ],
  planRows: [
    ['Diagnosis', 'Our diagnosis', 'التشخيص'],
    ['Splint therapy', 'Treatment with a guard', 'العلاج بالواقي'],
    ['Adjuncts', 'Extra treatments that help', 'علاجات إضافية مساعدة'],
  ],
});
