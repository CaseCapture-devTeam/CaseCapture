export const VOCABULARY = {
  finding: {
    en: 'Finding' as string,
    ar: 'نتيجة' as string,
  },
  findings: {
    en: 'Findings' as string,
    ar: 'النتائج' as string,
  },
  problem: {
    en: 'Problem' as string,
    ar: 'مشكلة' as string,
  },
  problems: {
    en: 'Problems' as string,
    ar: 'المشكلات' as string,
  },
  treatment: {
    en: 'Treatment' as string,
    ar: 'العلاج' as string,
  },
  step: {
    en: 'Step' as string,
    ar: 'خطوة' as string,
  },
  steps: {
    en: 'Steps' as string,
    ar: 'الخطوات' as string,
  },
  important: {
    en: 'Important' as string,
    ar: 'مهم' as string,
  },
} as const;

export type VocabularyKey = keyof typeof VOCABULARY;
export type Language = keyof typeof VOCABULARY.findings;
