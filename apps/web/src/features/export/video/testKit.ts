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
  teeth: [],
  chart: null,
  photoDates: {},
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

const TOOTH_PICS: StoryInput['pics'] = {
  't16-found': { kind: 'intra', w: 2000, h: 1500 },
  't16-before': { kind: 'intra', w: 1800, h: 1200 },
  't16-during-1': { kind: 'intra', w: 1800, h: 1200 },
  't16-during-2': { kind: 'intra', w: 1500, h: 2000 },
  't16-after': { kind: 'intra', w: 2000, h: 1500 },
  't246-before': { kind: 'intra', w: 2400, h: 1200 },
  't246-after': { kind: 'intra', w: 2400, h: 1200 },
  't36-found': { kind: 'intra', w: 1600, h: 1200 },
};

/** A case told tooth by tooth: a molar with a root canal and a crown (five pictures), a bridge on three teeth (two), and a tooth that is only watched (one). */
export const STORY_INPUT: StoryInput = {
  ...EN_INPUT,
  pics: { ...PICS, ...TOOTH_PICS },
  chapters: [
    EN_INPUT.chapters[0]!,
    {
      id: 'p:1',
      title: 'Making the veneers',
      typed: false,
      steps: [
        { name: 'Root canal of the molar', typed: false, date: '3 Sep', photoIds: ['t16-during-1', 't16-during-2'], unit: 'u1' },
        { name: 'Zirconia crown', typed: false, date: '20 Sep', photoIds: ['t16-after'], unit: 'u1' },
        { name: 'Mock-up try-in', typed: false, date: '8 Oct', photoIds: [] },
        { name: 'Veneers bonded', typed: false, date: '', photoIds: ['p-try', 'p-mock'] },
      ],
    },
  ],
  teeth: [
    {
      id: 'u1',
      fdis: ['16'],
      label: 'Tooth 16',
      problems: [{ id: 'caries.deep', tag: 'Caries, deep', text: 'Decay in the tooth · deep', color: '#C2410C' }],
      treatment: 'Root canal, Crown · zirconia',
      reasons: ['It hurts when chewing', 'The tooth is cracked'],
      photos: [
        { id: 't16-found', role: 'before', caption: 'Caries, deep', date: '29 Aug' },
        { id: 't16-before', role: 'before', caption: 'Root canal of the molar', date: '3 Sep' },
        { id: 't16-during-1', role: 'during', caption: 'Root canal of the molar', date: '3 Sep' },
        { id: 't16-during-2', role: 'during', caption: 'Root canal of the molar', date: '3 Sep' },
        { id: 't16-after', role: 'after', caption: 'Zirconia crown', date: '20 Sep' },
      ],
      watched: false,
    },
    {
      id: 'u2',
      fdis: ['24', '25', '26'],
      label: 'Teeth 24 to 26',
      problems: [{ id: 'missing', tag: 'Missing tooth', text: 'A tooth is missing', color: '#6B7280' }],
      treatment: 'Bridge · zirconia',
      reasons: [],
      photos: [
        { id: 't246-before', role: 'before', caption: 'Missing tooth', date: '29 Aug' },
        { id: 't246-after', role: 'after', caption: 'Bridge cemented', date: '8 Oct' },
      ],
      watched: false,
    },
    {
      id: 'u3',
      fdis: ['36'],
      label: 'Tooth 36',
      problems: [{ id: 'restoration', tag: 'Filling', text: 'An old filling', color: '#2563EB' }],
      treatment: '',
      reasons: [],
      photos: [{ id: 't36-found', role: 'before', caption: 'Filling', date: '29 Aug' }],
      watched: true,
    },
  ],
  chart: {
    system: 'FDI',
    dentition: 'permanent',
    marks: {
      '16': [{ t: 'circle', cx: 1, cy: -1, r: 5, fill: '#C2410C', stroke: '#FFFFFF', sw: 1 }],
      '36': [{ t: 'rect', x: -5, y: -5, w: 10, h: 10, rx: 2, fill: '#2563EB' }],
      '24': [{ t: 'outline', scale: 1, replace: true, stroke: '#6B7280', sw: 1.7, dash: '3 2.6' }],
    },
  },
  photoDates: { 't16-found': '29 Aug', 't16-after': '20 Sep' },
};

