import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { metaStore } from '@/storage/metaDb';
import { api, isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { DriveWelcomeOffer } from '@/features/drive/WelcomeOffer';
import { accountUsesDrive } from '@/features/drive/account';
import { ProfileFields } from './ProfileForm';
import { buildProfileInput, profilePromptKey, profileToForm, shouldAskProfile, validateProfile, type ProfileForm } from './profileLogic';

/**
 * A friendly, one-time "tell us about your practice" dialog shown after the first sign-in. Answering or choosing
 * "Not now" is remembered on this device, so it never nags. Everything stays editable in Settings → Account.
 */
export function ProfileDialog() {
  const { t } = useTranslation();
  const user = useSession((s) => s.user);
  const status = useSession((s) => s.status);
  const setUser = useSession((s) => s.setUser);
  const [done, setDone] = useState<boolean | undefined>(undefined);
  const [form, setForm] = useState<ProfileForm>(profileToForm(null));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // The second step of the welcome: once these questions were answered or skipped, the one-time offer to connect Google Drive
  // may follow (it checks for itself that Drive is available and that nothing else is on screen).
  const [offerNext, setOfferNext] = useState(false);
  const endOffer = useCallback(() => setOfferNext(false), []);
  const userId = user?.id;

  // Has this dentist already answered or skipped on this device?
  useEffect(() => {
    setDone(undefined);
    if (!userId) return;
    let alive = true;
    metaStore.kvGet<boolean>(profilePromptKey(userId)).then(
      (v) => alive && setDone(v === true),
      () => alive && setDone(false),
    );
    return () => {
      alive = false;
    };
  }, [userId]);

  // Never on top of the "How it works" story: a new dentist sees the story first, then these questions on Home.
  const onStory = useLocation().pathname.startsWith('/how-it-works');
  const open = status === 'signedIn' && !onStory && shouldAskProfile(user, done);

  const remember = useCallback(async () => {
    setDone(true);
    // An account that already backs up to Google Drive is asked by "Your cases are in your Google Drive" instead (never twice).
    setOfferNext(!accountUsesDrive(user));
    if (userId) await metaStore.kvSet(profilePromptKey(userId), true).catch(() => undefined);
  }, [userId, user]);

  const skip = () => void remember();

  const save = async () => {
    const problems = validateProfile(form);
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      return;
    }
    const answeredSomething = !!(form.governorate || form.city.trim() || form.mainSpecialty || form.clinicType);
    if (!answeredSomething && !form.marketingOptIn) {
      skip();
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const { user: fresh } = await api.updateProfile(buildProfileInput(form));
      await setUser(fresh);
      await remember();
      toast(t('profile.saved'), { tone: 'ok' });
    } catch (e) {
      setFailed(true);
      if (isApiError(e) && e.code === 'validation_failed') setErrors(e.fields);
    } finally {
      setBusy(false);
    }
  };

  if (!user) return null;
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(o) => !o && !busy && skip()}
        title={
          <span className="inline-flex items-center gap-2">
            <Sparkles className="size-5 text-accent-text" aria-hidden />
            {t('profile.onboardTitle')}
          </span>
        }
        description={t('profile.onboardBody')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={skip}>
              {t('profile.notNow')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <div className="pt-2">
          <ProfileFields form={form} onChange={(p) => setForm((f) => ({ ...f, ...p }))} errors={errors} idPrefix="ob" />
          <p role="alert" className="mt-3 min-h-5 text-[13px] font-medium text-danger">
            {failed ? t('profile.saveFailed') : ''}
          </p>
        </div>
      </Dialog>
      {offerNext && <DriveWelcomeOffer onDone={endOffer} />}
    </>
  );
}
