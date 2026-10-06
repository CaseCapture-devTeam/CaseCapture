import { labelWording, wordingMap } from './key.js';

/** Restorative dentistry (fillings, inlays, onlays). Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Caries / defects
  ['Occlusal caries', 'Decay on the chewing surface of a tooth', 'تسوس في سطح المضغ للسن'],
  ['Proximal caries', 'Decay between two teeth', 'تسوس بين سنّين متجاورين'],
  ['Cervical caries', 'Decay near the gum line', 'تسوس قرب خط اللثة'],
  ['Recurrent caries', 'New decay around an existing filling', 'تسوس جديد حول حشو موجود'],
  ['Root caries', 'Decay on the root surface of a tooth', 'تسوس في سطح جذر السن'],
  ['Non-carious cervical lesion', 'Wear or notching near the gum line that is not caused by decay', 'تآكل أو انحفار قرب خط اللثة ليس سببه التسوس'],
  ['Fractured restoration', 'A filling that has broken or chipped', 'حشو مكسور أو متشقق'],

  // ---- Problem list / Clinical findings
  ['Sensitivity to cold', 'The tooth is sensitive to cold', 'السن حساس للبرودة'],
  ['Marginal breakdown', 'The edge of an existing filling is breaking down', 'حافة حشو موجود بدأت تتفتت'],
  ['Cracked tooth', 'A crack in the tooth', 'شرخ في السن'],
  ['Wear facet', 'A worn, flattened spot on the tooth from rubbing against other teeth', 'بقعة متآكلة ومسطّحة على السن بسبب احتكاكه بالأسنان الأخرى'],
  ['Open contact', 'A gap between two teeth where food gets stuck', 'فراغ بين سنّين يعلق فيه الطعام'],
  ['Deep lesion near pulp', 'A deep cavity close to the nerve of the tooth', 'تسوس عميق قريب من عصب السن'],

  // ---- Problem list / Caries risk
  ['Low risk', 'You have a low chance of new tooth decay', 'احتمال ظهور تسوس جديد لديك منخفض'],
  ['Moderate risk', 'You have a moderate chance of new tooth decay', 'احتمال ظهور تسوس جديد لديك متوسط'],
  ['High risk', 'You have a high chance of new tooth decay, so extra prevention helps', 'احتمال ظهور تسوس جديد لديك مرتفع، لذا تفيد الوقاية الإضافية'],
  ['Xerostomia', 'A dry mouth, which makes decay more likely', 'جفاف الفم، مما يزيد احتمال التسوس'],
  ['Frequent snacking', 'Frequent snacking, which makes decay more likely', 'كثرة تناول الوجبات الخفيفة، مما يزيد احتمال التسوس'],
  ['Poor hygiene', 'Your teeth and gums need more thorough cleaning', 'الأسنان واللثة بحاجة إلى تنظيف وعناية أدق'],

  // ---- Treatment plan / Restoration type
  ['Direct composite', 'A tooth-coloured filling placed in one visit', 'حشو بلون السن يُنجَز في زيارة واحدة'],
  ['Amalgam', 'A strong silver-coloured metal filling', 'حشو معدني قوي بلون فضي'],
  ['GIC', 'A filling that gives off fluoride to help protect the tooth', 'حشو يُطلق الفلورايد للمساعدة في حماية السن'],
  ['Inlay', 'A strong, custom-made filling that fits inside the tooth', 'حشو قوي مصنوع خصيصًا يوضع داخل السن'],
  ['Onlay', 'A strong, custom-made piece that covers the top of the tooth', 'قطعة قوية مصنوعة خصيصًا تغطي أعلى السن'],
  ['Bulk-fill composite', 'A tooth-coloured filling placed in thicker layers, so it is quicker', 'حشو بلون السن يوضع بطبقات أسمك فيكون أسرع'],

  // ---- Treatment plan / Material
  ['Nanohybrid composite', 'A strong tooth-coloured filling material that polishes to a natural shine', 'مادة حشو قوية بلون السن تُصقل لمظهر لامع طبيعي'],
  ['Bulk-fill', 'A tooth-coloured filling material placed in thicker layers', 'مادة حشو بلون السن توضع بطبقات أسمك'],
  ['RMGIC', 'A filling that gives off fluoride and bonds well to the tooth', 'حشو يُطلق الفلورايد ويلتصق جيدًا بالسن'],
  ['Lithium disilicate', 'A strong, natural-looking glass ceramic', 'خزف زجاجي قوي بمظهر طبيعي'],

  // ---- Treatment plan / Liner / base (protective layer under the filling)
  ['Ca(OH)₂', 'A protective lining under the filling that soothes the nerve', 'بطانة واقية تحت الحشو تهدّئ العصب'],
  ['RMGIC liner', 'A thin protective lining under the filling', 'بطانة رقيقة واقية تحت الحشو'],
  ['None', 'Nothing extra is needed', 'لا حاجة لأي إجراء إضافي'],

  // ---- Treatment plan / Isolation (keeping the tooth dry)
  ['Rubber dam', 'A thin rubber sheet around the tooth keeps it clean and dry', 'غطاء مطاطي رقيق حول السن يُبقيه نظيفًا وجافًا'],
  ['Cotton rolls', 'Small cotton rolls keep the tooth dry', 'لفائف قطنية صغيرة تُبقي السن جافًا'],

  // ---- Treatment steps / Diagnosis
  ['Caries detection', 'Checking carefully for decay', 'الفحص الدقيق للكشف عن التسوس'],
  ['Bitewing assessment', 'Looking at X-rays that show decay between the teeth', 'قراءة أشعة تُظهر التسوس بين الأسنان'],
  ['Vitality test', 'A quick test to check that the nerve of the tooth is healthy', 'اختبار سريع للتأكد من سلامة عصب السن'],
  ['Shade selection', 'Choosing the colour of the filling to match your tooth', 'اختيار لون الحشو ليطابق لون السن'],

  // ---- Treatment steps / Restoration
  ['Local anesthesia', 'Numbing the area so the treatment is comfortable', 'تخدير المنطقة ليكون العلاج مريحًا'],
  // (Rubber dam is also a step here: its plain words are given once, in the plan list above)
  ['Caries removal', 'Removing the decayed part of the tooth', 'إزالة الجزء المتسوس من السن'],
  ['Liner / base', 'Placing a thin protective layer under the filling', 'وضع طبقة واقية رقيقة تحت الحشو'],
  ['Matrix & wedge', 'A thin band and a small wedge shape the filling neatly between teeth', 'شريط رفيع وإسفين صغير لتشكيل الحشو بدقة بين الأسنان'],
  ['Incremental composite', 'Building the filling up in thin layers, hardened one at a time', 'بناء الحشو على طبقات رقيقة تُصلَّب كل واحدة على حدة'],
  ['Cure & shape', 'Hardening the filling with a blue light and shaping it', 'تصليب الحشو بضوء أزرق وتشكيله'],

  // ---- Treatment steps / Finishing & review
  ['Occlusal check', 'Checking that your teeth meet comfortably when you bite', 'التأكد من أن الأسنان تلتقي بارتياح عند العض'],
  ['Finishing & polishing', 'Smoothing and polishing the filling', 'تنعيم الحشو وتلميعه'],
  ['Contact & floss check', 'Making sure dental floss passes smoothly between the teeth', 'التأكد من مرور خيط الأسنان بسلاسة بين الأسنان'],
  ['Recall', 'A check-up visit to see how everything is doing', 'زيارة متابعة للاطمئنان على الحالة'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Diagnosis', 'Finding the problem', 'تحديد المشكلة'],
    ['Restoration', 'Repairing the tooth', 'إصلاح السن'],
    ['Finishing & review', 'Finishing and a check-up', 'اللمسات النهائية والفحص'],
  ],
  planRows: [
    ['Restoration type', 'Type of filling or repair', 'نوع الحشو أو الإصلاح'],
    ['Material', 'The material used', 'المادة المستخدمة'],
    ['Liner / base', 'Protective layer under the filling', 'طبقة واقية تحت الحشو'],
    ['Isolation', 'Keeping the tooth dry', 'إبقاء السن جافًا'],
  ],
});
