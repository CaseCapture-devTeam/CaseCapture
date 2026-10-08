/**
 * Texts of the colleagues' tooth-chart edits (English and Arabic), merged into `team.charts.*` by `i18n.ts`: the permission in the invite and people dialogs,
 * the colleague's chart screens ("waiting for the lead", the stage line, the limits) and the lead's review ("Approve", "Refuse", the editor's slim bar).
 * Nothing here names a tooth or an option: those words come from the chart itself.
 */

const en = {
  perm: {
    label: 'May edit the tooth charts',
    hint: 'Their additions appear at once marked "waiting"; you approve or refuse them.',
    badge: 'Tooth charts',
    memberLabel: 'Tooth charts',
    memberHint: 'Their additions appear at once marked "waiting"; you approve or refuse them.',
    memberOn: '{{name}} may edit the tooth charts',
  },
};

const ar = {
  perm: {
    label: 'يمكنه تعديل مخططات الأسنان',
    hint: 'تظهر إضافاته فورًا بعلامة «بانتظار الموافقة»، وأنت توافق عليها أو ترفضها.',
    badge: 'مخططات الأسنان',
    memberLabel: 'مخططات الأسنان',
    memberHint: 'تظهر إضافاته فورًا بعلامة «بانتظار الموافقة»، وأنت توافق عليها أو ترفضها.',
    memberOn: '{{name}} يمكنه تعديل مخططات الأسنان',
  },
};

export const chartsI18n = { en, ar };
