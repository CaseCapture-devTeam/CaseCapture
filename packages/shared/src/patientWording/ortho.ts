import { labelWording, wordingMap } from './key.js';

/** Orthodontics. Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Pathology
  ['Mouth breather', 'You tend to breathe through your mouth instead of your nose', 'التنفس يكون غالبًا من الفم بدل الأنف'],
  ['Digit-sucking habit', 'A habit of sucking a thumb or finger, which can push teeth out of place', 'عادة مصّ الإصبع، وقد تدفع الأسنان بعيدًا عن مكانها'],
  ['Tongue thrust', 'The tongue pushes against the front teeth when swallowing', 'اللسان يضغط على الأسنان الأمامية أثناء البلع'],
  ['Bruxism', 'Grinding or clenching your teeth, often during sleep', 'صرير الأسنان أو الضغط عليها، غالبًا أثناء النوم'],
  ['Active caries', 'Tooth decay that is still active and needs treatment', 'تسوس نشط في الأسنان يحتاج إلى علاج'],
  ['Poor oral hygiene', 'Your teeth and gums need more thorough cleaning', 'الأسنان واللثة بحاجة إلى تنظيف وعناية أدق'],
  ['Gingivitis', 'Red, swollen gums that bleed easily', 'لثة محمرّة ومنتفخة تنزف بسهولة'],

  // ---- Problem list / Skeletal
  ['Class I skeletal', 'Your upper and lower jaws line up well with each other', 'الفكان العلوي والسفلي متوافقان في موضعهما'],
  ['Class II skeletal', 'Your lower jaw sits further back than your upper jaw', 'الفك السفلي أبعد إلى الخلف من الفك العلوي'],
  ['Class III skeletal', 'Your lower jaw sits further forward than your upper jaw', 'الفك السفلي أبعد إلى الأمام من الفك العلوي'],
  ['Increased FMA', 'Your lower jaw slopes steeply, which tends to give a longer face', 'الفك السفلي شديد الانحدار، وهذا يميل إلى إطالة الوجه'],
  ['Decreased FMA', 'Your lower jaw is flatter, which tends to give a shorter face', 'الفك السفلي أقل انحدارًا، وهذا يميل إلى قِصَر الوجه'],
  ['Maxillary deficiency', 'Your upper jaw is smaller or set further back than usual', 'الفك العلوي أصغر أو أبعد إلى الخلف من المعتاد'],
  ['Mandibular retrognathia', 'Your lower jaw sits further back than usual', 'الفك السفلي أبعد إلى الخلف من المعتاد'],
  ['Mandibular prognathism', 'Your lower jaw sits further forward than usual', 'الفك السفلي أبعد إلى الأمام من المعتاد'],

  // ---- Problem list / Dental
  ['Increased overjet', 'Your upper front teeth stick out further in front of the lower ones', 'الأسنان الأمامية العلوية بارزة أكثر من السفلية'],
  ['Increased overbite', 'Your upper front teeth cover too much of the lower ones when you bite', 'الأسنان الأمامية العلوية تغطي معظم السفلية عند العض'],
  ['Anterior open bite', 'Your front teeth do not meet when you bite', 'الأسنان الأمامية لا تتلامس عند العض'],
  ['Anterior crossbite', 'Some upper front teeth bite behind the lower ones', 'بعض الأسنان الأمامية العلوية تعضّ خلف السفلية'],
  ['Posterior crossbite', 'Some upper back teeth bite inside the lower ones', 'بعض الأسنان الخلفية العلوية تعضّ داخل السفلية'],
  ['Upper crowding', 'Your upper teeth are crowded and overlap because there is not enough room', 'الأسنان العلوية متزاحمة ومتراكبة لضيق المساحة'],
  ['Lower crowding', 'Your lower teeth are crowded and overlap because there is not enough room', 'الأسنان السفلية متزاحمة ومتراكبة لضيق المساحة'],
  ['Spacing', 'There are gaps between your teeth', 'توجد فراغات بين الأسنان'],
  ['Midline shift', 'The centre of your upper and lower front teeth does not line up', 'منتصف الأسنان الأمامية العلوية والسفلية غير متطابق'],
  ['Impacted canine', 'An eye tooth (canine) is stuck under the gum and has not come through', 'ناب محبوس تحت اللثة ولم يظهر في الفم'],
  ['Palatally positioned laterals', 'The small teeth beside your front teeth sit tilted towards the roof of your mouth', 'القواطع الجانبية مائلة نحو سقف الحلق'],

  // ---- Problem list / Soft tissue
  ['Convex profile', 'Seen from the side, your face curves outwards', 'يبدو الوجه من الجانب منحنيًا إلى الخارج'],
  ['Straight profile', 'Seen from the side, your face is straight and balanced', 'يبدو الوجه من الجانب مستقيمًا ومتوازنًا'],
  ['Concave profile', 'Seen from the side, your face curves inwards and the chin stands out', 'يبدو الوجه من الجانب منحنيًا إلى الداخل والذقن بارزة'],
  ['Competent lips', 'Your lips close easily without effort', 'الشفتان تنغلقان بسهولة دون مجهود'],
  ['Incompetent lips', 'Your lips do not close fully at rest without effort', 'الشفتان لا تنغلقان تمامًا في وضع الراحة دون مجهود'],
  ['Gummy smile', 'A lot of gum shows when you smile', 'يظهر جزء كبير من اللثة عند الابتسام'],
  ['Lip trap', 'Your lower lip gets caught behind your upper front teeth', 'الشفة السفلية تنحشر خلف الأسنان الأمامية العلوية'],
  ['Deep mentolabial fold', 'A deep groove between your lower lip and chin', 'ثنية عميقة بين الشفة السفلية والذقن'],

  // ---- Treatment plan / Appliance
  ['Roth', 'Fixed braces using the Roth design, a standard and widely used system', 'تقويم ثابت بتصميم روث، وهو نظام قياسي معروف'],
  ['MBT', 'Fixed braces using the MBT design, a standard and widely used system', 'تقويم ثابت بتصميم إم بي تي، وهو نظام قياسي معروف'],
  ['Self-ligating', 'Braces with built-in clips instead of small rubber bands', 'تقويم بمشابك مدمجة بدل الأربطة المطاطية الصغيرة'],
  ['Damon', 'Damon braces, a type with built-in clips instead of rubber bands', 'تقويم دامون، نوع بمشابك مدمجة بدل الأربطة المطاطية'],
  ['Lingual', 'Braces fixed behind your teeth, so they are hidden from the front', 'تقويم يُثبَّت خلف الأسنان فلا يظهر من الأمام'],
  ['Clear aligners', 'Clear removable trays that move your teeth step by step', 'قوالب شفافة قابلة للإزالة تحرّك الأسنان خطوة بخطوة'],

  // ---- Treatment plan / Extractions
  ['Non-extraction', 'No teeth need to be removed', 'لا حاجة لخلع أي سن'],
  ['UR4 / UL4 / LR4 / LL4', 'Removing four small back teeth (the 4s), one in each quarter of the mouth', 'خلع أربعة أضراس صغيرة (رقم 4)، واحد في كل ربع من الفم'],
  ['UR5 / UL5', 'Removing two upper small back teeth (the 5s), one on each side', 'خلع ضرسين صغيرين علويين (رقم 5)، واحد في كل جانب'],
  ['Upper 4s only', 'Removing the two upper small back teeth (the 4s), one on each side', 'خلع الضرسين الصغيرين العلويين (رقم 4)، واحد في كل جانب'],
  ['Therapeutic extraction', 'Removing a tooth on purpose to make room and improve your bite', 'خلع سن عن قصد لتوفير مساحة وتحسين العضة'],

  // ---- Treatment plan / Anchorage (what keeps some teeth steady while others move)
  ['Minimum', 'Back teeth may move forward a little to help close the gaps', 'يُسمح للأسنان الخلفية بالتحرك قليلًا للأمام للمساعدة في إغلاق الفراغات'],
  ['Moderate', 'The gaps are closed partly by the front teeth and partly by the back teeth', 'تُغلق الفراغات بحركة الأسنان الأمامية والخلفية معًا'],
  ['Maximum', 'Back teeth are held firmly in place while the front teeth move back', 'تُثبَّت الأسنان الخلفية في مكانها بينما تتحرك الأمامية للخلف'],
  ['TAD / miniscrew', 'Tiny screws in the bone that hold teeth steady while others move', 'مسامير صغيرة في العظم تثبّت بعض الأسنان بينما تتحرك الأخرى'],
  ['Headgear', 'A removable device worn outside the mouth to keep back teeth steady', 'جهاز قابل للإزالة يُلبس خارج الفم لتثبيت الأسنان الخلفية'],
  ['TPA reinforced', 'A thin wire across the roof of the mouth that keeps the back teeth steady', 'سلك رفيع عبر سقف الحلق يثبّت الأسنان الخلفية'],

  // ---- Treatment plan / Special procedure
  ['Quad Helix', 'A fixed spring-like device that gently widens the upper jaw', 'جهاز ثابت يشبه النابض يوسّع الفك العلوي برفق'],
  ['Rapid Maxillary Expansion', 'A device in the roof of the mouth that widens the upper jaw over a few weeks', 'جهاز في سقف الحلق يوسّع الفك العلوي على مدى أسابيع'],
  ['TPA', 'A thin wire across the roof of the mouth that keeps the back teeth steady', 'سلك رفيع عبر سقف الحلق يثبّت الأسنان الخلفية'],
  ['Lip bumper', 'A wire that keeps the lower lip off the teeth and makes room for them', 'سلك يُبعد الشفة السفلية عن الأسنان ويوفر لها مساحة'],
  ['Miniscrew', 'A tiny screw placed in the bone to give your teeth a firm anchor', 'مسمار صغير يُثبَّت في العظم كنقطة ارتكاز للأسنان'],
  ['Surgical exposure', 'A small procedure to uncover a buried tooth so braces can guide it into place', 'إجراء بسيط لكشف سن مدفون ليسحبه التقويم إلى مكانه'],
  ['None', 'Nothing extra is needed', 'لا حاجة لأي إجراء إضافي'],

  // ---- Treatment plan / Additional dental treatment
  ['Composite build-up', 'Tooth-coloured filling material added to reshape a tooth', 'حشو بلون السن يُضاف لتحسين شكل السن'],
  ['Crown / veneer', 'A cap (crown) or thin shell (veneer) over a tooth to improve its shape or look', 'تلبيسة (تاج) أو قشرة تجميلية رقيقة لتحسين شكل السن'],
  ['Whitening', 'Making your teeth lighter in colour', 'تفتيح لون الأسنان'],
  ['Perio referral', 'A visit to a gum specialist to look after your gums', 'زيارة لأخصائي لثة للعناية باللثة'],
  ['Restorative referral', 'A visit to a dentist who repairs and rebuilds damaged teeth', 'زيارة لطبيب يختص بإصلاح الأسنان المتضررة وترميمها'],

  // ---- Treatment plan / Retention
  ['Hawley retainer', 'A removable wire-and-plastic retainer that keeps your teeth in place', 'مثبّت متحرك من سلك وبلاستيك يحافظ على موضع الأسنان'],
  ['Essix / vacuum-formed', 'A clear removable plastic retainer that keeps your teeth in place', 'مثبّت شفاف متحرك من البلاستيك يحافظ على موضع الأسنان'],
  ['Fixed bonded retainer', 'A thin wire glued behind your teeth to keep them in place', 'سلك رفيع يُلصق خلف الأسنان للحفاظ على موضعها'],
  ['Upper Hawley + lower bonded', 'A removable retainer for the top, and a thin glued wire behind the bottom teeth', 'مثبّت متحرك للعلوية وسلك رفيع ملصوق خلف السفلية'],

  // ---- Treatment steps / Initial
  ['Extractions', 'Removing the planned teeth to make room', 'خلع الأسنان المحددة لتوفير مساحة'],
  ['Bond upper & lower', 'Fixing the braces onto your upper and lower teeth', 'تثبيت التقويم على الأسنان العلوية والسفلية'],
  ['Bond upper', 'Fixing the braces onto your upper teeth', 'تثبيت التقويم على الأسنان العلوية'],
  ['Bond lower', 'Fixing the braces onto your lower teeth', 'تثبيت التقويم على الأسنان السفلية'],
  ['Levelling & alignment', 'Thin, flexible wires gently line up your teeth', 'أسلاك رفيعة مرنة تصفّ الأسنان برفق'],
  ['Place separators', 'Tiny rubber rings between teeth to make a little room for bands', 'حلقات مطاطية صغيرة بين الأسنان لتوفير مساحة للحلقات المعدنية'],
  ['Records & impressions', 'Taking photos, X-rays and moulds of your teeth', 'تصوير الأسنان وأخذ أشعة وطبعات لها'],
  ['Fit bands', 'Fitting thin metal rings around some of your back teeth', 'تركيب حلقات معدنية رفيعة حول بعض الأسنان الخلفية'],

  // ---- Treatment steps / In progress
  ['Space closure', 'Closing the gaps between your teeth', 'إغلاق الفراغات بين الأسنان'],
  ['Open space for laterals', 'Making room for the small teeth beside your front teeth', 'توفير مساحة للأسنان الصغيرة بجانب الأسنان الأمامية'],
  ['Correct midline', 'Lining up the centre of your upper and lower front teeth', 'مطابقة منتصف الأسنان الأمامية العلوية والسفلية'],
  ['Torque control', 'Tilting the roots of your teeth into the right position', 'ضبط ميل جذور الأسنان إلى موضعها الصحيح'],
  ['Class II elastics', 'Small rubber bands that help move your upper teeth back and lower teeth forward', 'أربطة مطاطية صغيرة تساعد في تحريك العلوية للخلف والسفلية للأمام'],
  ['Class III elastics', 'Small rubber bands that help move your lower teeth back and upper teeth forward', 'أربطة مطاطية صغيرة تساعد في تحريك السفلية للخلف والعلوية للأمام'],
  ['Coordinate arches', 'Making sure your upper and lower dental arches fit well together', 'التأكد من أن قوسَي الأسنان العلوي والسفلي ينطبقان جيدًا'],

  // ---- Treatment steps / Finishing
  ['Detailing & finishing', 'Small final adjustments to fine-tune your smile', 'تعديلات صغيرة أخيرة لضبط تفاصيل الابتسامة'],
  ['Settling occlusion', 'Letting your teeth settle comfortably into their final bite', 'ترك الأسنان تستقر بارتياح في وضع العضة النهائي'],
  ['Establish proper intercuspation', 'Making sure your upper and lower teeth fit together well when you bite', 'التأكد من تطابق الأسنان العلوية والسفلية جيدًا عند العض'],
  ['Debond', 'Removing the braces and cleaning the glue off your teeth', 'إزالة التقويم وتنظيف بقايا اللاصق عن الأسنان'],
  ['Deliver retainers', 'Giving you retainers to keep your teeth in place', 'تسليم المثبّتات للحفاظ على موضع الأسنان'],
  ['Composite build-ups', 'Adding tooth-coloured material to reshape small or worn teeth', 'إضافة مادة بلون السن لتحسين شكل الأسنان الصغيرة أو المتآكلة'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Initial', 'First stage: getting started', 'المرحلة الأولى: البداية'],
    ['In progress', 'Middle stage: moving your teeth', 'المرحلة الوسطى: تحريك الأسنان'],
    ['Finishing', 'Final stage: finishing touches', 'المرحلة الأخيرة: اللمسات النهائية'],
  ],
  planRows: [
    ['Appliance', 'Your braces or appliance', 'التقويم أو الجهاز المستخدم'],
    ['Extractions', 'Removing any teeth', 'خلع الأسنان إن لزم'],
    ['Anchorage', 'Holding other teeth steady', 'تثبيت بقية الأسنان في مكانها'],
    ['Special procedure', 'Any extra procedure', 'أي إجراء إضافي'],
    ['Additional dental TTT', 'Other dental care', 'رعاية أسنان أخرى'],
    ['Retention', 'Keeping your results', 'الحفاظ على النتيجة'],
  ],
});
