import { labelWording, wordingMap } from './key.js';

/** Implantology (dental implants). Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Edentulous site (where teeth are missing)
  ['Single-tooth gap', 'One tooth is missing, leaving a single gap', 'سن واحد مفقود، ويوجد فراغ واحد'],
  ['Multiple-tooth gap', 'Several teeth are missing next to each other', 'عدة أسنان متجاورة مفقودة'],
  ['Free-end saddle', 'Teeth are missing at the very back of the jaw, with no tooth behind the gap', 'أسنان مفقودة في آخر الفك دون وجود سن خلف الفراغ'],
  ['Full-arch edentulous', 'All the teeth in this jaw are missing', 'جميع أسنان هذا الفك مفقودة'],
  ['Immediate (post-extraction)', 'A tooth has just been, or is about to be, removed, leaving a fresh socket', 'سن خُلع للتو أو سيُخلع قريبًا، ومكانه ما زال حديثًا'],

  // ---- Problem list / Bone & soft tissue
  ['Adequate bone volume', 'There is enough bone to hold an implant', 'يوجد عظم كافٍ لتثبيت الزرعة'],
  ['Insufficient bone width', 'The jawbone is too thin for an implant unless it is built up first', 'عظم الفك رفيع جدًا للزرعة ما لم يُدعَّم أولًا'],
  ['Insufficient bone height', 'The jawbone is too short for an implant unless it is built up first', 'عظم الفك قصير جدًا للزرعة ما لم يُدعَّم أولًا'],
  ['Sinus proximity', 'The upper jawbone is close to the sinus, the air space above it', 'عظم الفك العلوي قريب من الجيب الأنفي، وهو الفراغ الهوائي فوقه'],
  ['IAN canal proximity', 'The lower jawbone is close to the main nerve that runs through it', 'عظم الفك السفلي قريب من العصب الرئيسي الذي يمر داخله'],
  ['Adequate keratinized tissue', 'There is enough firm, healthy gum around the site', 'يوجد قدر كافٍ من اللثة المتينة السليمة حول الموضع'],
  ['Thin biotype', 'The gum here is thin and delicate', 'اللثة هنا رقيقة وحساسة'],

  // ---- Problem list / Findings
  ['Adjacent tooth angulation', 'The neighbouring teeth lean towards the gap', 'الأسنان المجاورة مائلة نحو الفراغ'],
  ['Reduced inter-arch space', 'There is limited room between your upper and lower teeth', 'المساحة بين الأسنان العلوية والسفلية محدودة'],
  ['Parafunction', 'Grinding or clenching your teeth, which adds extra force on implants', 'صرير الأسنان أو الضغط عليها، مما يزيد الحمل على الزرعات'],
  ['Good oral hygiene', 'Your teeth and gums are well cleaned, which supports healing', 'الأسنان واللثة نظيفة جيدًا، مما يدعم الالتئام'],
  ['Active periodontitis', 'Active gum inflammation that needs treatment before implants', 'التهاب لثة نشط يحتاج إلى علاج قبل الزرعات'],

  // ---- Treatment plan / Implant system
  ['Bone-level', 'An implant whose top sits level with the bone', 'زرعة يكون رأسها في مستوى العظم'],
  ['Tissue-level', 'An implant whose top sits level with the gum', 'زرعة يكون رأسها في مستوى اللثة'],
  ['Narrow diameter', 'A thinner implant, for a narrow space', 'زرعة أرفع لمساحة ضيقة'],
  ['Standard diameter', 'A standard-width implant', 'زرعة بعرض قياسي'],
  ['Wide diameter', 'A wider implant, for more support in a larger space', 'زرعة أعرض لدعم أكبر في مساحة أوسع'],

  // ---- Treatment plan / Bone augmentation
  ['None', 'No extra bone building is needed', 'لا حاجة لتدعيم العظم'],
  ['GBR / bone graft', 'Building up the jawbone with a graft and a protective membrane', 'تدعيم عظم الفك بطعم وغشاء واقٍ'],
  ['Sinus lift', 'Raising the floor of the sinus to make room for more bone', 'رفع قاع الجيب الأنفي لإتاحة مساحة لمزيد من العظم'],
  ['Ridge split', 'Gently widening a thin jawbone to make room for an implant', 'توسيع عظم الفك الرفيع برفق لإتاحة مساحة للزرعة'],

  // ---- Treatment plan / Loading protocol (when the new tooth is attached)
  ['Immediate', 'The new tooth is attached on the day of the implant surgery', 'يُركَّب السن الجديد في يوم جراحة الزرعة نفسه'],
  ['Early', 'The new tooth is attached after a few weeks', 'يُركَّب السن الجديد بعد بضعة أسابيع'],
  ['Delayed / conventional', 'The new tooth is attached after the implant has healed, usually months later', 'يُركَّب السن الجديد بعد التئام الزرعة، وعادةً بعد أشهر'],

  // ---- Treatment plan / Prosthesis
  ['Screw-retained crown', 'A new tooth held onto the implant by a small screw', 'سن جديد يُثبَّت على الزرعة بمسمار صغير'],
  ['Cement-retained crown', 'A new tooth fixed onto the implant with dental cement', 'سن جديد يُثبَّت على الزرعة بمادة لاصقة طبية'],
  ['Implant bridge', 'A fixed bridge of several teeth held by two or more implants', 'جسر ثابت لعدة أسنان تحمله زرعتان أو أكثر'],
  ['All-on-4', 'A full fixed set of teeth held by just 4 implants', 'طقم أسنان ثابت كامل تحمله 4 زرعات فقط'],
  ['Overdenture', 'A removable denture that clips onto implants so it stays firmly in place', 'طقم متحرك يثبت على الزرعات فيبقى مستقرًا في مكانه'],

  // ---- Treatment plan / Follow-up
  ['Review in 1 week', 'A check-up visit in 1 week', 'زيارة متابعة بعد أسبوع'],
  ['Osseointegration at 3–6 months', 'A check at 3 to 6 months to see that the implant has bonded with the bone', 'فحص بعد 3 إلى 6 أشهر للتأكد من اندماج الزرعة بالعظم'],
  ['Annual maintenance', 'A yearly check-up to keep the implant and gums healthy', 'فحص سنوي للحفاظ على صحة الزرعة واللثة'],

  // ---- Treatment steps / Planning
  ['CBCT assessment', 'A 3D X-ray scan to study your jawbone', 'أشعة مقطعية ثلاثية الأبعاد لدراسة عظم الفك'],
  ['Surgical guide', 'A custom guide that helps place the implant in the planned position', 'قالب مصنوع خصيصًا يساعد في وضع الزرعة في الموضع المخطط'],
  ['Prosthetically driven planning', 'Planning the implant position around the tooth that will go on it', 'تخطيط موضع الزرعة بحسب السن الذي سيُركَّب عليها'],
  ['Medical assessment', 'Reviewing your health to make sure implant surgery is safe for you', 'مراجعة حالتك الصحية للتأكد من أن جراحة الزرعة آمنة لك'],
  ['Consent', 'Going through the plan with you and getting your agreement', 'شرح الخطة لك وأخذ موافقتك عليها'],

  // ---- Treatment steps / Surgical placement
  ['Flap / flapless', 'Reaching the bone by lifting the gum, or through a small opening without lifting it', 'الوصول إلى العظم برفع اللثة أو عبر فتحة صغيرة دون رفعها'],
  ['Osteotomy', 'Preparing a small channel in the bone for the implant', 'تجهيز قناة صغيرة في العظم لاستقبال الزرعة'],
  ['Implant placement', 'Placing the implant in the jawbone', 'وضع الزرعة في عظم الفك'],
  ['Bone graft', 'Adding bone material where the jawbone needs building up', 'إضافة مادة عظمية حيث يحتاج العظم إلى تدعيم'],
  // (Sinus lift is also a step here: its plain words are given once, in the plan list above)
  ['Cover screw / healing abutment', 'Closing the implant with a small cap while it heals', 'تغطية الزرعة بغطاء صغير أثناء الالتئام'],

  // ---- Treatment steps / Prosthetic & review
  ['Osseointegration check', 'Checking that the implant has bonded firmly with the bone', 'التأكد من أن الزرعة اندمجت جيدًا بالعظم'],
  ['Impression / scan', 'A mould or digital scan of the implant, to make your new tooth', 'طبعة أو مسح رقمي للزرعة لصنع السن الجديد'],
  ['Abutment selection', 'Choosing the small connector that joins the implant to your new tooth', 'اختيار الوصلة الصغيرة التي تربط الزرعة بالسن الجديد'],
  ['Deliver crown / bridge', 'Fitting your new tooth or bridge onto the implant', 'تركيب السن الجديد أو الجسر على الزرعة'],
  ['Occlusal check', 'Checking that your teeth meet comfortably when you bite', 'التأكد من أن الأسنان تلتقي بارتياح عند العض'],
  ['Maintenance recall', 'Regular check-ups to keep your implant and gums healthy', 'زيارات متابعة منتظمة للحفاظ على صحة الزرعة واللثة'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Planning', 'Planning your treatment', 'تخطيط العلاج'],
    ['Surgical placement', 'Placing the implant', 'وضع الزرعة'],
    ['Prosthetic & review', 'Fitting the new tooth and a check-up', 'تركيب السن الجديد وفحص المتابعة'],
  ],
  planRows: [
    ['Implant system', 'Type of implant', 'نوع الزرعة'],
    ['Bone augmentation', 'Building up the bone', 'تعويض العظم'],
    ['Loading protocol', 'When the new tooth is fitted', 'موعد تركيب السن الجديد'],
    ['Prosthesis', 'The new tooth or teeth', 'السن أو الأسنان الجديدة'],
    ['Follow-up', 'Check-up visits', 'زيارات المتابعة'],
  ],
});
