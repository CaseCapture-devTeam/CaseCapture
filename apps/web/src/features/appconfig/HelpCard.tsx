import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { LifeBuoy, Mail, MessageCircle } from 'lucide-react';
import { Card, SectionTitle } from '@/ui/primitives';
import { whatsappLink } from '@/features/admin/format';
import { Markdown } from '@/features/legal/markdown';
import { localized, useAppConfig } from './store';

/** Settings → Account → Help: the owner's support contact (WhatsApp, email), help text and the legal pages. */
export function HelpCard() {
  const { t, i18n } = useTranslation();
  const support = useAppConfig((s) => s.config?.support);
  const help = support ? localized(support.helpEn, support.helpAr, i18n.language).trim() : '';
  const linkCls = 'inline-flex min-h-11 items-center gap-2.5 rounded-xl border border-line bg-surface px-4 text-[14px] font-semibold text-ink transition-colors duration-150 hover:border-line-strong hover:bg-surface-2';
  return (
    <Card className="p-4 sm:p-5">
      <SectionTitle title={t('appConfig.helpTitle')} subtitle={t('appConfig.helpSubtitle')} />
      {help && <Markdown source={help} dir={i18n.language === 'ar' ? 'rtl' : 'ltr'} className="mb-4 -mt-2" />}
      <div className="flex flex-wrap gap-2">
        {support?.whatsapp && (
          <a href={whatsappLink(support.whatsapp, t('appConfig.whatsappText'))} target="_blank" rel="noopener noreferrer" className={linkCls}>
            <MessageCircle className="size-[18px] text-ok" aria-hidden />
            {t('appConfig.whatsapp')}
          </a>
        )}
        {support?.email && (
          <a href={`mailto:${support.email}`} className={linkCls}>
            <Mail className="size-[18px] text-ink-3" aria-hidden />
            <span dir="ltr">{support.email}</span>
          </a>
        )}
        {!support?.whatsapp && !support?.email && (
          <p className="flex items-center gap-2 text-[14px] text-ink-3">
            <LifeBuoy className="size-4" aria-hidden />
            {t('appConfig.noContact')}
          </p>
        )}
      </div>
      <p className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[13.5px]">
        <Link to="/legal/terms" className="inline-flex min-h-9 items-center font-semibold text-accent-text hover:underline">
          {t('legal.terms')}
        </Link>
        <Link to="/legal/privacy" className="inline-flex min-h-9 items-center font-semibold text-accent-text hover:underline">
          {t('legal.privacy')}
        </Link>
      </p>
    </Card>
  );
}
