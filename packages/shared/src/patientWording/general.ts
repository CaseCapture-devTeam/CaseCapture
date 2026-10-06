import { labelWording, wordingMap } from './key.js';

/** General / Other dentistry. Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Findings
  ['Caries', 'Tooth decay (cavities)', 'تسوس في الأسنان'],
  ['Calculus', 'Hard tartar built up on the teeth', 'جير (ترسبات صلبة) متراكم على الأسنان'],
  ['Gingivitis', 'Red, swollen gums that bleed easily', 'لثة محمرّة ومنتفخة تنزف بسهولة'],
  ['Missing tooth', 'A tooth is missing', 'سن مفقود'],
  ['Fractured tooth', 'A tooth is broken or cracked', 'سن مكسور أو متشقق'],
  ['Sensitivity', 'Teeth that are sensitive to cold, heat or sweet things', 'حساسية في الأسنان تجاه البارد أو الساخن أو الحلو'],
  ['Worn dentition', 'Your teeth are worn down', 'الأسنان متآكلة'],

  // ---- Problem list / Diagnosis
  ['Reversible pulpitis', 'The nerve of the tooth is irritated, and should settle once the cause is treated', 'عصب السن متهيّج، ومن المتوقع أن يهدأ بعد علاج السبب'],
  ['Irreversible pulpitis', 'The nerve of the tooth is inflamed and cannot heal on its own', 'عصب السن ملتهب ولا يشفى من تلقاء نفسه'],
  ['Periodontitis', 'Gum inflammation that affects the bone around the teeth', 'التهاب لثة يصل إلى العظم حول الأسنان'],
  ['Non-restorable tooth', 'A tooth too damaged to repair, so it will probably need to be removed', 'سن متضرر جدًا لا يمكن إصلاحه، وغالبًا سيلزم خلعه'],
  ['Dental caries', 'Tooth decay (cavities)', 'تسوس في الأسنان'],

  // ---- Problem list / Notes
  ['Medically fit', 'Your general health is good', 'حالتك الصحية العامة جيدة'],
  ['Anxious patient', 'You feel nervous about treatment, so we will go at a pace that suits you', 'القلق من العلاج أمر مفهوم، وسنسير بالوتيرة التي تريحك'],
  ['High caries risk', 'You have a high chance of new tooth decay, so extra prevention helps', 'احتمال ظهور تسوس جديد لديك مرتفع، لذا تفيد الوقاية الإضافية'],
  ['Good oral hygiene', 'Your teeth and gums are well cleaned', 'الأسنان واللثة نظيفة جيدًا'],

  // ---- Treatment plan / Diagnosis
  ['Pulpitis', 'The nerve of the tooth is inflamed', 'عصب السن ملتهب'],
  ['Periodontal disease', 'Inflammation of the gums and the bone around the teeth', 'التهاب في اللثة والعظم حول الأسنان'],
  ['Missing teeth', 'Some teeth are missing', 'بعض الأسنان مفقودة'],

  // ---- Treatment plan / Treatment
  ['Restoration', 'Repairing a damaged tooth, for example with a filling', 'إصلاح سن متضرر، مثل الحشو'],
  ['Root canal', 'Cleaning the damaged nerve out of the tooth, then sealing the canals', 'تنظيف العصب المتضرر من داخل السن ثم سدّ القنوات'],
  ['Extraction', 'Removing the tooth', 'خلع السن'],
  ['Scaling & root planing', 'Deep cleaning of the teeth and roots below the gums', 'تنظيف عميق للأسنان والجذور تحت اللثة'],
  ['Prosthesis', 'A made-to-measure replacement for missing or damaged teeth', 'بديل مصنوع خصيصًا للأسنان المفقودة أو المتضررة'],

  // ---- Treatment plan / Materials
  ['Composite', 'A tooth-coloured filling', 'حشو بلون السن'],
  ['GIC', 'A filling that gives off fluoride to help protect the tooth', 'حشو يُطلق الفلورايد للمساعدة في حماية السن'],
  ['Crown', 'A cap (crown) that covers and protects a tooth', 'تلبيسة (تاج) تغطي السن وتحميه'],
  ['Denture', 'A removable set of replacement teeth', 'طقم أسنان متحرك يعوّض الأسنان المفقودة'],

  // ---- Treatment plan / Follow-up
  ['Review in 1 week', 'A check-up visit in 1 week', 'زيارة متابعة بعد أسبوع'],
  ['Recall in 6 months', 'A check-up visit in 6 months', 'زيارة متابعة بعد 6 أشهر'],
  ['Maintenance', 'Regular check-ups to keep your teeth and gums healthy', 'زيارات متابعة منتظمة للحفاظ على صحة الأسنان واللثة'],

  // ---- Treatment steps / Phase 1
  ['Emergency care', 'Treating pain or urgent problems first', 'علاج الألم أو المشاكل العاجلة أولًا'],
  ['Oral hygiene instruction', 'Showing you the best way to brush and clean between your teeth', 'توضيح أفضل طريقة لتنظيف الأسنان وما بينها'],
  ['Scaling & polishing', 'Cleaning off tartar and polishing the teeth', 'إزالة الجير وتلميع الأسنان'],
  ['Caries stabilization', 'Treating decay to stop it getting worse', 'علاج التسوس لمنعه من التفاقم'],

  // ---- Treatment steps / Phase 2
  ['Restorations', 'Repairing damaged teeth with fillings or similar work', 'إصلاح الأسنان المتضررة بالحشو أو ما يشبهه'],
  ['Endodontics', 'Root canal treatment to keep teeth whose nerve is damaged', 'علاج العصب للحفاظ على الأسنان المتضرر عصبها'],
  ['Extractions', 'Removing teeth that cannot be saved', 'خلع الأسنان التي لا يمكن إنقاذها'],
  ['Periodontal therapy', 'Treating the gums and the bone around the teeth', 'علاج اللثة والعظم حول الأسنان'],

  // ---- Treatment steps / Phase 3
  ['Prosthetic rehabilitation', 'Replacing missing teeth so chewing and smiling feel comfortable again', 'تعويض الأسنان المفقودة لتعود راحة المضغ والابتسام'],
  ['Review', 'A check-up visit to see how everything is doing', 'زيارة متابعة للاطمئنان على الحالة'],
  ['Maintenance recall', 'Regular check-ups to keep your teeth and gums healthy', 'زيارات متابعة منتظمة للحفاظ على صحة الأسنان واللثة'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Phase 1', 'First stage', 'المرحلة الأولى'],
    ['Phase 2', 'Second stage', 'المرحلة الثانية'],
    ['Phase 3', 'Third stage', 'المرحلة الثالثة'],
  ],
  planRows: [
    ['Diagnosis', 'Our diagnosis', 'التشخيص'],
    ['Treatment', 'Your treatment', 'علاجك'],
    ['Materials', 'Materials used', 'المواد المستخدمة'],
    ['Follow-up', 'Check-up visits', 'زيارات المتابعة'],
  ],
});
