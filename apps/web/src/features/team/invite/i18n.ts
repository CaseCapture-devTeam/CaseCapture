/** The few texts of joining a team case from an invitation (merged into `team.accept.*`). */
export const acceptI18n = {
  en: {
    joined: 'You joined the team.',
    gone: 'That invitation link is no longer valid, or another account already used it. Ask your colleague for a new one.',
    full: 'This team has no room for another colleague.',
    offline: 'You are offline. Open the invitation link again when you are back online.',
    error: 'The invitation could not be accepted. Open the link again to retry.',
  },
  ar: {
    joined: 'انضممت إلى الفريق.',
    gone: 'رابط الدعوة هذا لم يعد صالحًا، أو استخدمه حساب آخر. اطلب من زميلك رابطًا جديدًا.',
    full: 'لا يتسع هذا الفريق لزميل آخر.',
    offline: 'أنت غير متصل بالإنترنت. افتح رابط الدعوة مرة أخرى عند عودة الاتصال.',
    error: 'تعذّر قبول الدعوة. افتح الرابط مرة أخرى للمحاولة.',
  },
} as const;
