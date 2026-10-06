import { labelWording, wordingMap } from './key.js';

/** Endodontics (root canal treatment). Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Pulpal diagnosis (the nerve inside the tooth)
  ['Reversible pulpitis', 'The nerve of the tooth is irritated, and should settle once the cause is treated', 'عصب السن متهيّج، ومن المتوقع أن يهدأ بعد علاج السبب'],
  ['Symptomatic irreversible pulpitis', 'The nerve of the tooth is badly inflamed and painful, and cannot heal on its own', 'عصب السن ملتهب بشدة ومؤلم، ولا يمكنه الشفاء من تلقاء نفسه'],
  ['Asymptomatic irreversible pulpitis', 'The nerve of the tooth is inflamed and cannot heal on its own, though it may not hurt', 'عصب السن ملتهب ولا يشفى من تلقاء نفسه، وقد لا يسبب ألمًا'],
  ['Pulp necrosis', 'The nerve inside the tooth is no longer alive', 'عصب السن لم يعد حيًّا'],
  ['Previously treated', 'This tooth has had root canal treatment before', 'سبق علاج عصب هذا السن'],
  ['Previously initiated', 'Root canal treatment was started on this tooth earlier but not finished', 'بدأ علاج عصب هذا السن سابقًا ولم يكتمل'],

  // ---- Problem list / Periapical diagnosis (around the tip of the root)
  ['Normal apical tissues', 'The tissue around the tip of the root looks healthy', 'الأنسجة حول طرف الجذر تبدو سليمة'],
  ['Symptomatic apical periodontitis', 'Inflammation around the tip of the root, which makes the tooth tender', 'التهاب حول طرف الجذر يجعل السن مؤلمًا عند اللمس'],
  ['Asymptomatic apical periodontitis', 'Inflammation around the tip of the root that does not cause pain', 'التهاب حول طرف الجذر لا يسبب ألمًا'],
  ['Acute apical abscess', 'A painful pocket of pus around the tip of the root', 'تجمّع صديد مؤلم حول طرف الجذر'],
  ['Chronic apical abscess', 'A long-standing pocket of pus at the root tip, usually painless', 'تجمّع صديد قديم عند طرف الجذر، وغالبًا لا يسبب ألمًا'],
  ['Condensing osteitis', 'The bone around the root has become denser after long-term irritation', 'العظم حول الجذر ازداد كثافة بعد تهيّج طويل الأمد'],

  // ---- Problem list / Clinical and X-ray findings
  ['Deep caries', 'A deep cavity close to the nerve of the tooth', 'تسوس عميق قريب من عصب السن'],
  ['Tender to percussion', 'The tooth is tender when tapped or bitten on', 'السن مؤلم عند النقر عليه أو العض'],
  ['Sinus tract', 'A small opening on the gum where fluid drains from the tooth', 'فتحة صغيرة في اللثة يخرج منها سائل من السن'],
  ['Swelling', 'Swelling around the tooth', 'تورّم حول السن'],
  ['Widened PDL', 'The space around the tooth root looks wider on the X-ray', 'المسافة حول جذر السن تبدو أوسع في الأشعة'],
  ['Periapical radiolucency', 'A dark area at the tip of the root on the X-ray', 'منطقة داكنة عند طرف الجذر في الأشعة'],
  ['Calcified canal', 'The canal inside the root is narrowed or hardened with calcium', 'قناة الجذر ضيقة أو متصلّبة بالكالسيوم'],
  ['Root resorption', 'The root is slowly being worn away', 'جذر السن يتآكل ببطء'],
  ['Cracked tooth', 'A crack in the tooth', 'شرخ في السن'],

  // ---- Treatment plan / Diagnosis
  ['Irreversible pulpitis', 'The nerve of the tooth is inflamed and cannot heal on its own', 'عصب السن ملتهب ولا يشفى من تلقاء نفسه'],
  ['Pulp necrosis + apical periodontitis', 'The nerve has died and the tissue around the root tip is inflamed', 'العصب لم يعد حيًّا والأنسجة حول طرف الجذر ملتهبة'],
  ['Retreatment case', 'A tooth whose earlier root canal treatment needs to be redone', 'سنّ يحتاج إلى إعادة علاج العصب الذي أُجري له سابقًا'],

  // ---- Treatment plan / Technique
  ['Single visit', 'The root canal treatment is completed in one visit', 'يُنجَز علاج العصب في زيارة واحدة'],
  ['Multiple visits', 'The root canal treatment is completed over more than one visit', 'يُنجَز علاج العصب على أكثر من زيارة'],
  ['Rotary NiTi', 'Cleaning and shaping the canals with flexible, motor-driven files', 'تنظيف القنوات وتشكيلها بمبارد مرنة تعمل بمحرك'],
  ['Reciprocating', 'Cleaning and shaping the canals with motor-driven files that move back and forth', 'تنظيف القنوات وتشكيلها بمبارد بمحرك تتحرك ذهابًا وإيابًا'],
  ['Non-surgical retreatment', 'Redoing the root canal treatment through the top of the tooth, without surgery', 'إعادة علاج العصب من خلال السن نفسه دون جراحة'],
  ['Apicoectomy', 'A small operation to remove the tip of the root and seal it', 'عملية صغيرة لإزالة طرف الجذر وسدّه'],

  // ---- Treatment plan / Irrigation protocol (rinsing the canals)
  ['NaOCl + EDTA', 'Rinsing the canals with disinfecting and cleaning solutions', 'غسل القنوات بمحاليل مطهّرة ومنظّفة'],
  ['Ultrasonic activation', 'Using gentle vibrations to make the rinsing solution work better', 'استخدام اهتزازات لطيفة لتحسين فعالية محلول الغسل'],
  ['Chlorhexidine final rinse', 'A final rinse of the canals with a germ-killing solution', 'غسلة أخيرة للقنوات بمحلول مطهّر'],

  // ---- Treatment plan / Final restoration
  ['Composite', 'A tooth-coloured filling to rebuild the tooth', 'حشو بلون السن لإعادة بناء السن'],
  ['Onlay', 'A strong, custom-made piece that covers the top of the tooth', 'قطعة قوية مصنوعة خصيصًا تغطي أعلى السن'],
  ['Full crown', 'A cap (crown) that covers the whole tooth to protect it', 'تلبيسة (تاج) تغطي السن كله لحمايته'],
  ['Post & core + crown', 'A small post in the root to hold a build-up, then a cap (crown) over it', 'وتد صغير داخل الجذر يحمل البناء، ثم تلبيسة (تاج) فوقه'],

  // ---- Treatment steps / Access & disinfection
  ['Local anesthesia', 'Numbing the area so the treatment is comfortable', 'تخدير المنطقة ليكون العلاج مريحًا'],
  ['Rubber dam isolation', 'A thin rubber sheet around the tooth keeps it clean and dry and protects you', 'غطاء مطاطي رقيق حول السن يُبقيه نظيفًا وجافًا ويحميك'],
  ['Access cavity', 'Making a small opening in the top of the tooth to reach the nerve', 'عمل فتحة صغيرة في أعلى السن للوصول إلى العصب'],
  ['Locate canals', 'Finding the narrow canals inside the roots', 'تحديد أماكن القنوات الضيقة داخل الجذور'],
  ['Working length (apex locator)', 'Measuring how long each canal is, with a small electronic device', 'قياس طول كل قناة بجهاز إلكتروني صغير'],
  ['Confirmatory radiograph', 'An X-ray to confirm the measurements', 'أشعة للتأكد من القياسات'],

  // ---- Treatment steps / Cleaning & shaping
  ['Establish glide path', 'Gently opening up the narrow canals with fine files', 'فتح القنوات الضيقة برفق بمبارد دقيقة'],
  ['Rotary NiTi shaping', 'Cleaning and shaping the canals with flexible, motor-driven files', 'تنظيف القنوات وتشكيلها بمبارد مرنة تعمل بمحرك'],
  ['NaOCl irrigation', 'Rinsing the canals with a disinfecting solution', 'غسل القنوات بمحلول مطهّر'],
  ['EDTA', 'Rinsing with a solution that cleans the canal walls', 'الغسل بمحلول ينظّف جدران القنوات'],
  // (Ultrasonic activation is also a step here: its plain words are given once, in the plan list above)
  ['Ca(OH)₂ medicament', 'Placing a germ-killing dressing inside the tooth between visits', 'وضع حشوة مؤقتة مطهّرة داخل السن بين الزيارات'],

  // ---- Treatment steps / Obturation & restore
  ['Master cone fit', 'Trying in the filling material that will seal the canal', 'تجربة مادة الحشو التي ستسدّ القناة'],
  ['Warm vertical / lateral obturation', 'Filling and sealing the cleaned canals', 'حشو القنوات النظيفة وسدّها'],
  ['Post space', 'Making room inside the root for a small post', 'تجهيز مساحة داخل الجذر لوتد صغير'],
  ['Core build-up', 'Rebuilding the missing part of the tooth', 'إعادة بناء الجزء المفقود من السن'],
  ['Cuspal coverage / crown', 'Covering the tooth with a cap (crown) or similar piece to protect it', 'تغطية السن بتلبيسة (تاج) أو ما يشبهها لحمايته'],
  ['Post-op radiograph', 'An X-ray to check the finished root filling', 'أشعة للتأكد من حشو الجذور بعد الانتهاء'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Access & disinfection', 'Opening and disinfecting the tooth', 'فتح السن وتطهيره'],
    ['Cleaning & shaping', 'Cleaning and shaping the canals', 'تنظيف قنوات الجذر وتشكيلها'],
    ['Obturation & restore', 'Sealing the canals and rebuilding the tooth', 'سد القنوات وإعادة بناء السن'],
  ],
  planRows: [
    ['Diagnosis', 'Our diagnosis', 'التشخيص'],
    ['Technique', 'How the treatment is done', 'طريقة العلاج'],
    ['Irrigation protocol', 'How the canals are rinsed', 'طريقة غسل القنوات'],
    ['Final restoration', 'The final filling or crown', 'الحشو أو التلبيسة النهائية'],
  ],
});
