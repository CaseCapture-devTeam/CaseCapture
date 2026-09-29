/**
 * PptxGenJS can't emit type="pic" placeholders or native p14 transitions. Patch the XML so the
 * During/Final frames become real click-to-add picture placeholders and slides carry the transition.
 */
export function transXml(kind: string): string {
  const M: Record<string, [string, string]> = {
    fade: ['<p:fade/>', '1400'],
    push: ['<p:push dir="l"/>', '900'],
    wipe: ['<p:wipe dir="l"/>', '900'],
    cover: ['<p:cover dir="d"/>', '900'],
    split: ['<p:split orient="horz" dir="out"/>', '900'],
    wheel: ['<p:wheel spokes="4"/>', '1100'],
    dissolve: ['<p:dissolve/>', '1200'],
    cut: ['<p:cut/>', '1'],
    random: ['<p:random/>', '1000'],
  };
  const t = M[kind];
  if (!t) return '';
  const [el, dur] = t;
  return (
    '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
    '<mc:Choice xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" Requires="p14">' +
    `<p:transition spd="slow" p14:dur="${dur}">${el}</p:transition></mc:Choice>` +
    `<mc:Fallback><p:transition spd="slow">${el}</p:transition></mc:Fallback></mc:AlternateContent>`
  );
}

export async function postprocessPptx(buf: ArrayBuffer, transition: string): Promise<ArrayBuffer> {
  try {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files).filter((n) => /^ppt\/(slides|slideLayouts)\/[^/]+\.xml$/.test(n));
    for (const n of names) {
      let xml = await zip.file(n)!.async('string');
      let changed = false;
      if (/idx="10[0-4]"/.test(xml)) {
        const nx = xml.replace(/<p:ph(\s+)idx="(10[0-4])"/g, '<p:ph$1type="pic" idx="$2"');
        if (nx !== xml) {
          xml = nx;
          changed = true;
        }
      }
      if (transition && /^ppt\/slides\//.test(n) && !/<p:transition/.test(xml)) {
        const tr = transXml(transition);
        if (tr) {
          xml = xml.replace('</p:sld>', tr + '</p:sld>');
          changed = true;
        }
      }
      if (changed) zip.file(n, xml);
    }
    return await zip.generateAsync({ type: 'arraybuffer' });
  } catch {
    return buf;
  }
}
