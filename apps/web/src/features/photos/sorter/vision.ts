/**
 * The ONLY file that imports MediaPipe's vision engine. It is a lazy chunk (see vite.chunks.ts: heavy, never precached) that is loaded the first
 * time photos are added; the engine and the two small models come from our own address (/sorter/, see assets.ts). Everything runs on this
 * device: no picture, no fingerprint and no request is sent anywhere by this file.
 */
import { FaceDetector, FilesetResolver, ImageEmbedder } from '@mediapipe/tasks-vision';
import { SORTER_WASM_BASE, embedModelUrl, faceModelUrl } from './assets';

export type PixelSource = HTMLCanvasElement | OffscreenCanvas | ImageBitmap;

/** One face found, all positions as fractions of the picture (0..1). */
export interface RawFace {
  score: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The two eyes when the engine found them (left to right is not guaranteed). */
  eyes: Array<{ x: number; y: number }>;
  nose?: { x: number; y: number };
}

export interface FaceEngine {
  detect(src: PixelSource, width: number, height: number): RawFace[];
  /** Frees the engine's memory. */
  close?(): void;
}

export interface EmbedEngine {
  /** The picture's fingerprint from the model (a long list of numbers, see embed.ts for how it is shortened). */
  embed(src: PixelSource): number[] | null;
  /** Frees the engine's memory. */
  close?(): void;
}

type WasmFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
let fileset: Promise<WasmFileset> | null = null;
function wasm(): Promise<WasmFileset> {
  fileset ??= FilesetResolver.forVisionTasks(SORTER_WASM_BASE).catch((e) => {
    fileset = null; // try again on the next call
    throw e;
  });
  return fileset;
}

export async function openFaceEngine(): Promise<FaceEngine> {
  const detector = await FaceDetector.createFromOptions(await wasm(), {
    baseOptions: { modelAssetPath: faceModelUrl(), delegate: 'CPU' },
    runningMode: 'IMAGE',
    minDetectionConfidence: 0.5,
  });
  return {
    close: () => detector.close(),
    detect(src, width, height) {
      const res = detector.detect(src);
      return res.detections.flatMap((d) => {
        const b = d.boundingBox;
        if (!b || width <= 0 || height <= 0) return [];
        // BlazeFace's six points: right eye, left eye, nose tip, mouth, right ear, left ear
        const k = d.keypoints;
        const eyes = k.slice(0, 2).map((p) => ({ x: p.x, y: p.y }));
        return [{ score: d.categories[0]?.score ?? 0, x: b.originX / width, y: b.originY / height, w: b.width / width, h: b.height / height, eyes, nose: k[2] ? { x: k[2].x, y: k[2].y } : undefined }];
      });
    },
  };
}

export async function openEmbedEngine(): Promise<EmbedEngine> {
  const embedder = await ImageEmbedder.createFromOptions(await wasm(), {
    baseOptions: { modelAssetPath: embedModelUrl(), delegate: 'CPU' },
    runningMode: 'IMAGE',
    l2Normalize: false,
    quantize: false,
  });
  return {
    close: () => embedder.close(),
    embed(src) {
      const e = embedder.embed(src).embeddings[0]?.floatEmbedding;
      return e && e.length ? e : null;
    },
  };
}
