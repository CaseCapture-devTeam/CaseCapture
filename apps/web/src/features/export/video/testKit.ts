import type { StoryInput } from './types';

/**
 * Test helpers for the case video: a made-up allow-listed input (the made-up clinic of the owner's sample film) and a stand-in for a canvas 2D drawing context that
 * records what is drawn (jsdom has no canvas). Not used by the app.
 */

export const PATIENT_WORDS = ['Mona', 'Hassan', 'FILE-84217', '84217', '01001234567', '1994'];

const PICS: StoryInput['pics'] = {
  'p-before-1': { kind: 'face', w: 3000, h: 2000 },
  'p-before-2': { kind: 'intra', w: 2000, h: 2000 },
  'p-after-1': { kind: 'face', w: 3000, h: 2000 },
  'p-after-2': { kind: 'intra', w: 1500, h: 2000 },
  'p-profile': { kind: 'face', w: 1500, h: 2000 },
  'p-shade': { kind: 'intra', w: 2000, h: 1500 },
  'p-smile': { kind: 'face', w: 2000, h: 1333 },
  'p-gum': { kind: 'intra', w: 2400, h: 1600 },
  'p-xray': { kind: 'xray', w: 4000, h: 1800 },
  'p-xray-after': { kind: 'xray', w: 4000, h: 1800 },
  'p-find': { kind: 'intra', w: 1800, h: 1200 },
  'p-mock': { kind: 'other', w: 1200, h: 1600 },
  'p-try': { kind: 'other', w: 1600, h: 1600 },
};

export const EN_INPUT: StoryInput = {
  lang: 'en',
  specialtyId: 'cosmetic',
  clinic: { name: 'Nile Smile Studio', doctor: 'Dr. Salma Farouk', speciality: 'Cosmetic and restorative dentistry', whatsapp: '+201005550142', hasLogo: false, colors: null },
  caseType: 'Smile makeover',
  problem: 'Stained, uneven teeth and a small gap. She wanted a brighter smile.',
  findings: [
    { text: 'Yellow-brown stain on all the teeth', typed: false, photoIds: ['p-find'] },
    { text: 'A peg-shaped tooth and a small gap', typed: false, photoIds: [] },
    { text: 'Worn, uneven edges from night-time clenching', typed: false, photoIds: [] },
  ],
  plan: [
    { title: 'Whitening', sub: 'in the clinic, then at home', typed: false },
    { title: 'Six porcelain veneers', sub: 'after a mock-up', typed: false },
    { title: 'A night guard', sub: 'to protect the new smile', typed: false },
  ],
  chapters: [
    {
      id: 'p:0',
      title: 'Getting ready',
      typed: false,
      steps: [
        { name: 'Photos and smile design', typed: false, date: '29 Aug', photoIds: ['p-profile'] },
        { name: 'Whitening in the clinic', typed: false, date: '14 Sep', photoIds: ['p-shade'] },
      ],
    },
    {
      id: 'p:1',
      title: 'Making the veneers',
      typed: false,
      steps: [
        { name: 'Mock-up try-in', typed: false, date: '8 Oct', photoIds: [] },
        { name: 'Veneers bonded', typed: false, date: '', photoIds: ['p-try', 'p-mock'] },
      ],
    },
  ],
  pics: PICS,
  records: ['p-smile', 'p-gum'],
  xrays: { before: ['p-xray'], after: ['p-xray-after'] },
  before: ['p-before-1', 'p-before-2'],
  after: ['p-after-1', 'p-after-2'],
  range: '29 Aug to 8 Oct',
  madeWith: 'Made with CaseCapture',
  sample: false,
  sampleMark: 'SAMPLE',
};

export const AR_INPUT: StoryInput = {
  ...EN_INPUT,
  lang: 'ar',
  clinic: { name: 'عيادة نايل سمايل', doctor: 'د. سلمى فاروق', speciality: 'طب الأسنان التجميلي', whatsapp: '+201005550142', hasLogo: false, colors: null },
  caseType: 'تجميل الابتسامة',
  problem: 'أسنان مصبوغة وغير منتظمة وفراغ صغير.',
  findings: [
    { text: 'تصبغ بني مصفر على كل الأسنان', typed: false, photoIds: ['p-find'] },
    { text: 'سن مدبب 22 وفراغ صغير', typed: false, photoIds: [] },
  ],
  plan: [{ title: 'تبييض الأسنان', sub: 'في العيادة ثم في المنزل', typed: false }],
  chapters: [{ id: 'p:0', title: 'التحضير', typed: false, steps: [{ name: 'التصوير وتصميم الابتسامة', typed: false, date: '29 أغسطس', photoIds: ['p-profile'] }] }],
  range: '29 أغسطس إلى 8 أكتوبر',
  madeWith: 'صُنع باستخدام CaseCapture',
};

/** The least a film needs: a before and an after photo, and nothing else. */
export const MINIMAL_INPUT: StoryInput = {
  ...EN_INPUT,
  specialtyId: 'general',
  clinic: { name: '', doctor: '', speciality: 'Orthodontics', whatsapp: '', hasLogo: false, colors: null },
  caseType: '',
  problem: '',
  findings: [],
  plan: [],
  chapters: [],
  records: [],
  xrays: { before: [], after: [] },
  before: ['p-before-1'],
  after: ['p-after-1'],
  range: '',
  madeWith: null,
};

export interface DrawLog {
  texts: string[];
  calls: number;
  fills: string[];
}

/** A canvas 2D context that draws nothing and remembers every `fillText`. Text is 10 pixels wide per character. */
export function fakeContext(log: DrawLog = { texts: [], calls: 0, fills: [] }): { ctx: CanvasRenderingContext2D; log: DrawLog } {
  const store: Record<string, unknown> = { font: '10px sans-serif', direction: 'ltr', globalAlpha: 1 };
  const gradient = { addColorStop: () => undefined };
  const handler: ProxyHandler<object> = {
    get(_t, prop: string) {
      if (prop in store) return store[prop];
      if (prop === 'measureText') return (s: string) => ({ width: s.length * 10 });
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
      if (prop === 'fillText') {
        return (s: string) => {
          log.texts.push(s);
          log.calls++;
        };
      }
      if (prop === 'fill' || prop === 'fillRect') {
        return () => {
          log.fills.push(String(store.fillStyle));
          log.calls++;
        };
      }
      return () => {
        log.calls++;
      };
    },
    set(_t, prop: string, value) {
      store[prop] = value;
      return true;
    },
  };
  return { ctx: new Proxy({}, handler) as unknown as CanvasRenderingContext2D, log };
}

/** A canvas stand-in whose context is `fakeContext`. */
export function fakeCanvas(w: number, h: number, log?: DrawLog): HTMLCanvasElement {
  const { ctx } = fakeContext(log);
  return { width: w, height: h, getContext: () => ctx, captureStream: () => fakeStream() } as unknown as HTMLCanvasElement;
}

export function fakeStream(): MediaStream {
  const tracks: { stop: () => void }[] = [];
  return { addTrack: (t: { stop: () => void }) => tracks.push(t), getTracks: () => tracks, getAudioTracks: () => [] } as unknown as MediaStream;
}
