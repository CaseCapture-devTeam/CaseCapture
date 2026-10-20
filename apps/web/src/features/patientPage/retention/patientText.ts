import type { PatientRhythmGroup } from '@casecapture/shared';
import type { AftercareKind } from './types';
import type { StepKind } from './stepKinds';

/**
 * THE WORDS OF THE PATIENT'S CARDS, in English and Arabic: plain, warm, short, never a scolding. They are written INTO the page (on the dentist's device) like every other word on it, so the page needs
 * nothing from the app. Western digits in Arabic, like the rest of the page. A sentence with `{x}` has the value put in where it stands; `{weeks}` and `{day}` are filled by the patient's phone on the day.
 */

export type CardLang = 'en' | 'ar';

export interface StepWords {
  why: string;
  what: string;
}

export interface AftercareWords {
  /** "tooth removal" in "Care after your tooth removal". */
  name: string;
  /** What to do today / on day 3 / on day 7: short lines. */
  day1: string[];
  day3: string[];
  day7: string[];
  /** The advice for "I have some pain". */
  pain: string;
}

/** The "Share your experience" block of the finished-treatment card: the two public review buttons (a Pro dentist's), starter phrases the patient edits, and the way to tell the doctor privately first. */
export interface ShareWords {
  title: string;
  body: string;
  google: string;
  facebook: string;
  promptsHint: string;
  /** Starter phrases (at most 4) the patient taps to copy; never a ready-made review. */
  prompts: string[];
  copied: string;
  copyFailed: string;
  privateFirst: (doctor: string) => string;
  privateMsg: (doctor: string) => string;
  noPressure: string;
}

export interface RetentionWords {
  today: { kicker: string; title: (time: string | null) => string; with: (doctor: string) => string; doing: string; before: string; late: string; lateSent: string; beforeTip: Record<PatientRhythmGroup, string> };
  next: { kicker: string; why: string; what: string; generic: StepWords; byKind: Record<Exclude<StepKind, 'generic'>, StepWords> };
  visit: {
    kicker: string;
    ask: string;
    yes: string;
    other: string;
    calendar: string;
    confirmed: string;
    pickTitle: string;
    earlier: string;
    later: string;
    otherDay: string;
    send: string;
    sendHint: string;
    /** The message the WhatsApp button opens with, for each choice. */
    msg: { earlier: (date: string) => string; later: (date: string) => string; otherDay: (date: string) => string };
    back: string;
    calTitle: (clinic: string) => string;
    calDesc: string;
  };
  late: { kicker: string; title: string; body: Record<PatientRhythmGroup, string>; book: string; hint: string; booked: string; msg: string };
  care: {
    kicker: (name: string, day: string) => string;
    ask: string;
    fine: string;
    pain: string;
    call: string;
    only: string;
    todayPlease: string;
    fineTitle: string;
    fineBody: string;
    painTitle: string;
    callTitle: string;
    callBody: string;
    callNow: string;
    message: string;
    sent: (doctor: string) => string;
    change: string;
    msgPain: string;
    kinds: Record<AftercareKind, AftercareWords>;
  };
  rate: {
    kicker: string;
    title: string;
    notGood: string;
    veryGood: string;
    star: (n: number) => string;
    goodTitle: string;
    goodBody: string;
    lowTitle: string;
    lowBody: (doctor: string) => string;
    placeholder: string;
    send: string;
    private: string;
    /** The optional few words after a good rating (4 or 5 stars). */
    goodNote: string;
    goodPlaceholder: string;
    goodSend: string;
    /** "The doctor may show my words on their public page, without my name": the patient's own tick (off by default). */
    shareTick: string;
    shareHint: string;
    thanksTitle: string;
    thanksBody: string;
  };
  done: { kicker: string; title: (name: string | null) => string; body: string; before: string; after: string; months: string; visits: string; steps: (done: number, total: number) => string; keep: string; keepBy: Record<PatientRhythmGroup, string>; share: ShareWords; friend: string; friendBody: string; friendMsg: (clinic: string) => string };
  notify: {
    kicker: string;
    title: string;
    body: string;
    yes: string;
    no: string;
    fine: string;
    onTitle: string;
    onBody: string;
    off: string;
    guideTitle: string;
    guideBody: string;
    steps: [string, string, string];
    blockedTitle: string;
    blockedBody: string;
    working: string;
    shareIcon: string;
    addHome: string;
  };
  /** The one line that says a card could not send the answer (the phone is offline). */
  offline: string;
}

const care = (name: string, day1: string[], day3: string[], day7: string[], pain: string): AftercareWords => ({ name, day1, day3, day7, pain });

