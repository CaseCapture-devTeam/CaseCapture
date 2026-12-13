import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loading } from '@/ui/Loading';
import { allSpecialties, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { readStoredSignupSpecialty } from '@/features/auth/signupSpecialty';
import { markStorySeen } from '@/features/howItWorks/autoShow';
import i18n from '@/i18n';
import { hasSample } from './recipes';
import { startingSpecialty } from './homeRules';

export function FirstRun() {
  const nav = useNavigate();

  useEffect(() => {
    let live = true;
    if (useSettings.getState().loaded) {
      markStorySeen();
    } else {
      const stop = useSettings.subscribe((s) => {
        if (!s.loaded) return;
        markStorySeen();
        stop();
      });
    }
    const settings = useSettings.getState();
    const offered = allSpecialties()
      .filter((sp) => hasSample(sp.id))
      .map((sp) => sp.id);
    const { id } = startingSpecialty({
      profile: useSession.getState().user?.mainSpecialty ?? null,
      defaultSpecialty: settings.defaultSpecialty,
      recent: settings.recentSpecialties,
      offered,
      chosen: readStoredSignupSpecialty(),
    });
    void import('./install')
      .then((m) => m.openSample(id, i18n.language === 'ar' ? 'ar' : 'en'))
      .then((caseId) => {
        if (live) nav(`/cases/${caseId}/photos`, { replace: true });
      })
      .catch((e: unknown) => {
        console.error('The sample case could not be built', e);
        if (live) nav('/', { replace: true });
      });
    return () => {
      live = false;
    };
  }, [nav]);

  return <Loading full />;
}
