/**
 * ROUND 26 PROTOTYPE (never merged): the story of ONE made-up case video, shared by the two ways of making it
 * (on the dentist's device with a canvas, and "the server way" with a scripted page + ffmpeg).
 * Everything is made up: the clinic, the doctor and the drawn pictures of the cosmetic sample case. There is no patient name anywhere.
 */
export const CLINIC = {
  name: 'Nile Smile Studio',
  doctor: 'Dr. Salma Farouk',
  speciality: 'Cosmetic and restorative dentistry',
  phone: '+20 100 555 0142',
  place: 'Maadi, Cairo',
  web: 'nilesmile.example',
};

/** Seconds each scene starts at (the last one ends at TOTAL). Same for both videos. */
export const SCENES = ['intro', 'problem', 'findings', 'plan', 'steps', 'after', 'wipe', 'card'] as const;
export type SceneName = (typeof SCENES)[number];
export const SCENE_AT: Record<SceneName, [number, number]> = {
  intro: [0, 2.4],
  problem: [2.4, 5.8],
  findings: [5.8, 8.6],
  plan: [8.6, 11.2],
  steps: [11.2, 14.7],
  after: [14.7, 17.0],
  wipe: [17.0, 19.8],
  card: [19.8, 22.4],
};
export const TOTAL = 22.4;
export const FADE = 0.35;

export const TEXT = {
  caseType: 'Smile makeover',
  tagline: 'A case story',
  problemTitle: 'The problem',
  problemBody: 'Stained, uneven teeth and a small gap. She wanted a brighter smile.',
  before: 'Before',
  after: 'After',
  findingsTitle: 'What we found',
  findings: ['Yellow-brown stain on all the teeth', 'A peg-shaped tooth (22) and a small gap', 'Worn, uneven edges from night-time clenching'],
  planTitle: 'The plan',
  plan: [
    ['1', 'Whitening', 'in the clinic, then at home'],
    ['2', 'Six porcelain veneers', 'teeth 13 to 23, after a mock-up'],
    ['3', 'A night guard', 'to protect the new smile'],
  ],
  stepsTitle: 'The steps',
  steps: [
    ['29 Aug', 'Photos and smile design'],
    ['14 Sep', 'Whitening in the clinic'],
    ['8 Oct', 'Mock-up try-in'],
  ],
  afterTitle: 'The result',
  wipeTitle: 'Before and after',
  wipeCaption: 'Brighter, even and closed',
  cardCta: 'Book a visit',
  madeWith: 'Made with CaseCapture',
};

/** The pictures used (names of the recipe's drawings, see features/sample/recipes/cosmetic.ts). */
export const PICS = {
  smileBefore: 'Smile before.jpg',
  smileAfter: 'Smile after.jpg',
  retractedBefore: 'Retracted frontal before.jpg',
  retractedAfter: 'Retracted frontal after.jpg',
  profile: 'Right profile.jpg',
  shade: 'Shade tab.jpg',
  mockup: 'Mock-up in the mouth.jpg',
} as const;
export type PicKey = keyof typeof PICS;
