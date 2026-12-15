/** Texts of the photo sorter ("Not sorted yet" group, the switch in Settings > Data > Privacy), merged into the app's translations as `sorter.*`. */

const en = {
  unsorted: {
    title: 'Not sorted yet',
    titleHint: 'tap to choose',
    hint: 'The sorter was not sure about these. Tap a category for each photo; it learns from what you choose.',
    allThese: 'All these are…',
    guess: 'Best guess',
    chipFor: 'Put {{name}} in {{cat}}',
    chosen: 'Thanks. “{{cat}}” chosen; the sorter learns from it.',
    chooseLabel: 'Where does this photo go?',
    group: 'Photos the sorter was not sure about',
  },
  notice: {
    title: 'Photo sorting help',
    canvas: 'This browser is hiding picture details, so I could not sort these automatically. Allow this site in the browser’s privacy shield, or sort them with one tap.',
    engine: 'The photo sorter could not start in this browser, so I could not sort these automatically. Check your connection and try again, or sort them with one tap.',
    action: 'Sort these photos',
    working: 'Looking at the photos…',
    done_one: 'One photo sorted.',
    done_other: '{{count}} photos sorted.',
    none: 'Still could not sort them automatically. Choose a category for each one below.',
  },
  privacy: {
    title: 'Photo sorting',
    switchLabel: 'Help improve photo sorting',
    hint: 'When you choose where a photo goes, or export a case whose photos you left where the sorter put them, the app can send a short numeric fingerprint of the photo, a few numbers about its colours and shape and whether a face was found (never where), its kind (for example “face” or “X-ray”) and your specialty, so the sorter gets better for every dentist.',
    never: 'Never the photo, its file name, a patient’s name, a case or any text. These numbers cannot be turned back into a picture, and they are removed with your account.',
    off: 'It is off: nothing is sent. The sorter still learns from you on your own devices.',
    on: 'It is on. You can turn it off any time.',
  },
};

const ar = {
  unsorted: {
    title: 'لم تصنف بعد',
    titleHint: 'اضغط للاختيار',
    hint: 'لم يكن المصنف متأكدا من هذه الصور. اضغط على تصنيف لكل صورة؛ وهو يتعلم مما تختاره.',
    allThese: 'كل هذه الصور هي…',
    guess: 'أقرب تخمين',
    chipFor: 'وضع {{name}} في {{cat}}',
    chosen: 'شكرا. تم اختيار «{{cat}}» ويتعلم المصنف منه.',
    chooseLabel: 'أين تذهب هذه الصورة؟',
    group: 'صور لم يتأكد المصنف منها',
  },
  notice: {
    title: 'مساعدة ترتيب الصور',
    canvas: 'هذا المتصفح يخفي تفاصيل الصور، فلم أستطع ترتيب هذه الصور تلقائيًا. اسمح لهذا الموقع في درع الخصوصية بالمتصفح، أو رتّبها بلمسة واحدة.',
    engine: 'تعذّر تشغيل مُصنِّف الصور في هذا المتصفح، فلم أستطع ترتيب هذه الصور تلقائيًا. تحقق من الاتصال وحاول مرة أخرى، أو رتّبها بلمسة واحدة.',
    action: 'رتّب هذه الصور',
    working: 'أنظر في الصور…',
    done_zero: 'لم تُرتَّب أي صورة.',
    done_one: 'تم ترتيب صورة واحدة.',
    done_two: 'تم ترتيب صورتين.',
    done_few: 'تم ترتيب {{count}} صور.',
    done_many: 'تم ترتيب {{count}} صورة.',
    done_other: 'تم ترتيب {{count}} صورة.',
    none: 'تعذّر ترتيبها تلقائيًا بعد. اختر تصنيفًا لكل صورة أدناه.',
  },
  privacy: {
    title: 'ترتيب الصور',
    switchLabel: 'ساعد في تحسين ترتيب الصور',
    hint: 'عندما تختار مكان صورة، أو تصدر حالة تركت صورها حيث رتبها التطبيق، يمكن للتطبيق إرسال بصمة رقمية قصيرة للصورة وبعض الأرقام عن ألوانها وشكلها وهل ظهر فيها وجه (دون مكانه أبدا)، ونوعها (مثل «وجه» أو «أشعة») وتخصصك، ليتحسن المصنف لدى كل الأطباء.',
    never: 'لا ترسل الصورة ولا اسم ملفها ولا اسم مريض ولا حالة ولا أي نص. ولا يمكن تحويل هذه الأرقام إلى صورة، وتحذف مع حسابك.',
    off: 'الخيار متوقف: لا يرسل شيء. ويظل المصنف يتعلم منك على أجهزتك أنت.',
    on: 'الخيار مفعل. يمكنك إيقافه في أي وقت.',
  },
};

export const sorterI18n = { en, ar };
