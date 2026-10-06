import { labelWording, wordingMap } from './key.js';

/** Oral Surgery. Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Diagnosis
  ['Impacted 3rd molar', 'A wisdom tooth is stuck under the gum or bone and cannot come through properly', 'ضرس عقل محبوس تحت اللثة أو العظم ولا يستطيع الظهور بشكل سليم'],
  ['Impacted canine', 'An eye tooth (canine) is stuck under the gum and has not come through', 'ناب محبوس تحت اللثة ولم يظهر في الفم'],
  ['Retained root', 'Only the root of a tooth remains in the gum', 'بقي جذر السن فقط داخل اللثة'],
  ['Periapical cyst', 'A fluid-filled sac at the tip of a tooth root', 'كيس مملوء بسائل عند طرف جذر السن'],
  ['Dentigerous cyst', 'A fluid-filled sac around the crown of a tooth that has not come through', 'كيس مملوء بسائل حول تاج سن لم يظهر بعد'],
  ['Odontogenic infection', 'An infection that started from a tooth', 'التهاب جرثومي مصدره سن'],
  ['Soft-tissue lesion', 'A change or lump in the soft lining of the mouth', 'تغيّر أو كتلة في الأنسجة الرخوة المبطّنة للفم'],

  // ---- Problem list / Clinical and X-ray findings
  ['Pericoronitis', 'Sore, swollen gum around a tooth that has only partly come through', 'لثة مؤلمة ومنتفخة حول سن لم يظهر كاملًا'],
  ['Deep caries / non-restorable', 'Decay so deep that the tooth cannot be repaired', 'تسوس عميق جدًا لا يمكن معه إصلاح السن'],
  ['Proximity to IAN canal', 'The tooth roots are close to the main nerve in the lower jaw', 'جذور السن قريبة من العصب الرئيسي في الفك السفلي'],
  ['Sinus proximity', 'The tooth roots are close to the sinus above them', 'جذور السن قريبة من الجيب الأنفي فوقها'],
  ['Bony expansion', 'The jawbone is swollen outwards in this area', 'عظم الفك منتفخ إلى الخارج في هذه المنطقة'],
  ['Radiolucency', 'A dark area in the bone on the X-ray', 'منطقة داكنة في العظم على الأشعة'],
  ['Tooth mobility', 'The tooth is loose', 'السن متحرك'],

  // ---- Problem list / Medical considerations
  ['Fit & well', 'Your general health is good', 'حالتك الصحية العامة جيدة'],
  ['Anticoagulant therapy', 'Blood-thinning medicine, so bleeding needs extra care', 'دواء مميّع للدم، لذا يحتاج النزف إلى عناية إضافية'],
  ['Diabetes', 'Diabetes, which can slow healing and needs extra care', 'السكري، وقد يبطّئ الالتئام ويحتاج إلى عناية إضافية'],
  ['Bisphosphonates', 'Medicine for bone strength, which needs special care around extractions', 'دواء لتقوية العظام يحتاج إلى عناية خاصة عند الخلع'],
  ['Immunocompromised', 'Your body’s defences are lower than usual, so we take extra care', 'مناعة الجسم أقل من المعتاد، لذا نتّخذ عناية إضافية'],
  ['Cardiac history', 'A history of heart problems, so we take extra care', 'تاريخ مرضي في القلب، لذا نتّخذ عناية إضافية'],

  // ---- Treatment plan / Procedure
  ['Simple extraction', 'Removing the tooth with simple instruments, without cutting the gum', 'خلع السن بأدوات بسيطة دون شق اللثة'],
  ['Surgical extraction', 'Removing the tooth through a small operation that opens the gum', 'خلع السن بعملية صغيرة تُفتح فيها اللثة'],
  ['Impacted 3rd molar removal', 'A small operation to remove a wisdom tooth that is stuck under the gum', 'عملية صغيرة لخلع ضرس عقل محبوس تحت اللثة'],
  ['Surgical exposure', 'A small procedure to uncover a tooth that is buried under the gum', 'إجراء بسيط لكشف سن مدفون تحت اللثة'],
  ['Biopsy', 'Taking a tiny sample of tissue to look at under the microscope', 'أخذ عينة صغيرة من النسيج لفحصها تحت المجهر'],
  ['Cyst enucleation', 'A small operation to remove a fluid-filled sac from the bone', 'عملية صغيرة لإزالة كيس مملوء بسائل من العظم'],
  ['Apicoectomy', 'A small operation to remove the tip of the root and seal it', 'عملية صغيرة لإزالة طرف الجذر وسدّه'],

  // ---- Treatment plan / Anesthesia
  ['Local', 'Only the treated area is numbed, and you stay awake', 'تخدير المنطقة المعالَجة فقط مع بقاء الوعي كاملًا'],
  ['Local + sedation', 'The area is numbed, plus medicine that makes you calm and sleepy', 'تخدير المنطقة مع دواء مهدّئ يمنح الهدوء والنعاس'],
  ['General anesthesia', 'General anaesthesia: you are fully asleep for the whole procedure', 'تخدير عام: نوم كامل أثناء الإجراء كله'],

  // ---- Treatment plan / Bone management
  ['None', 'No work on the bone is needed', 'لا حاجة لأي عمل على العظم'],
  ['Bone removal', 'Removing a little bone to reach the tooth', 'إزالة جزء صغير من العظم للوصول إلى السن'],
  ['Bone graft / socket preservation', 'Placing bone material in the socket so the bone does not shrink', 'وضع مادة عظمية في مكان السن للحفاظ على حجم العظم'],

  // ---- Treatment plan / Closure
  ['Primary closure', 'Closing the gum fully over the wound', 'إغلاق اللثة بالكامل فوق الجرح'],
  ['Sutures', 'Stitches to hold the gum in place while it heals', 'غرز لتثبيت اللثة في مكانها أثناء الالتئام'],
  ['Open socket', 'Leaving the socket open to heal naturally', 'ترك مكان السن مفتوحًا ليلتئم طبيعيًا'],

  // ---- Treatment plan / Follow-up
  ['Review in 1 week', 'A check-up visit in 1 week', 'زيارة متابعة بعد أسبوع'],
  ['Suture removal', 'Taking out the stitches', 'إزالة الغرز'],
  ['Histopathology', 'Sending the sample to a laboratory to find out exactly what it is', 'إرسال العينة إلى المختبر لمعرفة طبيعتها بدقة'],

  // ---- Treatment steps / Assessment
  ['History & examination', 'Asking about your health and examining your mouth', 'السؤال عن حالتك الصحية وفحص الفم'],
  ['Radiographic / CBCT assessment', 'Studying your X-rays or 3D scan to plan safely', 'دراسة الأشعة أو المسح ثلاثي الأبعاد للتخطيط بأمان'],
  ['Medical risk assessment', 'Checking your health and medicines to keep the procedure safe', 'مراجعة حالتك الصحية وأدويتك لجعل الإجراء آمنًا'],
  ['Consent', 'Going through the plan with you and getting your agreement', 'شرح الخطة لك وأخذ موافقتك عليها'],

  // ---- Treatment steps / Procedure
  ['Local anesthesia', 'Numbing the area so the treatment is comfortable', 'تخدير المنطقة ليكون العلاج مريحًا'],
  ['Flap raised', 'Gently lifting the gum to reach the tooth or bone', 'رفع اللثة برفق للوصول إلى السن أو العظم'],
  // (Bone removal is also a step here: its plain words are given once, in the plan list above)
  ['Tooth sectioning', 'Dividing the tooth into pieces so it comes out more easily', 'تقسيم السن إلى أجزاء ليسهل إخراجه'],
  ['Delivery / enucleation', 'Taking out the tooth or the cyst', 'إخراج السن أو الكيس'],
  ['Socket debridement', 'Cleaning the area where the tooth was', 'تنظيف مكان السن بعد إخراجه'],

  // ---- Treatment steps / Post-op & follow-up
  ['Hemostasis achieved', 'Making sure the bleeding has stopped', 'التأكد من توقف النزف'],
  ['Suturing', 'Closing the wound with stitches', 'إغلاق الجرح بالغرز'],
  ['Post-op instructions', 'Explaining how to look after the area while it heals', 'شرح كيفية العناية بالمنطقة أثناء الالتئام'],
  ['Analgesics / antibiotics', 'Medicines for pain relief and, if needed, to prevent infection', 'أدوية لتخفيف الألم، ومضاد حيوي عند الحاجة'],
  ['Review & suture removal', 'A check-up visit, and taking out the stitches', 'زيارة متابعة وإزالة الغرز'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Assessment', 'Checking before the procedure', 'الفحص قبل الإجراء'],
    ['Procedure', 'The procedure', 'الإجراء الجراحي'],
    ['Post-op & follow-up', 'Healing and check-ups afterwards', 'التعافي وزيارات المتابعة بعد الجراحة'],
  ],
  planRows: [
    ['Procedure', 'The procedure', 'الإجراء'],
    ['Anesthesia', 'Numbing or sedation', 'تخدير المنطقة أو المهدّئ'],
    ['Bone management', 'Looking after the bone', 'التعامل مع العظم'],
    ['Closure', 'Closing the area', 'إغلاق المنطقة'],
    ['Follow-up', 'Check-up visits', 'زيارات المتابعة'],
  ],
});
