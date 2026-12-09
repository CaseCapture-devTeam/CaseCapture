/** How the Track chapter lists the steps, remembered per device: under their stage (as it always was) or under the problem each one is for. */
export type StepsView = 'stage' | 'problem';

const KEY = 'cc.stepsView';

export function readStepsView(): StepsView {
  try {
    return localStorage.getItem(KEY) === 'problem' ? 'problem' : 'stage';
  } catch {
    return 'stage'; // no storage (a private window): the usual view
  }
}

export function saveStepsView(v: StepsView): void {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* the choice just does not outlive this screen */
  }
}
