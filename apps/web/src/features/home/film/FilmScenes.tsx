/**
 * The scenes of the film that need real parts of the app (the tooth chart, motion): this file is the film's own chunk, fetched after the page has painted.
 * The first beat (the finished result) and the last (the call to action) are drawn by the film's section itself, so they are there without it.
 */
import type { BeatId } from './beats';
import type { SceneProps } from './scenes/common';
import { PhotosScene } from './scenes/PhotosScene';
import { FindingsScene } from './scenes/FindingsScene';
import { PlanScene } from './scenes/PlanScene';
import { FilesScene } from './scenes/FilesScene';
import { PatientScene } from './scenes/PatientScene';

export default function FilmScenes({ beat, ...props }: SceneProps & { beat: BeatId }) {
  switch (beat) {
    case 'photos':
      return <PhotosScene {...props} />;
    case 'findings':
      return <FindingsScene {...props} />;
    case 'plan':
      return <PlanScene {...props} />;
    case 'files':
      return <FilesScene {...props} />;
    case 'patient':
      return <PatientScene {...props} />;
    default:
      return null;
  }
}
