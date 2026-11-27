/**
 * Texts of the screen guides (English and Arabic), merged into the app's translations as `guide.*`.
 * A guide's points are `guide.<id>.p1` ... (see `guides.ts`): one short instruction each, verb first, no filler.
 */

const en = {
  /** The visible word on the button. */
  button: 'Guide',
  /** The button's name for a screen reader (and its tooltip): "Guide: Diagnose". */
  buttonLabel: 'Guide: {{name}}',
  sceneLabel: 'Animation: {{name}}',
  sceneFailed: 'The animation could not load. The steps below still apply.',
  watchFull: 'Watch the full story',

  photos: {
    p1: 'Drop, paste or take your photos.',
    p2: 'Check the category each photo lands in.',
    p3: 'Fix a wrong one: change its category or drag it.',
    p4: 'Pick two photos to make a before/after.',
  },
  diagnose: {
    p1: 'Record on the tooth chart or in a tool.',
    p2: 'Read the diagnosis it writes for you.',
    p3: 'Tap a line to correct it.',
    p4: 'Tap the dot to make a point a finding or a problem.',
    p5: 'Star a point to make it key. Important ones come starred.',
  },
  plan: {
    p1: 'Choose a treatment for each problem.',
    p2: 'Check the plan line and step it writes.',
    p3: 'Add a reason to any part (optional).',
    p4: 'Put steps in the order you will do them.',
    p5: 'Expect no tooth plan for problems without a tooth.',
  },
  track: {
    p1: 'Tick a step when it is done.',
    p2: "Watch the mouth, the patient's page and your team follow.",
    p3: 'Hold a step, then drag to reorder it.',
    p4: 'Drop it in another stage to move it.',
  },
  patient: {
    p1: 'Type the name, age and what the patient says.',
    p2: 'Tap "Read details from…" to fill them from an X-ray.',
    p3: 'Add a photo beside the name for the cover slide.',
  },
  notes: {
    p1: 'Write any notes about the case.',
    p2: 'Check how they look on the notes page of your files.',
    p3: 'Leave it empty when you have nothing to add.',
  },
  export: {
    p1: 'Check the slides. Hide the ones you do not need.',
    p2: 'Pick the formats: PowerPoint, PDF, web page or video.',
    p3: 'Pick a style, then tap Generate.',
    p4: 'Save the files or share a link.',
  },
};

const ar: typeof en = {
  button: 'الدليل',
  buttonLabel: 'الدليل: {{name}}',
  sceneLabel: 'عرض متحرك: {{name}}',
  sceneFailed: 'تعذّر تحميل العرض المتحرك. الخطوات أدناه سارية.',
  watchFull: 'شاهد القصة كاملة',

  photos: {
    p1: 'أسقط صورك أو الصقها أو التقطها.',
    p2: 'راجع التصنيف الذي وقعت فيه كل صورة.',
    p3: 'صحّح الخاطئة: غيّر تصنيفها أو اسحبها.',
    p4: 'اختر صورتين لعمل صورة قبل/بعد.',
  },
  diagnose: {
    p1: 'سجّل على مخطط الأسنان أو في أي أداة.',
    p2: 'اقرأ التشخيص الذي يكتبه لك.',
    p3: 'اضغط على سطر لتصحيحه.',
    p4: 'اضغط على النقطة لتجعلها ملاحظة أو مشكلة.',
    p5: 'ضع نجمة على نقطة لتصير نقطة أساسية. المهمّة تأتيك بنجمة.',
  },
  plan: {
    p1: 'اختر علاجًا لكل مشكلة.',
    p2: 'راجع سطر الخطة وخطوتها اللذين يكتبهما.',
    p3: 'أضف سببًا لأي جزء (اختياري).',
    p4: 'رتّب الخطوات بالترتيب الذي ستنفّذه.',
    p5: 'لا تتوقع خطة أسنان لمشكلة بلا سنّ.',
  },
  track: {
    p1: 'علّم الخطوة عند إنجازها.',
    p2: 'شاهد الفم وصفحة المريض وفريقك يتبعونك.',
    p3: 'اضغط مطولًا على الخطوة ثم اسحبها لتغيير ترتيبها.',
    p4: 'اتركها في مرحلة أخرى لنقلها إليها.',
  },
  patient: {
    p1: 'اكتب الاسم والعمر وما يقوله المريض.',
    p2: 'اضغط «قراءة البيانات من…» لتعبئتها من أشعة.',
    p3: 'أضف صورة بجانب الاسم لشريحة الغلاف.',
  },
  notes: {
    p1: 'اكتب أي ملاحظات عن الحالة.',
    p2: 'راجع شكلها في صفحة الملاحظات بملفاتك.',
    p3: 'اتركها فارغة إن لم يكن لديك ما تضيفه.',
  },
  export: {
    p1: 'راجع الشرائح. أخفِ ما لا تحتاجه.',
    p2: 'اختر الصيغ: باوربوينت أو PDF أو صفحة ويب أو فيديو.',
    p3: 'اختر نمطًا ثم اضغط إنشاء.',
    p4: 'احفظ الملفات أو شارك رابطًا.',
  },
};

export const guideI18n = { en, ar };
