/** Texts of the device check ("This device": Sync details and the Home banner), English and Arabic, merged into the app's translations as `deviceCheck.*`. */

const en = {
  title: 'This device',
  hint: 'A quick check of this device: will it keep your cases, is there room, can it reach Google Drive and our server. A warning says what to do.',
  run: 'Check again',
  runNetwork: 'Test the connection',
  running: 'Checking…',
  loading: 'Checking this device…',
  protect: 'Ask the browser to protect my cases',
  protectAnswer: { yes: 'The browser agreed to keep your cases.', no: 'The browser did not agree this time. Follow the steps below, then try again in a few days.', unknown: 'This browser could not answer.' },
  status: { ok: 'All good', warn: 'Needs attention', info: 'Good to know' },
  stepsTitle: 'What to do',
  openSettings: 'Open Sync details',
  banner: {
    title: 'Protect the cases on this device',
    action: 'See what to do',
    later: 'Not now',
    close: 'Close',
  },
  label: {
    persistent: 'Saved cases are protected',
    space: 'Room on this device',
    notifications: 'Notifications',
    installed: 'Installed app',
    network: 'Connection',
    storageSpeed: 'Storage speed',
    huawei: 'Huawei / Honor device',
  },
  line: {
    persistent: {
      yes: 'The browser has promised to keep your saved cases, even when the device runs low on space.',
      no: 'The browser has not promised to keep your saved cases. If this device runs short of space it may clear them. Cases already backed up to Google Drive are safe; anything not sent yet could be lost.',
      noAsked: 'We asked the browser to keep your cases and it did not agree yet. It decides by itself, usually after the app is installed or used more. Cases backed up to Google Drive are safe; anything not sent yet could be lost.',
      unknown: 'This browser cannot say whether it will keep your saved cases.',
    },
    space: {
      ok: '{{free}} left for the app ({{used}} used).',
      low: 'Only {{free}} left for the app ({{used}} used). When it is full, new photos cannot be saved.',
      unknown: 'This browser cannot say how much room is left.',
    },
    notifications: {
      on: 'Notifications are on.',
      blocked: 'Notifications are blocked, so you will not hear about team cases, payments and replies.',
      ask: 'Not turned on yet. You can turn them on from the notifications card on Home or in Settings.',
      needsInstall: 'On an iPhone or iPad, notifications work only in the installed app.',
      unsupported: 'This browser cannot show notifications.',
    },
    installed: {
      yes: 'You are using the installed app.',
      no: 'You are using CaseCapture in a browser tab. The installed app opens faster, works offline more reliably and is less likely to have its data cleared.',
      iosTab: 'On an iPhone or iPad, Safari clears the saved data of a website that was not opened for a week. The installed app is not affected.',
      unknown: 'This browser cannot say whether the app is installed.',
    },
    network: {
      ok: 'Our server answered in {{ours}} s and Google Drive in {{google}} s.',
      ours: 'Our server is slow or not reachable from here (our server: {{ours}} s, Google Drive: {{google}} s; a dash means no answer). Updates will be late.',
      google: 'Google Drive is slow or not reachable from here (our server: {{ours}} s, Google Drive: {{google}} s; a dash means no answer). Backups and updates from your other devices will be late.',
      both: 'Both our server and Google Drive are slow or not reachable from here (our server: {{ours}} s, Google Drive: {{google}} s; a dash means no answer). Syncing will be late.',
    },
    storageSpeed: {
      fast: "This device's storage answers quickly.",
      slow: "This device's storage is slow (a picture takes about {{pictureMs}} ms to read), so syncing takes longer than on other devices.",
      stuck: 'Some pictures on this device could not be read.',
    },
    huawei: {
      guide: 'This looks like a Huawei or Honor device. These often have no Google services, which can slow the Google Drive backup and stop notifications. These settings help.',
    },
  },
  steps: {
    persistent: {
      no: [
        'Install CaseCapture as an app: open the browser menu, then tap Install app (or Add to Home screen), and open it from its icon.',
        'Keep Google Drive backup connected, so a copy of every case is always safe.',
        'Tap "Ask the browser to protect my cases" below. Browsers agree more easily to an installed or bookmarked app that you use often.',
      ],
      noAsked: [
        'Install CaseCapture as an app (browser menu, then Install app or Add to Home screen) and open it from its icon.',
        'Add the page to your bookmarks, and turn notifications on: Chrome is more likely to agree for an app you use every day.',
        'Keep Google Drive backup connected, so a copy of every case is always safe, then tap the button below again in a few days.',
      ],
    },
    space: {
      low: [
        'Free up room on the device: delete large videos and apps you do not use.',
        'Keep Google Drive backup connected, so your cases are safe in Drive while you clean up.',
        'Do not clear the data of CaseCapture itself in the browser settings; that would remove cases that are not backed up yet.',
      ],
    },
    notifications: {
      blocked: [
        'Android: tap the lock icon next to the address, then Permissions, then Notifications, then Allow. Or open Settings, Apps, your browser or CaseCapture, Notifications, and turn them on.',
        'iPhone or iPad: open Settings, Notifications, CaseCapture, and turn on Allow notifications.',
        'Computer: click the lock icon next to the address, then set Notifications to Allow.',
      ],
    },
    installed: {
      no: [
        'Android (Chrome, Edge): open the browser menu, then tap Install app or Add to Home screen.',
        'Computer: click the install icon at the right end of the address bar.',
        'Open CaseCapture from its new icon from now on.',
      ],
      iosTab: [
        'Tap the Share button in Safari, then Add to Home Screen.',
        'Open CaseCapture from the new icon on your Home Screen from now on.',
        'Keep Google Drive backup connected, so a copy of every case is always safe.',
      ],
    },
    network: {
      ours: [
        'Check the Wi-Fi or mobile data: open any website.',
        'Try the other network (mobile data instead of Wi-Fi, or the other way round), then tap Test the connection again.',
        'Turn off a VPN or ad blocker for CaseCapture.',
      ],
      google: [
        'Android Private DNS: Settings, Network and internet (or Connections), More connection settings, Private DNS, Private DNS provider hostname, type dns.google, Save.',
        'Try the other network (mobile data instead of Wi-Fi, or the other way round), then tap Test the connection again.',
        'Turn off a VPN or ad blocker for CaseCapture.',
      ],
      both: [
        'Check the Wi-Fi or mobile data: open any website.',
        'Android Private DNS: Settings, Network and internet (or Connections), More connection settings, Private DNS, Private DNS provider hostname, type dns.google, Save.',
        'Try the other network, then tap Test the connection again.',
      ],
    },
    storageSpeed: {
      slow: [
        'Close other apps and tabs, and restart the device.',
        'Keep the installed app open for a few minutes so it can finish syncing.',
        'If it stays slow, copy the details with the button at the top of this page and send them to us.',
      ],
      stuck: [
        'Restart the device and open CaseCapture again.',
        'Open the case that shows the problem and let it finish loading.',
        'If it stays, copy the details with the button at the top of this page and send them to us.',
      ],
    },
    huawei: {
      guide: [
        'Use the installed app: open the browser menu, tap Install app (or Add to Home screen), and open CaseCapture from its icon.',
        'Battery: Settings, Battery, App launch, CaseCapture (or your browser), switch to Manage manually, and allow Auto-launch, Secondary launch and Run in background.',
        'Private DNS: Settings, More connections, Private DNS, type dns.google, Save.',
        'If Google sign-in keeps asking, make sure Google services (or microG) work on this device.',
      ],
    },
  },
};

