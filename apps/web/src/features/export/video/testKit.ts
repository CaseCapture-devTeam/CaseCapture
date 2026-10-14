import type { StoryInput } from './types';

/**
 * Test helpers for the case video: a made-up allow-listed input (the made-up clinic of the owner's sample film) and a stand-in for a canvas 2D drawing context that
 * records what is drawn (jsdom has no canvas). Not used by the app.
 */

export const PATIENT_WORDS = ['Mona', 'Hassan', 'FILE-84217', '84217', '01001234567', '1994'];

export const EN_INPUT: StoryInput = {
  lang: 'en',
  clinic: { name: 'Nile Smile Studio', doctor: 'Dr. Salma Farouk', speciality: 'Cosmetic and restorative dentistry', whatsapp: '+201005550142', hasLogo: false, colors: null },
  caseType: 'Smile makeover',
  problem: 'Stained, uneven teeth and a small gap. She wanted a brighter smile.',
  findings: ['Yellow-brown stain on all the teeth', 'A peg-shaped tooth and a small gap', 'Worn, uneven edges from night-time clenching'],
  plan: [
    { title: 'Whitening', sub: 'in the clinic, then at home' },
    { title: 'Six porcelain veneers', sub: 'after a mock-up' },
    { title: 'A night guard', sub: 'to protect the new smile' },
  ],
  steps: [
    { date: '29 Aug', name: 'Photos and smile design', photoId: 'p-profile' },
    { date: '14 Sep', name: 'Whitening in the clinic', photoId: 'p-shade' },
    { date: '8 Oct', name: 'Mock-up try-in', photoId: null },
  ],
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
  findings: ['تصبغ بني مصفر على كل الأسنان', 'سن مدبب 22 وفراغ صغير'],
  plan: [{ title: 'تبييض الأسنان', sub: 'في العيادة ثم في المنزل' }],
  steps: [{ date: '29 أغسطس', name: 'التصوير وتصميم الابتسامة', photoId: 'p-profile' }],
  range: '29 أغسطس إلى 8 أكتوبر',
  madeWith: 'صُنع باستخدام CaseCapture',
};

/** The least a film needs: a before and an after photo, and nothing else. */
export const MINIMAL_INPUT: StoryInput = {
  ...EN_INPUT,
  clinic: { name: '', doctor: '', speciality: 'Orthodontics', whatsapp: '', hasLogo: false, colors: null },
  caseType: '',
  problem: '',
  findings: [],
  plan: [],
  steps: [],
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
