import { labelWording, wordingMap } from './key.js';

/** Oral Medicine (mouth lining and soft-tissue conditions). Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Lesion description
  ['White lesion', 'A white patch in the mouth', 'بقعة بيضاء في الفم'],
  ['Red lesion', 'A red patch in the mouth', 'بقعة حمراء في الفم'],
  ['Ulcer', 'A sore (ulcer) in the mouth', 'قرحة في الفم'],
  ['Vesiculobullous', 'Small fluid-filled blisters in the mouth', 'بثور صغيرة مملوءة بسائل في الفم'],
  ['Pigmented', 'A dark-coloured spot in the mouth', 'بقعة داكنة اللون في الفم'],
  ['Swelling / mass', 'A swelling or lump in the mouth', 'تورّم أو كتلة في الفم'],
  ['Well-defined', 'The edges of the area are clear and sharp', 'حدود المنطقة واضحة ومحددة'],
  ['Ill-defined', 'The edges of the area are blurred and not clear', 'حدود المنطقة غير واضحة'],
  ['Indurated', 'The area feels firm or hard to the touch', 'المنطقة صلبة الملمس'],

  // ---- Problem list / Site
  ['Buccal mucosa', 'The inside of the cheek', 'الجهة الداخلية للخد'],
  ['Lateral tongue', 'The side of the tongue', 'جانب اللسان'],
  ['Floor of mouth', 'The area under the tongue', 'المنطقة تحت اللسان'],
  ['Palate', 'The roof of the mouth', 'سقف الحلق'],
  ['Gingiva', 'The gum', 'اللثة'],
  ['Lip', 'The lip', 'الشفة'],
  ['Retromolar area', 'The area behind the last back tooth', 'المنطقة خلف آخر ضرس'],

  // ---- Problem list / Risk factors
  ['Smoking', 'Smoking, which can irritate and harm the lining of the mouth', 'التدخين، وقد يهيّج بطانة الفم ويضرّها'],
  ['Alcohol', 'Alcohol, which can irritate the lining of the mouth', 'الكحول، وقد يهيّج بطانة الفم'],
  ['Betel / areca', 'Chewing betel or areca nut, which can harm the lining of the mouth', 'مضغ التنبول أو الأريكا، وقد يضر ببطانة الفم'],
  ['Immunosuppression', 'Lowered body defences, which make mouth problems more likely', 'ضعف مناعة الجسم، مما يزيد احتمال مشاكل الفم'],
  ['Sun exposure', 'Strong sun exposure, which can affect the lips', 'التعرض الشديد للشمس، وقد يؤثر في الشفتين'],
  ['Chronic trauma', 'Long-term rubbing or irritation, for example from a sharp tooth or dental work', 'احتكاك أو تهيّج طويل الأمد، مثل سن حاد أو تركيبة'],

  // ---- Problem list / Differential diagnosis (the possibilities being considered)
  ['Lichen planus', 'Lichen planus: a common, non-contagious condition that causes white or red patches', 'الحزاز المسطح: حالة شائعة غير معدية تسبب بقعًا بيضاء أو حمراء'],
  ['Leukoplakia', 'Leukoplakia: a white patch that cannot be rubbed off and needs watching', 'ليوكوبلاكيا: بقعة بيضاء لا تزول بالحك وتحتاج إلى متابعة'],
  ['Candidiasis', 'Thrush: a yeast infection of the mouth', 'القلاع: التهاب فطري في الفم'],
  ['Aphthous ulcer', 'A common small mouth ulcer that usually heals by itself', 'قرحة فموية صغيرة شائعة تلتئم عادةً من تلقاء نفسها'],
  ['Traumatic ulcer', 'An ulcer caused by a bite, rubbing or a sharp edge', 'قرحة سببها عضّة أو احتكاك أو حافة حادة'],
  ['Mucocele', 'A small fluid-filled bump from a blocked saliva gland', 'كتلة صغيرة مملوءة بسائل بسبب انسداد غدة لعابية'],
  ['Fibroma', 'A firm, non-cancerous bump of tissue, often caused by irritation', 'نتوء متين غير سرطاني من النسيج، وغالبًا سببه التهيّج'],
  ['SCC — rule out', 'Checking carefully that this is not a type of mouth cancer', 'الفحص الدقيق للتأكد من أن الحالة ليست نوعًا من سرطان الفم'],

  // ---- Treatment plan / Working diagnosis
  ['Oral lichen planus', 'Lichen planus: a common, non-contagious condition that causes white or red patches', 'الحزاز المسطح: حالة شائعة غير معدية تسبب بقعًا بيضاء أو حمراء'],
  ['Pseudomembranous candidiasis', 'Thrush: white, creamy patches caused by an overgrowth of yeast', 'القلاع: بقع بيضاء كريمية سببها نمو زائد للفطريات'],
  ['Recurrent aphthous stomatitis', 'Mouth ulcers that come back from time to time', 'قرح فموية تتكرر من وقت لآخر'],

  // ---- Treatment plan / Investigation
  ['Incisional biopsy', 'Taking a small piece of the area to examine under the microscope', 'أخذ جزء صغير من المنطقة لفحصه تحت المجهر'],
  ['Excisional biopsy', 'Removing the whole small area to examine it under the microscope', 'إزالة المنطقة الصغيرة كلها لفحصها تحت المجهر'],
  ['Blood tests', 'Blood tests to look for a cause', 'تحاليل دم للبحث عن السبب'],
  ['None', 'No tests are needed', 'لا حاجة لفحوصات إضافية'],

  // ---- Treatment plan / Management
  ['Topical corticosteroid', 'A steroid gel or rinse applied to the area to calm the inflammation', 'جل أو غسول ستيرويدي يوضع على المنطقة لتهدئة الالتهاب'],
  ['Antifungal therapy', 'Medicine that treats a fungal (yeast) infection', 'دواء لعلاج الالتهاب الفطري'],
  ['Observation', 'Watching the area closely over time to see whether it changes', 'مراقبة المنطقة عن قرب مع الوقت لمعرفة هل تتغير'],
  ['Surgical excision', 'A small operation to remove the affected area', 'عملية صغيرة لإزالة المنطقة المصابة'],
  ['Specialist referral', 'A visit to a specialist for further care', 'تحويل إلى طبيب أخصائي لاستكمال الرعاية'],

  // ---- Treatment steps / Investigation
  ['Photograph lesion', 'Taking a photo of the area to compare any change over time', 'تصوير المنطقة لمقارنة أي تغيّر مع الوقت'],
  ['Swab / culture', 'Taking a gentle swab to find out what is causing the problem', 'أخذ مسحة لطيفة لمعرفة سبب المشكلة'],
  ['Imaging', 'An X-ray or scan to see the area in more detail', 'أشعة أو مسح لرؤية المنطقة بتفصيل أكبر'],

  // ---- Treatment steps / Treatment
  ['Remove irritant', 'Removing or smoothing whatever is irritating the area', 'إزالة أو تنعيم ما يسبب تهيّج المنطقة'],
  ['Topical steroid', 'A steroid gel or rinse applied to the area to calm the inflammation', 'جل أو غسول ستيرويدي يوضع على المنطقة لتهدئة الالتهاب'],
  ['Antifungal', 'Medicine that treats a fungal (yeast) infection', 'دواء لعلاج الالتهاب الفطري'],
  ['Analgesic mouthwash', 'A mouthwash that eases the pain', 'غسول فم يخفف الألم'],
  ['Referral', 'A visit to a specialist for further care', 'تحويل إلى طبيب أخصائي لاستكمال الرعاية'],

  // ---- Treatment steps / Follow-up
  ['Review in 2 weeks', 'A check-up visit in 2 weeks', 'زيارة متابعة بعد أسبوعين'],
  ['Review in 3 months', 'A check-up visit in 3 months', 'زيارة متابعة بعد 3 أشهر'],
  ['Histopathology review', 'Going through the laboratory result together', 'مراجعة نتيجة المختبر معك'],
  ['Long-term surveillance', 'Regular long-term check-ups to keep an eye on the area', 'فحوصات متابعة منتظمة على المدى الطويل لمراقبة المنطقة'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Investigation', 'Tests and checks', 'الفحوص والتحاليل'],
    ['Treatment', 'Treatment', 'العلاج'],
    ['Follow-up', 'Check-up visits', 'زيارات المتابعة'],
  ],
  planRows: [
    ['Working diagnosis', 'What we think it is', 'التشخيص المبدئي'],
    ['Investigation', 'Tests and checks', 'الفحوص والتحاليل'],
    ['Management', 'Your care plan', 'خطة رعايتك'],
  ],
});
