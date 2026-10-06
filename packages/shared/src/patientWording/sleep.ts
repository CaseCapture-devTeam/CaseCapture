import { labelWording, wordingMap } from './key.js';

/** Sleep Dentistry (snoring and sleep apnoea). Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Symptoms
  ['Loud snoring', 'Loud snoring while you sleep', 'شخير عالٍ أثناء النوم'],
  ['Witnessed apneas', 'Someone has seen your breathing stop for short moments in your sleep', 'لوحظ توقف التنفس لفترات قصيرة أثناء النوم'],
  ['Daytime sleepiness', 'Feeling very sleepy during the day', 'نعاس شديد خلال النهار'],
  ['Morning headache', 'Headaches when you wake up', 'صداع عند الاستيقاظ'],
  ['Dry mouth', 'A dry mouth, especially on waking', 'جفاف الفم، خاصة عند الاستيقاظ'],
  ['Bruxism', 'Grinding or clenching your teeth, often during sleep', 'صرير الأسنان أو الضغط عليها، غالبًا أثناء النوم'],

  // ---- Problem list / Screening
  ['OSA risk factors ≥ 3', 'At least 3 known risk factors for breathing pauses during sleep', '3 عوامل أو أكثر من عوامل خطر توقف التنفس أثناء النوم'],
  ['Epworth > 10', 'A sleepiness questionnaire score above 10, which points to heavy daytime sleepiness', 'نتيجة استبيان النعاس أعلى من 10، وهذا يشير إلى نعاس نهاري شديد'],
  ['Mallampati III–IV', 'The back of your throat looks narrow when examined', 'الجزء الخلفي من الحلق يبدو ضيقًا عند الفحص'],
  ['Large neck circumference', 'A larger neck size, which can narrow the airway during sleep', 'محيط الرقبة كبير، وقد يضيّق مجرى الهواء أثناء النوم'],
  ['BMI > 30', 'A body mass index above 30, which can add pressure on the airway during sleep', 'مؤشر كتلة الجسم أعلى من 30، وقد يزيد الضغط على مجرى الهواء أثناء النوم'],

  // ---- Problem list / Oral findings
  ['Scalloped tongue', 'The edges of your tongue show tooth marks, which can mean a large tongue', 'حواف اللسان عليها آثار الأسنان، وقد يدل ذلك على كبر حجمه'],
  ['Retrognathic mandible', 'Your lower jaw sits further back than usual', 'الفك السفلي أبعد إلى الخلف من المعتاد'],
  ['Narrow maxilla', 'Your upper jaw is narrow', 'الفك العلوي ضيق'],
  ['Enlarged tonsils', 'Your tonsils are larger than usual', 'اللوزتان أكبر من المعتاد'],
  ['Low soft palate', 'The soft part of the roof of your mouth sits low', 'الجزء الرخو من سقف الحلق منخفض'],

  // ---- Treatment plan / Diagnosis
  ['Primary snoring', 'Snoring without pauses in your breathing', 'شخير دون توقف في التنفس'],
  ['Mild OSA', 'Mild sleep apnoea: short pauses in breathing during sleep', 'انقطاع نفس خفيف أثناء النوم: توقفات قصيرة في التنفس'],
  ['Moderate OSA', 'Moderate sleep apnoea: repeated pauses in breathing during sleep', 'انقطاع نفس متوسط أثناء النوم: توقفات متكررة في التنفس'],
  ['Severe OSA (AHI >= 30)', 'Severe sleep apnoea: frequent breathing pauses, 30 or more per hour', 'انقطاع نفس شديد أثناء النوم: توقفات متكررة في التنفس، 30 أو أكثر في الساعة'],
  ['Severe OSA (CPAP intolerant)', 'Severe sleep apnoea, where a breathing-pressure mask is hard to tolerate', 'انقطاع نفس شديد أثناء النوم، مع صعوبة تحمّل جهاز التنفس بالضغط'],

  // ---- Treatment plan / Appliance
  ['Custom MAD (titratable)', 'A custom-made mouth device that gently holds the lower jaw forward, and can be adjusted', 'جهاز فموي مصنوع خصيصًا يُبقي الفك السفلي متقدمًا برفق ويمكن ضبطه'],
  ['Monoblock', 'A one-piece mouth device that holds the lower jaw forward', 'جهاز فموي من قطعة واحدة يُبقي الفك السفلي متقدمًا'],
  ['Tongue-retaining device', 'A soft device that gently holds the tongue forward during sleep', 'جهاز لين يُبقي اللسان متقدمًا برفق أثناء النوم'],

  // ---- Treatment plan / Monitoring
  ['Follow-up sleep study', 'A repeat sleep test to check how well the device is working', 'اختبار نوم آخر للتأكد من فعالية الجهاز'],
  ['Side-effect review', 'Checking for side effects such as jaw soreness or bite changes', 'متابعة الآثار الجانبية مثل ألم الفك أو تغيّر العضة'],

  // ---- Treatment steps / Diagnosis
  ['Sleep physician referral', 'A visit to a sleep doctor for diagnosis', 'تحويل إلى طبيب نوم للتشخيص'],
  ['Polysomnography', 'An overnight sleep test in a sleep centre', 'اختبار نوم طوال الليل في مركز متخصص'],
  ['Home sleep test', 'A sleep test done at home with a small device', 'اختبار نوم يُجرى في المنزل بجهاز صغير'],
  ['Records & scans', 'Taking photos, scans and records of your teeth and jaw', 'أخذ صور ومسوحات وسجلات للأسنان والفك'],

  // ---- Treatment steps / Appliance
  ['Mandibular advancement device', 'Fitting the mouth device that holds your lower jaw forward during sleep', 'تركيب الجهاز الفموي الذي يُبقي الفك السفلي متقدمًا أثناء النوم'],
  ['Titration', 'Adjusting the device little by little to find the best setting', 'ضبط الجهاز تدريجيًا للوصول إلى أنسب وضع'],
  ['Morning repositioner', 'A small device used in the morning to ease the jaw back to its usual position', 'جهاز صغير يُستخدم صباحًا لإعادة الفك إلى وضعه المعتاد بسهولة'],

  // ---- Treatment steps / Follow-up
  ['Efficacy sleep study', 'A sleep test to check how well the device works', 'اختبار نوم للتأكد من فعالية الجهاز'],
  ['Check TMJ & occlusion', 'Checking your jaw joint and bite for any changes', 'فحص مفصل الفك والعضة للتأكد من عدم حدوث تغيّر'],
  ['Annual review', 'A yearly check-up', 'فحص سنوي'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Diagnosis', 'Finding out what is happening', 'معرفة سبب المشكلة'],
    ['Appliance', 'Fitting your sleep appliance', 'تركيب جهاز النوم'],
    ['Follow-up', 'Check-up visits', 'زيارات المتابعة'],
  ],
  planRows: [
    ['Diagnosis', 'Our diagnosis', 'التشخيص'],
    ['Appliance', 'Your sleep appliance', 'جهاز النوم الخاص بك'],
    ['Monitoring', 'Keeping track of your progress', 'متابعة تحسّنك'],
  ],
});
