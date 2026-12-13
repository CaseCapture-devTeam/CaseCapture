import { Suspense, lazy } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '@/ui/primitives';
import { CasesTabs } from './CasesTabs';

// The specialty template editor (and the editor tabs it shares with the Owner Console) loads only when this tab is opened.
const TemplatesPage = lazy(() => import('@/features/templates/TemplatesPage'));

/** Cases > My templates: the same header as the case list, the tabs, and the dentist's specialty templates. */
export default function TemplatesTabPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  // A specialty editor has its own Done / back, so the tabs step aside while one is open.
  const editing = !!params.get('specialty');
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <PageHeader title={t('library.title')} subtitle={t('casesTabs.templatesSubtitle')} />
      {!editing && <CasesTabs className="mt-5" />}
      <div className="mt-5">
        <Suspense fallback={<div role="status" aria-busy aria-label={t('common.loading')} className="h-40 animate-pulse rounded-2xl bg-surface-2 motion-reduce:animate-none" />}>
          <TemplatesPage />
        </Suspense>
      </div>
    </div>
  );
}