/** The same case in Arabic (right to left). */
export const STORY_INPUT_AR: StoryInput = {
  ...AR_INPUT,
  pics: STORY_INPUT.pics,
  chart: STORY_INPUT.chart,
  photoDates: STORY_INPUT.photoDates,
  teeth: STORY_INPUT.teeth.map((t) => ({
    ...t,
    label: t.fdis.length === 1 ? `السن ${t.fdis[0]}` : `الأسنان ${t.fdis[0]} إلى ${t.fdis[t.fdis.length - 1]}`,
    problems: t.problems.map((p) => ({ ...p, tag: 'تسوس عميق', text: 'تسوس عميق في السن' })),
    treatment: t.treatment ? 'علاج العصب، تاج' : '',
    reasons: t.reasons.length ? ['يؤلم عند المضغ'] : [],
    photos: t.photos.map((p) => ({ ...p, caption: 'علاج العصب', date: '3 سبتمبر' })),
  })),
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

/** A picture drawn with `drawImage`: what was drawn, which part of it (source) and where, in the film's own pixels (the destination after the transforms). */
export interface ImageCall {
  src: unknown;
  /** The source rectangle, or null when the short form (no source rectangle) was used. */
  source: { x: number; y: number; w: number; h: number } | null;
  /** The destination in the film's pixels (translation and scale are followed, a rotation is not). */
  dest: { x: number; y: number; w: number; h: number };
  alpha: number;
}

export interface DrawLog {
  texts: string[];
  calls: number;
  fills: string[];
  images: ImageCall[];
}

export const newLog = (): DrawLog => ({ texts: [], calls: 0, fills: [], images: [] });

/**
 * A canvas 2D context that draws nothing and remembers every `fillText` and every `drawImage` (with its place in the film after translations and scales). Text is 10
 * pixels wide per character.
 */
export function fakeContext(log: DrawLog = newLog()): { ctx: CanvasRenderingContext2D; log: DrawLog } {
  const store: Record<string, unknown> = { font: '10px sans-serif', direction: 'ltr', globalAlpha: 1 };
  const gradient = { addColorStop: () => undefined };
  // a stack of [scale x, scale y, move x, move y, alpha]
  type Mat = [number, number, number, number, number];
  let m: Mat = [1, 1, 0, 0, 1];
  const stack: Mat[] = [];
  const handler: ProxyHandler<object> = {
    get(_t, prop: string) {
      if (prop in store) return store[prop];
      if (prop === 'measureText') return (s: string) => ({ width: s.length * 10 });
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
      if (prop === 'save') return () => void stack.push([m[0], m[1], m[2], m[3], Number(store.globalAlpha ?? 1)]);
      if (prop === 'restore') return () => void ((m = stack.pop() ?? m), (store.globalAlpha = m[4]));
      if (prop === 'translate') return (x: number, y: number) => void ((m[2] += m[0] * x), (m[3] += m[1] * y));
      if (prop === 'scale') return (x: number, y: number) => void ((m[0] *= x), (m[1] *= y));
      if (prop === 'setTransform' || prop === 'resetTransform') return () => void (m = [1, 1, 0, 0, 1]);
      if (prop === 'drawImage') {
        return (src: unknown, ...a: number[]) => {
          log.calls++;
          const alpha = Number(store.globalAlpha ?? 1);
          if (a.length >= 8) {
            const [sx, sy, sw, sh, dx, dy, dw, dh] = a as [number, number, number, number, number, number, number, number];
            log.images.push({ src, source: { x: sx, y: sy, w: sw, h: sh }, dest: { x: m[0] * dx + m[2], y: m[1] * dy + m[3], w: m[0] * dw, h: m[1] * dh }, alpha });
          } else {
            // drawImage(src, dx, dy) takes the size of the picture itself; drawImage(src, dx, dy, dw, dh) gives it
            const own = src as { width?: number; height?: number };
            const [dx = 0, dy = 0] = a;
            const dw = a.length >= 4 ? a[2]! : (own.width ?? 0);
            const dh = a.length >= 4 ? a[3]! : (own.height ?? 0);
            log.images.push({ src, source: null, dest: { x: m[0] * dx + m[2], y: m[1] * dy + m[3], w: m[0] * dw, h: m[1] * dh }, alpha });
          }
        };
      }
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
