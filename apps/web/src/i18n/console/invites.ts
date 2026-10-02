import { ar6 } from './common';

/** Owner Console: the invites log (Plans & packs > Gifts & invites > Invites). Names and dates only, no patient data. */

const en = {
  title: 'Invites',
  intro: 'Every dentist who signed up with an invite link, who invited them, and what came of it. Read-only. Click a name to open the dentist.',
  colWho: 'Inviter → invited dentist',
  colRegistered: 'Registered',
  colStatus: 'Status',
  colInviterGift: 'Gift to the inviter',
  colInviteeGift: 'Gift to the invited dentist',
  colRewarded: 'Rewarded on',
  invited: 'invited',
  status_waiting: 'Waiting',
  status_rewarded: 'Rewarded',
  status_capped: 'Rewarded, inviter over monthly limit',
  status_stopped: 'Inviter stopped',
  notYet: 'Not yet',
  credits_one: '{{count}} credit',
  credits_other: '{{count}} credits',
  filterStatus: 'Status',
  filterInviter: 'Inviter',
  oneDentist: 'One dentist',
  clearInviter: 'Show invites of every dentist',
  empty: 'No invites yet',
  emptyBody: 'When a dentist signs up with someone’s invite link, it shows up here.',
  emptyFiltered: 'No invites match these filters',
  emptyFilteredBody: 'Clear the filters to see every invite.',
};

const ar = {
  title: 'الدعوات',
  intro: 'كل طبيب سجّل عبر رابط دعوة، ومن دعاه، وما حدث بعد ذلك. للقراءة فقط. اضغط على اسم لفتح صفحة الطبيب.',
  colWho: 'الداعي ← الطبيب المدعو',
  colRegistered: 'تاريخ التسجيل',
  colStatus: 'الحالة',
  colInviterGift: 'هدية الداعي',
  colInviteeGift: 'هدية الطبيب المدعو',
  colRewarded: 'تاريخ المكافأة',
  invited: 'دعا',
  status_waiting: 'بالانتظار',
  status_rewarded: 'تمت المكافأة',
  status_capped: 'تمت المكافأة، الداعي تجاوز الحد الشهري',
  status_stopped: 'الداعي موقوف',
  notYet: 'لم يحدث بعد',
  ...ar6('credits', { zero: '{{count}} رصيد', one: 'رصيد واحد', two: 'رصيدان', few: '{{count}} أرصدة', many: '{{count}} رصيدًا', other: '{{count}} رصيد' }),
  filterStatus: 'الحالة',
  filterInviter: 'الداعي',
  oneDentist: 'طبيب واحد',
  clearInviter: 'عرض دعوات كل الأطباء',
  empty: 'لا دعوات بعد',
  emptyBody: 'عندما يسجّل طبيب عبر رابط دعوة من زميله، يظهر هنا.',
  emptyFiltered: 'لا دعوات تطابق هذه التصفية',
  emptyFilteredBody: 'امسح التصفية لرؤية كل الدعوات.',
};

export const invites = { en, ar };