const EN: RetentionWords = {
  today: {
    kicker: "Today's visit",
    title: (time) => (time ? `Today · ${time}` : 'Today'),
    with: (doctor) => `With ${doctor}`,
    doing: 'What we will do today',
    before: 'Before you come',
    late: 'I am running late',
    lateSent: 'Thank you. The clinic knows you are on your way.',
    beforeTip: {
      ortho: 'Brush your teeth well before you come.',
      endo: 'Eat something and take your usual medicine before you come.',
      implant: 'Brush well and follow the instructions your dentist gave you.',
      perio: 'Brush and clean between your teeth before you come.',
      general: 'Brush your teeth before you come.',
    },
  },
  next: {
    kicker: 'Your next step',
    why: 'Why it matters',
    what: 'What to do',
    generic: { why: 'Every step of your plan builds on the one before it. Doing each one on time keeps your treatment on track.', what: 'Come to your visits, follow your dentist\'s advice, and ask if anything is unclear.' },
    byKind: {
      elastics: { why: 'The small rubber bands pull your top and bottom teeth into a better bite. If they stay in your pocket, the treatment takes longer.', what: 'Wear them all day and all night. Take them off only to eat and to brush. Put on a fresh pair every morning.' },
      wire: { why: 'The wire gently moves your teeth a little at a time. Each new wire is the next small step toward your final smile.', what: 'Brush after every meal and avoid hard or sticky food. Call us if a wire pokes or a bracket comes loose.' },
      bonding: { why: 'The braces are the handles that let us guide each tooth to its place.', what: 'Brush carefully around the brackets, use the small brush we gave you, and avoid hard or sticky food.' },
      debond: { why: 'This is the moment your braces come off and your new smile appears. Your teeth still need protecting afterwards.', what: 'Keep your retainer appointment. Teeth can drift back if the retainer is skipped.' },
      retainer: { why: 'Your teeth want to drift back to where they started. The retainer holds them in their new place.', what: 'Wear it every night as your dentist told you, keep it in its case, and never wrap it in a tissue.' },
      extraction: { why: 'Removing the tooth now protects the teeth and bone around it and prepares the next step of your plan.', what: 'Follow the care instructions, take your medicine as written, and call us if the pain grows after day 3.' },
      implant: { why: 'The implant is a new root for your missing tooth. It needs quiet healing time to join the bone firmly.', what: 'Keep the area clean, eat soft food at first, and do not press on it. Come to every check.' },
      rootcanal: { why: 'Cleaning inside the tooth removes the infection and saves your own tooth, so you can keep chewing with it.', what: 'Avoid chewing hard on that tooth until it is fully restored, and take your medicine as written.' },
      crown: { why: 'A crown or bridge protects the tooth and gives it back its shape, strength and look.', what: 'Brush and clean around it as usual, and avoid very hard or sticky food at first.' },
      filling: { why: 'A filling closes the hole so that decay cannot go deeper and the tooth stays strong.', what: 'Do not chew on it until the numbness is gone, and tell us if the bite feels high.' },
      cleaning: { why: 'A professional cleaning removes the hard deposits that brushing cannot, so your gums can heal.', what: 'Brush twice a day and clean between your teeth every day. Come back on time: it keeps your gums healthy.' },
      impression: { why: 'These records show us exactly where things stand, so the next step fits you perfectly.', what: 'Nothing to prepare. Just come on time and tell us if anything has changed.' },
      graft: { why: 'Adding bone or tissue builds a strong base, so the next step lasts for many years.', what: 'Keep the area clean, avoid pressing on it, and follow the medicine plan.' },
      whitening: { why: 'Whitening brightens your smile. The result lasts longer when you look after it.', what: 'Avoid tea, coffee and smoking for the first two days.' },
      checkup: { why: 'A regular check finds small problems early, when they are simple and cheap to fix.', what: 'Come on time and tell us about anything that bothers you.' },
    },
  },
  visit: {
    kicker: 'Your next visit',
    ask: 'Will you be able to come?',
    yes: 'Yes, I will come',
    other: 'I need another time',
    calendar: 'Add to my calendar',
    confirmed: 'Thank you. The clinic knows you are coming.',
    pickTitle: 'Which time suits you better?',
    earlier: 'Earlier in the day',
    later: 'Later in the day',
    otherDay: 'A different day',
    send: 'Send to the clinic on WhatsApp',
    sendHint: 'The clinic will reply with a new time. Your current time stays until then.',
    msg: {
      earlier: (d) => `Hello, I cannot come at the time of my visit on ${d}. Could I come earlier in the day?`,
      later: (d) => `Hello, I cannot come at the time of my visit on ${d}. Could I come later in the day?`,
      otherDay: (d) => `Hello, I cannot come on ${d}. Could I come on a different day?`,
    },
    back: 'Back',
    calTitle: (clinic) => (clinic ? `Dental visit · ${clinic}` : 'Dental visit'),
    calDesc: 'Your visit at the clinic.',
  },
  late: {
    kicker: 'A friendly note from the clinic',
    title: 'It has been {weeks} weeks since your last visit',
    body: {
      ortho: 'Braces work best when the wire is changed on time. A short visit now keeps your treatment on track and your smile on schedule.',
      endo: 'A root canal is best finished soon, so the tooth is sealed and protected. A short visit keeps it safe.',
      implant: 'Your implant is healing, and the next check keeps it on track. A short visit makes sure all is well.',
      perio: 'Healthy gums need regular care. A short visit keeps them calm and your teeth firm.',
      general: 'A short visit now keeps your treatment on track and your smile healthy.',
    },
    book: 'Book my visit',
    hint: 'Opens WhatsApp with the clinic. Already booked? You can ignore this note.',
    booked: 'I already booked',
    msg: 'Hello, I would like to book my next visit.',
  },
  care: {
    kicker: (name, day) => `Care after your ${name} · Day ${day}`,
    ask: 'How do you feel today?',
    fine: 'I feel fine',
    pain: 'I have some pain',
    call: 'Please call me',
    only: 'Only the clinic sees your answer.',
    todayPlease: 'Today, please',
    fineTitle: 'Wonderful, thank you for telling us',
    fineBody: 'Keep following the care tips. We are here if anything changes.',
    painTitle: 'Thank you for telling us',
    callTitle: 'The clinic will call you today',
    callBody: 'Please keep your phone near you. If it is an emergency, tap below to call now.',
    callNow: 'Call the clinic now',
    message: 'Message the clinic on WhatsApp',
    sent: (doctor) => (doctor ? `Your answer was sent to ${doctor}.` : 'Your answer was sent to the clinic.'),
    change: 'Change my answer',
    msgPain: 'Hello, I have some pain after my treatment and I would like advice.',
    kinds: {
      extraction: care(
        'tooth removal',
        ['Bite gently on the gauze for 30 minutes.', 'Do not rinse or spit hard. Let the blood clot rest.', 'Put a cold pack on your cheek: 10 minutes on, 10 off.', 'Eat soft, cool food. No hot drinks today.'],
        ['Rinse gently with warm salt water after meals.', 'Keep eating soft food and brushing the other teeth.', 'Do not smoke or use a straw.'],
        ['The area should feel much better. Keep it clean.', 'Tell us if the pain grows, the gum swells, or you notice a bad taste.'],
        'Some pain in the first two days is normal. Take the pain medicine your dentist gave you, as written. Pain that grows after day 3, swelling, or a bad taste should be checked.',
      ),
      implant: care(
        'implant surgery',
        ['Bite gently on the gauze for 30 minutes.', 'Put a cold pack on your cheek: 10 minutes on, 10 off.', 'Eat soft, cool food. Do not touch the area with your tongue or fingers.', 'Take your medicine exactly as written.'],
        ['Rinse gently with the mouthwash your dentist gave you.', 'Keep eating soft food and chew on the other side.', 'Do not smoke.'],
        ['Swelling should be going down. Keep the area clean.', 'Tell us about pain that grows, bleeding that does not stop, or a loose cover.'],
        'Some pain and swelling in the first days is normal. Take your medicine as written and use a cold pack. Pain that grows after day 3, heavy bleeding or a bad taste should be checked.',
      ),
      rct: care(
        'root canal treatment',
        ['Do not chew on that tooth until the numbness is gone.', 'Take the pain medicine your dentist gave you, as written.', 'Eat soft food on the other side today.'],
        ['The tooth may feel tender to bite on. That is normal for a few days.', 'Brush and clean around it as usual.'],
        ['Tenderness should be nearly gone.', 'Tell us about swelling, a pimple on the gum, or pain that comes back.'],
        'A little soreness when you bite is normal for a few days. Take your medicine as written. Swelling, a pimple on the gum, or pain that grows should be checked.',
      ),
    },
  },
  rate: {
    kicker: 'After your visit',
    title: 'How was your visit?',
    notGood: 'Not good',
    veryGood: 'Very good',
    star: (n) => `${n} of 5 stars`,
    goodTitle: 'Thank you!',
    goodBody: 'We are glad your visit went well. See you at your next visit.',
    lowTitle: 'Thank you for telling us',
    lowBody: (doctor) => `We are sorry your visit was not what you hoped for. Tell the clinic what happened. Only ${doctor || 'the clinic'} reads this.`,
    placeholder: 'What could we do better?',
    send: 'Send privately',
    private: 'This stays between you and the clinic, unless you tick the box above.',
    goodNote: 'Want to say a few words? It is up to you.',
    goodPlaceholder: 'What did you like?',
    goodSend: 'Send my words',
    shareTick: 'The doctor may show my words on their public page, without my name',
    shareHint: 'Leave this box empty and only the clinic reads your words.',
    thanksTitle: 'Thank you',
    thanksBody: 'The clinic will read your note and learn from it.',
  },
  done: {
    kicker: 'Treatment complete',
    title: (name) => (name ? `Congratulations, ${name}` : 'Congratulations'),
    body: 'Your treatment is finished and your smile is ready. Thank you for trusting us with it.',
    before: 'Before',
    after: 'After',
    months: 'months',
    visits: 'visits',
    steps: (done, total) => `${done} of ${total}`,
    keep: 'To keep your result',
    keepBy: {
      ortho: 'Wear your retainer every night. Come for a check-up in 6 months.',
      endo: 'Have the tooth restored as planned and come for a check-up in 6 months.',
      implant: 'Clean around your implant every day. Come for a check-up in 6 months.',
      perio: 'Keep up your daily cleaning. Come for a check-up in 6 months.',
      general: 'Come for a check-up in 6 months.',
    },
    share: {
      title: 'Share your experience',
      body: 'If you are happy with your treatment, a few words about it help other patients find a dentist they can trust. Say it in your own words.',
      google: 'Review on Google',
      facebook: 'Review on Facebook',
      promptsHint: 'Not sure what to write? Tap a phrase to copy it, then finish it yourself:',
      prompts: ['What I liked most: ', 'The clinic was ', 'My treatment took '],
      copied: 'Copied. Paste it in your review and finish it in your own words.',
      copyFailed: 'Could not copy. You can type your own words.',
      privateFirst: (doctor) => `Something not right? Tell ${doctor || 'the clinic'} privately first`,
      privateMsg: (doctor) => `Hello ${doctor || ''}, I would like to tell you something about my treatment.`.replace('Hello ,', 'Hello,'),
      noPressure: 'Only if you want to. It takes about a minute.',
    },
    friend: 'Send to a friend',
    friendBody: 'Know someone who would love a nicer smile? Send them our clinic page.',
    friendMsg: (clinic) => `I had my dental treatment at ${clinic || 'a wonderful clinic'} and I am very happy with the result. You can message them here:`,
  },
  notify: {
    kicker: 'Stay in touch',
    title: 'Notify me about my treatment',
    body: 'Get a short message on this phone when there is news: a visit reminder, a new step, or a note from your dentist.',
    yes: 'Notify me',
    no: 'Not now',
    fine: 'The message never shows your name or your treatment. You can stop at any time.',
    onTitle: 'Notifications are on',
    onBody: 'We will send a short message when there is news. You can turn it off at any time.',
    off: 'Turn off',
    guideTitle: 'Add this page to your Home Screen first',
    guideBody: 'On iPhone, messages work once this page is on your Home Screen. It takes two steps.',
    steps: ['Tap the Share button at the bottom of Safari.', 'Choose Add to Home Screen, then tap Add.', 'Open the page from your Home Screen and tap Notify me.'],
    blockedTitle: 'Notifications are blocked on this phone',
    blockedBody: 'To get messages, allow notifications for this page in your browser settings, then come back and tap Notify me.',
    working: 'One moment…',
    shareIcon: 'Share',
    addHome: 'Add to Home Screen',
  },
  offline: 'Could not send. Check your internet and try again.',
};

