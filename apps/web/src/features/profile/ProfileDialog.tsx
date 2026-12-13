import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { db } from '@/storage/db';
import { metaStore } from '@/storage/metaDb';
import { isSample } from '@/features/sample/flag';
import { api, isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { DriveWelcomeOffer } from '@/features/drive/WelcomeOffer';
import { accountUsesDrive } from '@/features/drive/account';
import { getAccountPref, setAccountPref } from '@/features/prefs/accountPref';
import { subscribeKvPref } from '@/features/prefs/kvPref';
import { PushWelcomeOffer } from '@/features/push/PushWelcomeOffer';
import { usePrefsSettled } from '@/features/prefs/sync';
import { ProfileFields } from './ProfileForm';
import { buildProfileInput, profilePromptKey, profileToForm, shouldAskProfile, validateProfile, type ProfileForm } from './profileLogic';

let answeredThisVisit = false;
const notifyDeferredKey = (userId: string) => `cc.notifyDeferred:${userId}`;

export function resetWelcomeForTests() {
  answeredThisVisit = false;
}

/**
 * A friendly, one-time "tell us about your practice" dialog shown after the first sign-in. Answering or choosing
 * "Not now" is remembered on this device AND on the account (`profilePromptAt`, a synced preference), so it is asked once per dentist, not once
 * per device. It waits until the account's preferences have arrived, so a second device does not ask in the first second.
 * Everything stays editable in Settings → Account.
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
  // The next steps of the welcome, once these questions were answered or skipped: first the offer of phone notifications (it ends at once where it cannot help), then the
  // one-time offer to connect Google Drive (it checks for itself that Drive is available and that nothing else is on screen).
  const [notifyNext, setNotifyNext] = useState(false);
  const [offerNext, setOfferNext] = useState(false);
  const endOffer = useCallback(() => setOfferNext(false), []);
  const userId = user?.id;
  const prefsSettled = usePrefsSettled((s) => s.settled);
  const hasExported = useLiveQuery(async () => {
    const count = await db.cases.filter((c) => !!c.exportedAt && !c.deletedAt && !isSample(c)).count();
    return count > 0;
  }, [], false);

  useEffect(() => {
    if (!userId || !done || !hasExported || answeredThisVisit) return;
    let alive = true;
    void (async () => {
      try {
        const deferred = await metaStore.kvGet<boolean>(notifyDeferredKey(userId));
        if (!deferred || !alive) return;
        await metaStore.kvSet(notifyDeferredKey(userId), false).catch(() => undefined);
        if (alive) setNotifyNext(true);
      } catch {
        // the device's storage is not reachable: the notification question simply waits for a later visit
      }
    })();
    return () => {
      alive = false;
    };
  }, [userId, done, hasExported]);

  // Has this dentist already answered or skipped, on this device (the flag) or on any device (the account preference)? Decided only once the
  // account's preferences have arrived (or the wait ran out). A device that has the flag but whose account has no value writes it once.
  useEffect(() => {
    setDone(undefined);
    if (!userId || !prefsSettled) return;
    let alive = true;
    (async () => {
      const [flag, account] = await Promise.all([
        metaStore.kvGet<boolean>(profilePromptKey(userId)).catch(() => undefined),
        getAccountPref('profilePromptAt').catch(() => undefined),
      ]);
      if (!alive) return;
      if (flag === true && account === undefined) await setAccountPref('profilePromptAt', Date.now()).catch(() => undefined);
      if (alive) setDone(flag === true || account !== undefined);
    })().catch(() => alive && setDone(false));
    // The account's answer can still arrive after the wait ran out (a slow network): if another device has answered, the questions close.
    const stop = subscribeKvPref((k) => {
      if (k !== 'profilePromptAt' && k !== '*') return;
      void getAccountPref('profilePromptAt').then((v) => alive && v !== undefined && setDone(true));
    });
    return () => {
      alive = false;
      stop();
    };
  }, [userId, prefsSettled]);

  // Never on top of the "How it works" story: a new dentist sees the story first, then these questions on Home.
  const path = useLocation().pathname;
  const onStory = path.startsWith('/how-it-works');
  // ... and not on top of the welcome of a case shared with him (a colleague who just joined sees that welcome first: two pop-ups at once on his first screen); the next Home asks.
  const onTeamCase = path.startsWith('/cases/shared/');
  const open = status === 'signedIn' && hasExported && !onStory && !onTeamCase && shouldAskProfile(user, done);

  const remember = useCallback(async () => {
    setDone(true);
    answeredThisVisit = true;
    if (userId) {
      await metaStore.kvSet(notifyDeferredKey(userId), true).catch(() => undefined);
      await metaStore.kvSet(profilePromptKey(userId), true).catch(() => undefined);
    }
    setOfferNext(!accountUsesDrive(user));
    // The account too, so the dentist's next device does not ask again.
    await setAccountPref('profilePromptAt', Date.now()).catch(() => undefined);
  }, [userId, user]);

  // The notifications step is over (turned on, "Not now", or not needed here): an account that already backs up to Google Drive is asked by
  // "Your cases are in your Google Drive" instead, never twice.
  const endNotify = useCallback(() => {
    setNotifyNext(false);
    setOfferNext(!accountUsesDrive(user));
  }, [user]);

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
      {notifyNext && <PushWelcomeOffer onDone={endNotify} />}
      {offerNext && <DriveWelcomeOffer onDone={endOffer} />}
    </>
  );
}
