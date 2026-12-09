import { useTranslation } from 'react-i18next';
import { Devices, filesState } from '../Devices';
import type { SceneProps } from './common';

/** "The outputs come out as the real things": a real slide on a laptop, a real PDF page, the real web page on a phone, each one coming forward in turn. */
export function FilesScene({ set, t, still, gentle, rtl }: SceneProps) {
  const { t: tr } = useTranslation();
  return <Devices pictures={set.pictures} state={filesState(t, gentle)} words={{ powerpoint: tr('home.film.scene.powerpoint'), pdf: tr('home.film.scene.pdf'), web: tr('home.film.scene.web') }} rtl={rtl} still={still} gentle={gentle} />;
}
