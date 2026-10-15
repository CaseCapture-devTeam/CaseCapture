/** The lengths of the picture track and the sound track of an MP4 file (read from its boxes, no tools needed). */
export function mp4Tracks(b: Buffer): { video: number | null; audio: number | null } {
  const out: { video: number | null; audio: number | null } = { video: null, audio: null };
  const u32 = (o: number) => b.readUInt32BE(o);
  let pending = 0;
  const walk = (start: number, end: number): void => {
    let o = start;
    while (o + 8 <= end) {
      let size = u32(o);
      const type = b.toString('latin1', o + 4, o + 8);
      if (size === 1) size = Number(b.readBigUInt64BE(o + 8));
      if (size === 0) size = end - o;
      const body = o + 8;
      if (['moov', 'trak', 'mdia'].includes(type)) walk(body, o + size);
      else if (type === 'mdhd') pending = u32(body + 16) / u32(body + 12);
      else if (type === 'hdlr') {
        const kind = b.toString('latin1', body + 8, body + 12);
        if (kind === 'vide') out.video = pending;
        if (kind === 'soun') out.audio = pending;
      }
      o += size;
    }
  };
  walk(0, b.length);
  return out;
}
