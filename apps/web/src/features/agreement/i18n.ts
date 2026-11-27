/**
 * The one-time promise about patients' photos (English and Arabic), merged into the app's translations as `agreement.*`. It is asked once per account: at sign-up, and for an account that
 * signed up before, the first time it shares something with photos. It replaces every per-case "my patient agreed" tick.
 */

const en = {
  /** The sentence beside the box on the sign-up page. */
  signup: 'I will only share a patient’s photos with the patient’s agreement.',
  signupNeeded: 'Tick the box to create your account.',
  /** The one-time question for an account that signed up before this existed. */
  title: 'Before you share patient photos',
  body: 'I will only share a patient’s photos with the patient’s agreement, and I keep that agreement in my own records. This is asked once.',
  confirm: 'I agree',
};

const ar = {
  signup: 'أتعهد بألا أشارك صور أي مريض إلا بموافقته.',
  signupNeeded: 'ضع علامة في المربع لإنشاء حسابك.',
  title: 'قبل مشاركة صور المرضى',
  body: 'أتعهد بألا أشارك صور أي مريض إلا بموافقته، وأن أحتفظ بهذه الموافقة في سجلاتي. يطلب هذا مرة واحدة فقط.',
  confirm: 'أوافق',
};

export const agreementI18n = { en, ar };
