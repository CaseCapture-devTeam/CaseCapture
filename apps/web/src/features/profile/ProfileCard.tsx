import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, SectionTitle } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { api, isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { ProfileFields } from './ProfileForm';
import { buildProfileInput, profileToForm, validateProfile, type ProfileForm } from './profileLogic';

/** Settings → Account: the "about your practice" answers, editable any time. */
export function ProfileCard() {
  const { t } = useTranslation();
  const user = useSession((s) => s.user);
  const online = useSession((s) => s.online);
  const setUser = useSession((s) => s.setUser);
  const [form, setForm] = useState<ProfileForm>(profileToForm(user));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const saved = JSON.stringify(profileToForm(user));
  const dirty = JSON.stringify(form) !== saved;

  // Follow the account when it changes underneath us (e.g. the server's copy arrives after a refresh).
  useEffect(() => {
    setForm(profileToForm(user));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);

  if (!user) return null;

  const save = async () => {
    const problems = validateProfile(form, true);
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const { user: fresh } = await api.updateProfile(buildProfileInput(form, true));
      await setUser(fresh);
      toast(t('profile.saved'), { tone: 'ok' });
    } catch (e) {
      if (isApiError(e) && e.code === 'validation_failed') setErrors(e.fields);
      toast(isApiError(e) && e.code === 'offline' ? t('auth.errors.offline') : t('profile.saveFailed'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-4 sm:p-5">
      <SectionTitle title={t('profile.cardTitle')} subtitle={t('profile.cardSubtitle')} />
      <div className="max-w-xl">
        <ProfileFields form={form} onChange={(p) => setForm((f) => ({ ...f, ...p }))} errors={errors} idPrefix="ac" />
        <div className="mt-5 flex items-center gap-3">
          <Button variant="primary" loading={busy} disabled={!dirty || !online} onClick={() => void save()}>
            {t('common.save')}
          </Button>
          {!online && <span className="text-[13px] text-ink-3">{t('profile.needsInternet')}</span>}
        </div>
      </div>
    </Card>
  );
}
