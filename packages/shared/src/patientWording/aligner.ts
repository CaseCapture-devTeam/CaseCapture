import { labelWording, wordingMap } from './key.js';

/** Clear Aligners. Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Dental
  ['Crowding', 'Your teeth are crowded and overlap because there is not enough room', 'الأسنان متزاحمة ومتراكبة لضيق المساحة'],
  ['Spacing', 'There are gaps between your teeth', 'توجد فراغات بين الأسنان'],
  ['Rotations', 'Some of your teeth are twisted out of line', 'بعض الأسنان ملتفّة حول نفسها وغير مصطفّة'],
  ['Deep bite', 'Your upper front teeth cover too much of the lower ones when you bite', 'الأسنان الأمامية العلوية تغطي معظم السفلية عند العض'],
  ['Open bite', 'Some of your teeth do not meet when you bite', 'بعض الأسنان لا تتلامس عند العض'],
  ['Crossbite', 'Some upper teeth bite inside the lower ones', 'بعض الأسنان العلوية تعضّ داخل السفلية'],
  ['Midline shift', 'The centre of your upper and lower front teeth does not line up', 'منتصف الأسنان الأمامية العلوية والسفلية غير متطابق'],
  ['Flared incisors', 'Your front teeth lean or stick out forward', 'الأسنان الأمامية مائلة أو بارزة إلى الأمام'],

  // ---- Problem list / Skeletal
  ['Class I', 'Your upper and lower jaws line up well with each other', 'الفكان العلوي والسفلي متوافقان في موضعهما'],
  ['Mild Class II', 'Your lower jaw sits slightly further back than your upper jaw', 'الفك السفلي أبعد قليلًا إلى الخلف من الفك العلوي'],
  ['Mild Class III', 'Your lower jaw sits slightly further forward than your upper jaw', 'الفك السفلي أبعد قليلًا إلى الأمام من الفك العلوي'],
  ['Normal vertical', 'The height of your face and the angle of your jaw are within the usual range', 'ارتفاع الوجه وزاوية الفك ضمن المعتاد'],

  // ---- Problem list / Esthetic
  ['Uneven smile line', 'The edges of your teeth do not follow a smooth curve when you smile', 'حواف الأسنان لا تتبع منحنى متناسقًا عند الابتسام'],
  ['Black triangles', 'Small dark gaps between your teeth near the gum', 'فراغات صغيرة داكنة بين الأسنان قرب اللثة'],
  ['Gummy smile', 'A lot of gum shows when you smile', 'يظهر جزء كبير من اللثة عند الابتسام'],
  ['Narrow arch', 'Your dental arch is narrow, leaving little room for your teeth', 'قوس الأسنان ضيّق ولا يترك مساحة كافية للأسنان'],

  // ---- Treatment plan / System
  ['Invisalign', 'Invisalign clear aligners that move your teeth step by step', 'مصففات إنفيزلاين الشفافة تحرّك الأسنان خطوة بخطوة'],
  ['Spark', 'Spark clear aligners that move your teeth step by step', 'مصففات سبارك الشفافة تحرّك الأسنان خطوة بخطوة'],
  ['In-house aligners', 'Clear aligners designed and made by your dentist’s own clinic', 'مصففات شفافة تُصمَّم وتُصنَع في عيادة طبيبك'],
  ['ClearCorrect', 'ClearCorrect clear aligners that move your teeth step by step', 'مصففات كلير كوريكت الشفافة تحرّك الأسنان خطوة بخطوة'],

  // ---- Treatment plan / Number of aligners
  ['Up to 14', 'Up to 14 aligners in total', 'حتى 14 مصففة في المجموع'],
  ['15–26', 'Around 15 to 26 aligners in total', 'من 15 إلى 26 مصففة تقريبًا'],
  ['27–40', 'Around 27 to 40 aligners in total, a longer treatment', 'من 27 إلى 40 مصففة تقريبًا، أي علاج أطول'],
  ['40+', 'More than 40 aligners in total, a longer treatment', 'أكثر من 40 مصففة، أي علاج أطول'],

  // ---- Treatment plan / Auxiliaries
  ['Attachments', 'Small tooth-coloured bumps on your teeth that help the aligners grip and move them', 'نتوءات صغيرة بلون السن تساعد المصففات على الإمساك بالأسنان وتحريكها'],
  ['IPR', 'Smoothing a very thin layer between teeth to make a little room', 'تنعيم طبقة رقيقة جدًا بين الأسنان لتوفير قليل من المساحة'],
  ['Class II elastics', 'Small rubber bands that help move your upper teeth back and lower teeth forward', 'أربطة مطاطية صغيرة تساعد في تحريك العلوية للخلف والسفلية للأمام'],
  ['Precision cuts', 'Tiny cut-outs in the aligners, used to hook small rubber bands', 'فتحات صغيرة في المصففات لتعليق الأربطة المطاطية'],
  ['Bite ramps', 'Small raised ledges on the aligners that help correct a deep bite', 'نتوءات صغيرة بارزة على المصففات تساعد في تعديل العضة العميقة'],

  // ---- Treatment plan / Retention
  ['Vivera / Essix', 'Clear removable retainers that keep your teeth in place', 'مثبّتات شفافة قابلة للإزالة تحافظ على موضع الأسنان'],
  ['Fixed lingual retainer', 'A thin wire glued behind your teeth to keep them in place', 'سلك رفيع يُلصق خلف الأسنان للحفاظ على موضعها'],
  ['Both', 'Both a clear removable retainer and a thin glued wire behind your teeth', 'مثبّت شفاف قابل للإزالة مع سلك رفيع ملصوق خلف الأسنان'],

  // ---- Treatment steps / Records & planning
  ['Intraoral scan', 'A quick digital scan of your teeth instead of moulds', 'مسح رقمي سريع للأسنان بدل الطبعات التقليدية'],
  ['Photos', 'Photos of your face, smile and teeth', 'صور للوجه والابتسامة والأسنان'],
  ['Radiographs', 'X-rays of your teeth and jaws', 'أشعة للأسنان والفكين'],
  ['ClinCheck / setup review', 'Going through the 3D plan that shows how your teeth will move', 'مراجعة الخطة ثلاثية الأبعاد التي توضح كيف ستتحرك الأسنان'],
  ['Consent', 'Going through the plan with you and getting your agreement', 'شرح الخطة لك وأخذ موافقتك عليها'],

  // ---- Treatment steps / Active treatment
  ['Attachments bonded', 'Fixing the small tooth-coloured bumps onto your teeth', 'تثبيت النتوءات الصغيرة بلون السن على الأسنان'],
  // (IPR is also a step here: its plain words are given once, in the plan list above)
  ['Aligner change every 7 days', 'Switching to your next aligner every 7 days', 'الانتقال إلى المصففة التالية كل 7 أيام'],
  ['Elastics', 'Wearing small rubber bands to help move your teeth and bite', 'ارتداء أربطة مطاطية صغيرة للمساعدة في تحريك الأسنان وتعديل العضة'],
  ['Mid-course review', 'A check-up halfway through to make sure treatment is on track', 'فحص في منتصف العلاج للتأكد من سير العلاج كما هو مخطط'],

  // ---- Treatment steps / Refinement & retention
  ['Refinement scan', 'A new scan to check progress and fine-tune the plan', 'مسح جديد لمتابعة التقدم وتعديل الخطة عند الحاجة'],
  ['Additional aligners', 'A few more aligners to fine-tune the final position of your teeth', 'بضع مصففات إضافية لضبط الوضع النهائي للأسنان'],
  ['Remove attachments', 'Removing the small bumps and polishing your teeth smooth', 'إزالة النتوءات الصغيرة وتلميع الأسنان'],
  ['Retainers delivered', 'Giving you retainers to keep your teeth in place', 'تسليم المثبّتات للحفاظ على موضع الأسنان'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Records & planning', 'Getting ready: records and planning', 'التحضير: الفحوص والتخطيط'],
    ['Active treatment', 'Wearing your aligners', 'مرحلة ارتداء المصففات الشفافة'],
    ['Refinement & retention', 'Fine-tuning and keeping your smile', 'الضبط الدقيق والحفاظ على الابتسامة'],
  ],
  planRows: [
    ['System', 'Type of aligners', 'نوع المصففات'],
    ['Number of aligners', 'How many aligners', 'عدد المصففات'],
    ['Auxiliaries', 'Small extras that help', 'إضافات صغيرة مساعدة'],
    ['Retention', 'Keeping your results', 'الحفاظ على النتيجة'],
  ],
});
