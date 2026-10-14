import '@/styles/index.css';
import { frameAt, makeDeviceVideo, supportedMimes } from './deviceVideo';

declare global {
  interface Window {
    __device: {
      run: (o?: { width?: number }) => Promise<Record<string, unknown>>;
      frame: (t: number) => Promise<string>;
      mimes: () => unknown;
      base64: () => Promise<string>;
    };
  }
}
let last: Blob | null = null;
window.__device = {
  async run(o) {
    const canvas = document.getElementById('out') as HTMLCanvasElement;
    const r = await makeDeviceVideo({ ...o, canvasOut: canvas });
    last = r.blob;
    const { blob, ...rest } = r;
    void blob;
    return rest;
  },
  async frame(t) {
    return (await frameAt(t)).toDataURL('image/png');
  },
  mimes: supportedMimes,
  async base64() {
    const buf = new Uint8Array(await last!.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  },
};
