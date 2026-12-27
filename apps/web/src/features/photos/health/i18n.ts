/** Texts of picture health (English and Arabic), merged into the app's translations as `photoHealth.*`. */

const en = {
  banner: {
    title: 'This device cannot open your pictures right now',
    body: 'Your cases and pictures are safe. Close CaseCapture completely and open it again. If the pictures are still missing, restart this device.',
    check: 'Check again',
    checking: 'Checking…',
    refreshing: 'Refreshing to bring your pictures back…',
  },
  back: 'Your pictures are back.',
  deleteBlocked: 'Pictures cannot be opened on this device right now, so nothing can be deleted safely. Try again in a moment.',
  undoUnreadable: 'The photo could not be brought back, because pictures cannot be opened on this device right now.',
  undoFailed: 'The photo could not be brought back. Something went wrong.',
  exportBlocked: 'Pictures cannot be opened on this device right now. Nothing was charged. Close CaseCapture and open it again, then export.',
  backupBlocked: 'Pictures cannot be opened on this device right now, so the backup file was not made. Close CaseCapture and open it again, then try again.',
  shareBlocked: 'Pictures cannot be opened on this device right now. Nothing was charged and nothing was shared. Close CaseCapture and open it again, then try again.',
  keptAsIs: 'This device could not prepare some of the photos, so their original files were kept as they are. Check that each one shows correctly.',
  empty: {
    title: 'This photo came in empty',
    body: 'The device that added it saved a blank picture. Add it again from your gallery, then delete this one.',
    short: 'Empty photo',
  },
};

const ar = {
  banner: {
    title: 'لا يستطيع هذا الجهاز فتح صورك الآن',
    body: 'حالاتك وصورك بأمان. أغلق CaseCapture تماما ثم افتحه من جديد. وإن بقيت الصور غائبة، فأعد تشغيل هذا الجهاز.',
    check: 'تحقق مرة أخرى',
    checking: 'جار التحقق…',
    refreshing: 'جار التحديث لإعادة صورك…',
  },
  back: 'عادت صورك.',
  deleteBlocked: 'لا يمكن فتح الصور على هذا الجهاز الآن، لذلك لا يمكن الحذف بأمان. حاول مرة أخرى بعد قليل.',
  undoUnreadable: 'تعذر إرجاع الصورة لأنه لا يمكن فتح الصور على هذا الجهاز الآن.',
  undoFailed: 'تعذر إرجاع الصورة. حدث خطأ ما.',
  exportBlocked: 'لا يمكن فتح الصور على هذا الجهاز الآن. لم يتم خصم أي شيء. أغلق CaseCapture وافتحه من جديد ثم صدر.',
  backupBlocked: 'لا يمكن فتح الصور على هذا الجهاز الآن، لذلك لم ينشأ ملف النسخة الاحتياطية. أغلق CaseCapture وافتحه من جديد ثم حاول مرة أخرى.',
  shareBlocked: 'لا يمكن فتح الصور على هذا الجهاز الآن. لم يتم خصم أي شيء ولم تتم مشاركة أي شيء. أغلق CaseCapture وافتحه من جديد ثم حاول مرة أخرى.',
  keptAsIs: 'تعذر على هذا الجهاز تجهيز بعض الصور، لذلك تم حفظ ملفاتها الأصلية كما هي. تأكد أن كل صورة تظهر بشكل صحيح.',
  empty: {
    title: 'هذه الصورة وصلت فارغة',
    body: 'الجهاز الذي أضافها حفظ صورة فارغة. أضفها مرة أخرى من معرض الصور، ثم احذف هذه.',
    short: 'صورة فارغة',
  },
};

export const photoHealthI18n = { en, ar };