const ar = {
  title: 'هذا الجهاز',
  hint: 'فحص سريع لهذا الجهاز: هل سيحتفظ بحالاتك، وهل توجد مساحة، وهل يصل إلى جوجل درايف وإلى خادمنا. وإذا ظهر تحذير نقول لك ماذا تفعل.',
  run: 'افحص مرة أخرى',
  runNetwork: 'اختبر الاتصال',
  running: 'جارٍ الفحص…',
  loading: 'جارٍ فحص هذا الجهاز…',
  protect: 'اطلب من المتصفح حماية حالاتي',
  protectAnswer: { yes: 'وافق المتصفح على الاحتفاظ بحالاتك.', no: 'لم يوافق المتصفح هذه المرة. اتبع الخطوات أدناه ثم حاول بعد أيام.', unknown: 'تعذّر على هذا المتصفح الإجابة.' },
  status: { ok: 'كل شيء بخير', warn: 'يحتاج انتباهًا', info: 'للعلم' },
  stepsTitle: 'ماذا تفعل',
  openSettings: 'افتح تفاصيل المزامنة',
  banner: {
    title: 'احمِ الحالات على هذا الجهاز',
    action: 'اعرف ماذا تفعل',
    later: 'ليس الآن',
    close: 'إغلاق',
  },
  label: {
    persistent: 'حماية الحالات المحفوظة',
    space: 'المساحة على هذا الجهاز',
    notifications: 'الإشعارات',
    installed: 'التطبيق المثبّت',
    network: 'الاتصال',
    storageSpeed: 'سرعة التخزين',
    huawei: 'جهاز هواوي / هونر',
  },
  line: {
    persistent: {
      yes: 'وعد المتصفح بالاحتفاظ بحالاتك المحفوظة حتى لو ضاقت مساحة الجهاز.',
      no: 'لم يعد المتصفح بالاحتفاظ بحالاتك المحفوظة. إذا ضاقت مساحة الجهاز فقد يمسحها. الحالات المحفوظة نسخة منها في جوجل درايف آمنة، أما ما لم يُرسل بعد فقد يضيع.',
      noAsked: 'طلبنا من المتصفح الاحتفاظ بحالاتك ولم يوافق بعد. هو يقرر بنفسه، وغالبًا بعد تثبيت التطبيق أو كثرة استخدامه. الحالات المحفوظة نسخة منها في جوجل درايف آمنة، أما ما لم يُرسل بعد فقد يضيع.',
      unknown: 'لا يستطيع هذا المتصفح أن يقول هل سيحتفظ بحالاتك المحفوظة.',
    },
    space: {
      ok: 'المتبقي للتطبيق {{free}} (المستخدم {{used}}).',
      low: 'المتبقي للتطبيق {{free}} فقط (المستخدم {{used}}). عند امتلائها لن تُحفظ الصور الجديدة.',
      unknown: 'لا يستطيع هذا المتصفح أن يقول كم بقي من المساحة.',
    },
    notifications: {
      on: 'الإشعارات مفعّلة.',
      blocked: 'الإشعارات محظورة، فلن تعرف بحالات الفريق والمدفوعات والردود.',
      ask: 'لم تُفعَّل بعد. يمكنك تفعيلها من بطاقة الإشعارات في الرئيسية أو من الإعدادات.',
      needsInstall: 'في الآيفون والآيباد تعمل الإشعارات داخل التطبيق المثبّت فقط.',
      unsupported: 'هذا المتصفح لا يعرض الإشعارات.',
    },
    installed: {
      yes: 'أنت تستخدم التطبيق المثبّت.',
      no: 'أنت تستخدم CaseCapture في نافذة المتصفح. التطبيق المثبّت يفتح أسرع، ويعمل دون إنترنت بثبات أكبر، وبياناته أقل عرضة للمسح.',
      iosTab: 'في الآيفون والآيباد يمسح سفاري البيانات المحفوظة لموقع لم يُفتح لمدة أسبوع. أما التطبيق المثبّت فلا يتأثر.',
      unknown: 'لا يستطيع هذا المتصفح أن يقول هل التطبيق مثبّت.',
    },
    network: {
      ok: 'ردّ خادمنا خلال {{ours}} ث وجوجل درايف خلال {{google}} ث.',
      ours: 'خادمنا بطيء أو لا يمكن الوصول إليه من هنا (خادمنا: {{ours}} ث، جوجل درايف: {{google}} ث؛ الشرطة تعني لا ردّ). ستتأخر التحديثات.',
      google: 'جوجل درايف بطيء أو لا يمكن الوصول إليه من هنا (خادمنا: {{ours}} ث، جوجل درايف: {{google}} ث؛ الشرطة تعني لا ردّ). سيتأخر النسخ الاحتياطي وتحديثات أجهزتك الأخرى.',
      both: 'خادمنا وجوجل درايف كلاهما بطيء أو لا يمكن الوصول إليه من هنا (خادمنا: {{ours}} ث، جوجل درايف: {{google}} ث؛ الشرطة تعني لا ردّ). ستتأخر المزامنة.',
    },
    storageSpeed: {
      fast: 'تخزين هذا الجهاز يستجيب بسرعة.',
      slow: 'تخزين هذا الجهاز بطيء (قراءة الصورة الواحدة تستغرق نحو {{pictureMs}} م.ث)، فتطول المزامنة عن الأجهزة الأخرى.',
      stuck: 'تعذّرت قراءة بعض الصور على هذا الجهاز.',
    },
    huawei: {
      guide: 'يبدو هذا جهاز هواوي أو هونر. كثير منها بلا خدمات جوجل، وهذا قد يبطّئ النسخ الاحتياطي إلى جوجل درايف ويوقف الإشعارات. هذه الإعدادات تساعد.',
    },
  },
  steps: {
    persistent: {
      no: [
        'ثبّت CaseCapture كتطبيق: افتح قائمة المتصفح ثم اضغط «تثبيت التطبيق» (أو «إضافة إلى الشاشة الرئيسية») وافتحه من أيقونته.',
        'أبقِ النسخ الاحتياطي إلى جوجل درايف متصلًا، لتبقى نسخة من كل حالة في أمان.',
        'اضغط «اطلب من المتصفح حماية حالاتي» أدناه. توافق المتصفحات بسهولة أكبر على تطبيق مثبّت أو محفوظ في المفضلة وتستخدمه كثيرًا.',
      ],
      noAsked: [
        'ثبّت CaseCapture كتطبيق (قائمة المتصفح ثم «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية») وافتحه من أيقونته.',
        'أضف الصفحة إلى المفضلة وفعّل الإشعارات: يوافق كروم أكثر على تطبيق تستخدمه كل يوم.',
        'أبقِ النسخ الاحتياطي إلى جوجل درايف متصلًا، لتبقى نسخة من كل حالة في أمان، ثم اضغط الزر أدناه بعد أيام.',
      ],
    },
    space: {
      low: [
        'أفرغ مساحة على الجهاز: احذف الفيديوهات الكبيرة والتطبيقات التي لا تستخدمها.',
        'أبقِ النسخ الاحتياطي إلى جوجل درايف متصلًا، لتبقى حالاتك في أمان أثناء التنظيف.',
        'لا تمسح بيانات CaseCapture نفسه من إعدادات المتصفح، فهذا يزيل حالات لم تُنسخ بعد.',
      ],
    },
    notifications: {
      blocked: [
        'أندرويد: اضغط أيقونة القفل بجانب العنوان ثم الأذونات ثم الإشعارات ثم سماح. أو افتح الإعدادات ثم التطبيقات ثم المتصفح أو CaseCapture ثم الإشعارات وفعّلها.',
        'آيفون أو آيباد: افتح الإعدادات ثم الإشعارات ثم CaseCapture وفعّل «السماح بالإشعارات».',
        'الكمبيوتر: اضغط أيقونة القفل بجانب العنوان ثم اجعل الإشعارات «سماح».',
      ],
    },
    installed: {
      no: [
        'أندرويد (كروم، إيدج): افتح قائمة المتصفح ثم اضغط «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».',
        'الكمبيوتر: اضغط أيقونة التثبيت في طرف شريط العنوان الأيمن.',
        'افتح CaseCapture من أيقونته الجديدة من الآن فصاعدًا.',
      ],
      iosTab: [
        'اضغط زر المشاركة في سفاري ثم «إضافة إلى الشاشة الرئيسية».',
        'افتح CaseCapture من الأيقونة الجديدة على شاشتك الرئيسية من الآن فصاعدًا.',
        'أبقِ النسخ الاحتياطي إلى جوجل درايف متصلًا، لتبقى نسخة من كل حالة في أمان.',
      ],
    },
    network: {
      ours: [
        'تأكد من الواي فاي أو بيانات الجوال: افتح أي موقع.',
        'جرّب الشبكة الأخرى (بيانات الجوال بدل الواي فاي أو العكس) ثم اضغط «اختبر الاتصال» مرة أخرى.',
        'أوقف الـVPN أو مانع الإعلانات لCaseCapture.',
      ],
      google: [
        'DNS الخاص في أندرويد: الإعدادات، الشبكة والإنترنت (أو الاتصالات)، إعدادات اتصال إضافية، DNS الخاص، اسم مضيف مزوّد DNS الخاص، اكتب dns.google ثم احفظ.',
        'جرّب الشبكة الأخرى (بيانات الجوال بدل الواي فاي أو العكس) ثم اضغط «اختبر الاتصال» مرة أخرى.',
        'أوقف الـVPN أو مانع الإعلانات لCaseCapture.',
      ],
      both: [
        'تأكد من الواي فاي أو بيانات الجوال: افتح أي موقع.',
        'DNS الخاص في أندرويد: الإعدادات، الشبكة والإنترنت (أو الاتصالات)، إعدادات اتصال إضافية، DNS الخاص، اسم مضيف مزوّد DNS الخاص، اكتب dns.google ثم احفظ.',
        'جرّب الشبكة الأخرى ثم اضغط «اختبر الاتصال» مرة أخرى.',
      ],
    },
    storageSpeed: {
      slow: [
        'أغلق التطبيقات والنوافذ الأخرى وأعد تشغيل الجهاز.',
        'أبقِ التطبيق المثبّت مفتوحًا بضع دقائق ليُنهي المزامنة.',
        'إن بقي بطيئًا فانسخ التفاصيل بالزر في أعلى هذه الصفحة وأرسلها إلينا.',
      ],
      stuck: [
        'أعد تشغيل الجهاز وافتح CaseCapture من جديد.',
        'افتح الحالة التي تظهر فيها المشكلة واتركها تكتمل.',
        'إن بقيت المشكلة فانسخ التفاصيل بالزر في أعلى هذه الصفحة وأرسلها إلينا.',
      ],
    },
    huawei: {
      guide: [
        'استخدم التطبيق المثبّت: افتح قائمة المتصفح واضغط «تثبيت التطبيق» (أو «إضافة إلى الشاشة الرئيسية») وافتح CaseCapture من أيقونته.',
        'البطارية: الإعدادات، البطارية، تشغيل التطبيقات، CaseCapture (أو متصفحك)، اختر «إدارة يدوية» وفعّل التشغيل التلقائي والتشغيل الثانوي والعمل في الخلفية.',
        'DNS الخاص: الإعدادات، المزيد من الاتصالات، DNS الخاص، اكتب dns.google ثم احفظ.',
        'إن بقي تسجيل الدخول بجوجل يطلب منك من جديد فتأكد أن خدمات جوجل (أو microG) تعمل على هذا الجهاز.',
      ],
    },
  },
};

export const deviceCheckI18n = { en, ar };