const AR: RetentionWords = {
  today: {
    kicker: 'زيارة اليوم',
    title: (time) => (time ? `اليوم · ${time}` : 'اليوم'),
    with: (doctor) => `مع ${doctor}`,
    doing: 'ما سنفعله اليوم',
    before: 'قبل أن تأتي',
    late: 'سأتأخر قليلًا',
    lateSent: 'شكرًا لك. العيادة تعلم أنك في الطريق.',
    beforeTip: {
      ortho: 'نظّف أسنانك جيدًا قبل أن تأتي.',
      endo: 'تناول شيئًا خفيفًا وخذ دواءك المعتاد قبل أن تأتي.',
      implant: 'نظّف أسنانك جيدًا واتبع تعليمات طبيبك.',
      perio: 'نظّف أسنانك وما بينها قبل أن تأتي.',
      general: 'نظّف أسنانك قبل أن تأتي.',
    },
  },
  next: {
    kicker: 'خطوتك القادمة',
    why: 'لماذا هي مهمة',
    what: 'ما عليك فعله',
    generic: { why: 'كل خطوة في خطتك تبني على التي قبلها. إنجاز كل خطوة في موعدها يُبقي علاجك على الطريق الصحيح.', what: 'احضر مواعيدك، واتبع نصائح طبيبك، واسأل إن كان أي شيء غير واضح.' },
    byKind: {
      elastics: { why: 'الأربطة المطاطية الصغيرة تسحب أسنانك العلوية والسفلية نحو إطباق أفضل. وإذا بقيت في الجيب يطول العلاج.', what: 'ضعها طوال اليوم والليل، وأزلها فقط للأكل وتنظيف الأسنان. بدّل الزوج بآخر جديد كل صباح.' },
      wire: { why: 'يحرّك السلك أسنانك بلطف قليلًا قليلًا. وكل سلك جديد هو الخطوة الصغيرة التالية نحو ابتسامتك النهائية.', what: 'نظّف أسنانك بعد كل وجبة وتجنّب الطعام القاسي أو اللزج. اتصل بنا إن وخز السلك أو انفك أحد الأزرار.' },
      bonding: { why: 'التقويم هو المقبض الذي يسمح لنا بتوجيه كل سنّ إلى مكانه.', what: 'نظّف بعناية حول الأزرار بالفرشاة الصغيرة التي أعطيناك إياها، وتجنّب الطعام القاسي أو اللزج.' },
      debond: { why: 'هذه هي اللحظة التي يُزال فيها التقويم وتظهر ابتسامتك الجديدة. ولا تزال أسنانك بحاجة إلى حماية بعد ذلك.', what: 'لا تفوّت موعد المثبّت. قد تعود الأسنان إلى مكانها القديم إن أُهمل المثبّت.' },
      retainer: { why: 'أسنانك تحاول العودة إلى مكانها الأول. والمثبّت يُبقيها في مكانها الجديد.', what: 'ارتدِه كل ليلة كما أوصاك طبيبك، واحفظه في علبته، ولا تلفّه في منديل أبدًا.' },
      extraction: { why: 'خلع السنّ الآن يحمي الأسنان والعظم حوله ويجهّز الخطوة التالية من خطتك.', what: 'اتبع تعليمات العناية، وخذ دواءك كما هو مكتوب، واتصل بنا إن زاد الألم بعد اليوم الثالث.' },
      implant: { why: 'الزرعة جذر جديد للسنّ المفقود. وتحتاج إلى هدوء لتلتحم بالعظم التحامًا قويًا.', what: 'حافظ على نظافة المنطقة، وتناول طعامًا ليّنًا في البداية، ولا تضغط عليها. احضر كل المتابعات.' },
      rootcanal: { why: 'تنظيف داخل السنّ يزيل العدوى وينقذ سنّك الطبيعي لتستمر في المضغ به.', what: 'تجنّب المضغ بقوة على هذا السنّ حتى يكتمل ترميمه، وخذ دواءك كما هو مكتوب.' },
      crown: { why: 'التاج أو الجسر يحمي السنّ ويعيد له شكله وقوته ومظهره.', what: 'نظّف حوله كالمعتاد، وتجنّب الطعام القاسي جدًا أو اللزج في البداية.' },
      filling: { why: 'الحشو يغلق الحفرة حتى لا يتعمق التسوس ويبقى السنّ قويًا.', what: 'لا تمضغ عليه حتى يزول التنميل، وأخبرنا إن كان الإطباق عاليًا.' },
      cleaning: { why: 'التنظيف المتخصص يزيل الترسبات الصلبة التي لا تزيلها الفرشاة، فتتعافى لثتك.', what: 'نظّف أسنانك مرتين يوميًا وما بينها كل يوم، وعُد في موعدك لتبقى لثتك صحية.' },
      impression: { why: 'هذه السجلات تُظهر لنا حالتك بدقة، فتناسبك الخطوة التالية تمامًا.', what: 'لا شيء تحضّره. فقط احضر في موعدك وأخبرنا إن تغيّر أي شيء.' },
      graft: { why: 'إضافة العظم أو النسيج تبني قاعدة قوية، فتدوم الخطوة التالية سنوات طويلة.', what: 'حافظ على نظافة المنطقة، ولا تضغط عليها، واتبع خطة الدواء.' },
      whitening: { why: 'التبييض يجعل ابتسامتك أكثر إشراقًا. ويدوم الأثر أطول حين تعتني به.', what: 'تجنّب الشاي والقهوة والتدخين في اليومين الأولين.' },
      checkup: { why: 'الفحص المنتظم يكشف المشكلات الصغيرة مبكرًا، حين يكون علاجها بسيطًا وقليل التكلفة.', what: 'احضر في موعدك وأخبرنا بأي شيء يزعجك.' },
    },
  },
  visit: {
    kicker: 'زيارتك القادمة',
    ask: 'هل ستتمكن من الحضور؟',
    yes: 'نعم، سأحضر',
    other: 'أحتاج إلى موعد آخر',
    calendar: 'أضِف إلى التقويم',
    confirmed: 'شكرًا لك. العيادة تعلم أنك قادم.',
    pickTitle: 'أي وقت يناسبك أكثر؟',
    earlier: 'في وقت أبكر من اليوم',
    later: 'في وقت لاحق من اليوم',
    otherDay: 'يوم آخر',
    send: 'أرسل إلى العيادة على واتساب',
    sendHint: 'ستردّ العيادة بموعد جديد. وموعدك الحالي يبقى حتى ذلك الحين.',
    msg: {
      earlier: (d) => `مرحبًا، لا أستطيع الحضور في وقت زيارتي يوم ${d}. هل يمكنني الحضور أبكر في اليوم؟`,
      later: (d) => `مرحبًا، لا أستطيع الحضور في وقت زيارتي يوم ${d}. هل يمكنني الحضور في وقت لاحق من اليوم؟`,
      otherDay: (d) => `مرحبًا، لا أستطيع الحضور يوم ${d}. هل يمكنني الحضور في يوم آخر؟`,
    },
    back: 'رجوع',
    calTitle: (clinic) => (clinic ? `زيارة الأسنان · ${clinic}` : 'زيارة الأسنان'),
    calDesc: 'زيارتك في العيادة.',
  },
  late: {
    kicker: 'رسالة ودّية من العيادة',
    title: 'مرّت {weeks} أسابيع منذ زيارتك الأخيرة',
    body: {
      ortho: 'يعمل التقويم بأفضل شكل حين يُغيَّر السلك في وقته. زيارة قصيرة الآن تُبقي علاجك على الطريق وابتسامتك في موعدها.',
      endo: 'الأفضل إنهاء علاج العصب قريبًا ليُغلق السنّ ويُحمى. وزيارة قصيرة تُبقيه بأمان.',
      implant: 'زرعتك في مرحلة الالتئام، والمتابعة التالية تُبقيها على الطريق. زيارة قصيرة تطمئنك أن كل شيء بخير.',
      perio: 'اللثة السليمة تحتاج إلى عناية منتظمة. وزيارة قصيرة تُبقيها هادئة وأسنانك ثابتة.',
      general: 'زيارة قصيرة الآن تُبقي علاجك على الطريق وابتسامتك صحية.',
    },
    book: 'احجز زيارتي',
    hint: 'يفتح واتساب مع العيادة. هل حجزت بالفعل؟ يمكنك تجاهل هذه الرسالة.',
    booked: 'لقد حجزت بالفعل',
    msg: 'مرحبًا، أودّ حجز زيارتي القادمة.',
  },
  care: {
    kicker: (name, day) => `العناية بعد ${name} · اليوم ${day}`,
    ask: 'كيف تشعر اليوم؟',
    fine: 'أشعر بخير',
    pain: 'أشعر ببعض الألم',
    call: 'اتصلوا بي من فضلكم',
    only: 'العيادة وحدها ترى إجابتك.',
    todayPlease: 'اليوم، من فضلك',
    fineTitle: 'رائع، شكرًا لأنك أخبرتنا',
    fineBody: 'استمر في نصائح العناية. نحن هنا إن تغيّر أي شيء.',
    painTitle: 'شكرًا لأنك أخبرتنا',
    callTitle: 'ستتصل بك العيادة اليوم',
    callBody: 'أبقِ هاتفك قريبًا منك. وإن كانت حالة طارئة فاضغط أدناه للاتصال الآن.',
    callNow: 'اتصل بالعيادة الآن',
    message: 'راسل العيادة على واتساب',
    sent: (doctor) => (doctor ? `أُرسلت إجابتك إلى ${doctor}.` : 'أُرسلت إجابتك إلى العيادة.'),
    change: 'غيّر إجابتي',
    msgPain: 'مرحبًا، أشعر ببعض الألم بعد علاجي وأرجو النصيحة.',
    kinds: {
      extraction: care(
        'خلع السنّ',
        ['عضّ برفق على الشاش لمدة 30 دقيقة.', 'لا تتمضمض ولا تبصق بقوة. دع الجلطة الدموية تستقر.', 'ضع كمادة باردة على خدّك: 10 دقائق ثم 10 راحة.', 'تناول طعامًا ليّنًا وباردًا. لا مشروبات ساخنة اليوم.'],
        ['تمضمض برفق بماء دافئ وملح بعد الوجبات.', 'استمر في الطعام الليّن ونظّف باقي الأسنان.', 'لا تدخّن ولا تستعمل الشفاطة.'],
        ['يجب أن تشعر بتحسن كبير. حافظ على نظافة المنطقة.', 'أخبرنا إن زاد الألم أو تورمت اللثة أو شعرت بطعم سيئ.'],
        'بعض الألم في أول يومين أمر طبيعي. خذ مسكّن الألم الذي أعطاك إياه طبيبك كما هو مكتوب. وإذا زاد الألم بعد اليوم الثالث أو ظهر تورّم أو طعم سيئ فيجب فحصه.',
      ),
      implant: care(
        'جراحة الزرعة',
        ['عضّ برفق على الشاش لمدة 30 دقيقة.', 'ضع كمادة باردة على خدّك: 10 دقائق ثم 10 راحة.', 'تناول طعامًا ليّنًا وباردًا، ولا تلمس المنطقة بلسانك أو أصابعك.', 'خذ دواءك تمامًا كما هو مكتوب.'],
        ['تمضمض برفق بالغسول الذي أعطاك إياه طبيبك.', 'استمر في الطعام الليّن وامضغ على الجهة الأخرى.', 'لا تدخّن.'],
        ['يجب أن يقلّ التورّم. حافظ على نظافة المنطقة.', 'أخبرنا إن زاد الألم أو لم يتوقف النزف أو انفك الغطاء.'],
        'بعض الألم والتورّم في الأيام الأولى أمر طبيعي. خذ دواءك كما هو مكتوب واستعمل الكمادة الباردة. وإذا زاد الألم بعد اليوم الثالث أو كان النزف شديدًا أو ظهر طعم سيئ فيجب فحصه.',
      ),
      rct: care(
        'علاج العصب',
        ['لا تمضغ على هذا السنّ حتى يزول التنميل.', 'خذ مسكّن الألم الذي أعطاك إياه طبيبك كما هو مكتوب.', 'تناول طعامًا ليّنًا على الجهة الأخرى اليوم.'],
        ['قد يكون السنّ حسّاسًا عند العضّ. وهذا طبيعي لبضعة أيام.', 'نظّف حوله كالمعتاد.'],
        ['يجب أن تكاد الحساسية تزول.', 'أخبرنا إن ظهر تورّم أو حبّة على اللثة أو عاد الألم.'],
        'قليل من الألم عند العضّ أمر طبيعي لبضعة أيام. خذ دواءك كما هو مكتوب. وإذا ظهر تورّم أو حبّة على اللثة أو زاد الألم فيجب فحصه.',
      ),
    },
  },
  rate: {
    kicker: 'بعد زيارتك',
    title: 'كيف كانت زيارتك؟',
    notGood: 'ليست جيدة',
    veryGood: 'ممتازة',
    star: (n) => `${n} من 5 نجوم`,
    goodTitle: 'شكرًا لك!',
    goodBody: 'يسعدنا أن زيارتك كانت جيدة. نراك في زيارتك القادمة.',
    lowTitle: 'شكرًا لأنك أخبرتنا',
    lowBody: (doctor) => `نأسف لأن زيارتك لم تكن كما تمنّيت. أخبر العيادة بما حدث. ${doctor || 'العيادة'} وحده من يقرأ هذا.`,
    placeholder: 'ماذا يمكننا أن نفعل بشكل أفضل؟',
    send: 'أرسل بسرّية',
    private: 'يبقى هذا بينك وبين العيادة، إلا إذا وضعت علامة في المربع أعلاه.',
    goodNote: 'هل تريد أن تكتب بعض الكلمات؟ الأمر لك.',
    goodPlaceholder: 'ما الذي أعجبك؟',
    goodSend: 'أرسل كلماتي',
    shareTick: 'يمكن للطبيب عرض كلماتي في صفحته العامة دون ذكر اسمي',
    shareHint: 'اترك المربع فارغًا وستقرأ العيادة كلماتك وحدها.',
    thanksTitle: 'شكرًا لك',
    thanksBody: 'ستقرأ العيادة ملاحظتك وتتعلم منها.',
  },
  done: {
    kicker: 'اكتمل العلاج',
    title: (name) => (name ? `مبروك يا ${name}` : 'مبروك'),
    body: 'انتهى علاجك وابتسامتك جاهزة. شكرًا لأنك وثقت بنا.',
    before: 'قبل',
    after: 'بعد',
    months: 'شهرًا',
    visits: 'زيارة',
    steps: (done, total) => `${done} من ${total}`,
    keep: 'للحفاظ على النتيجة',
    keepBy: {
      ortho: 'ارتدِ المثبّت كل ليلة. وعُد للفحص بعد 6 أشهر.',
      endo: 'رمّم السنّ كما هو مخطط وعُد للفحص بعد 6 أشهر.',
      implant: 'نظّف حول زرعتك كل يوم. وعُد للفحص بعد 6 أشهر.',
      perio: 'واصل التنظيف اليومي. وعُد للفحص بعد 6 أشهر.',
      general: 'عُد للفحص بعد 6 أشهر.',
    },
    share: {
      title: 'شاركنا تجربتك',
      body: 'إن كنت راضيًا عن علاجك، فكلمات قليلة منك تساعد مرضى آخرين على إيجاد طبيب يثقون به. اكتبها بكلماتك أنت.',
      google: 'قيّمنا على Google',
      facebook: 'قيّمنا على Facebook',
      promptsHint: 'لا تعرف ماذا تكتب؟ اضغط على عبارة لنسخها ثم أكملها بنفسك:',
      prompts: ['أكثر ما أعجبني: ', 'كانت العيادة ', 'استغرق علاجي '],
      copied: 'تم النسخ. الصقها في تقييمك وأكملها بكلماتك.',
      copyFailed: 'تعذّر النسخ. يمكنك كتابة كلماتك بنفسك.',
      privateFirst: (doctor) => `هناك شيء غير مناسب؟ أخبر ${doctor || 'العيادة'} بسرّية أولًا`,
      privateMsg: (doctor) => `مرحبًا ${doctor || ''}، أودّ أن أخبرك بشيء عن علاجي.`.replace('مرحبًا ،', 'مرحبًا،'),
      noPressure: 'فقط إن أردت. تستغرق نحو دقيقة.',
    },
    friend: 'أرسل إلى صديق',
    friendBody: 'هل تعرف من يتمنى ابتسامة أجمل؟ أرسل له صفحة عيادتنا.',
    friendMsg: (clinic) => `أجريت علاج أسناني في ${clinic || 'عيادة رائعة'} وأنا سعيد جدًا بالنتيجة. يمكنك مراسلتهم هنا:`,
  },
  notify: {
    kicker: 'ابقَ على تواصل',
    title: 'أبلغني عن علاجي',
    body: 'احصل على رسالة قصيرة على هذا الهاتف حين يكون هناك جديد: تذكير بزيارة، أو خطوة جديدة، أو رسالة من طبيبك.',
    yes: 'أبلغني',
    no: 'ليس الآن',
    fine: 'لا تُظهر الرسالة اسمك ولا علاجك أبدًا. ويمكنك الإيقاف في أي وقت.',
    onTitle: 'الإشعارات مفعّلة',
    onBody: 'سنرسل رسالة قصيرة حين يكون هناك جديد. ويمكنك إيقافها في أي وقت.',
    off: 'إيقاف',
    guideTitle: 'أضِف هذه الصفحة إلى الشاشة الرئيسية أولًا',
    guideBody: 'على الآيفون تعمل الرسائل بعد أن تصبح هذه الصفحة على شاشتك الرئيسية. وهذا يستغرق خطوتين.',
    steps: ['اضغط على زر المشاركة أسفل Safari.', 'اختر «إضافة إلى الشاشة الرئيسية» ثم اضغط «إضافة».', 'افتح الصفحة من شاشتك الرئيسية واضغط «أبلغني».'],
    blockedTitle: 'الإشعارات محظورة على هذا الهاتف',
    blockedBody: 'للحصول على الرسائل، اسمح بالإشعارات لهذه الصفحة من إعدادات المتصفح، ثم عُد واضغط «أبلغني».',
    working: 'لحظة…',
    shareIcon: 'مشاركة',
    addHome: 'إضافة إلى الشاشة الرئيسية',
  },
  offline: 'تعذّر الإرسال. تحقق من الإنترنت وحاول مرة أخرى.',
};

export const retentionWords = (lang: CardLang): RetentionWords => (lang === 'ar' ? AR : EN);
