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

/* ---------- Arabic / right-to-left ---------- */

const RTL_TEXT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
/** A face PowerPoint has on Windows, Mac and the web that draws Arabic; it is set as the complex-script face of Arabic runs. */
export const ARABIC_FACE = 'Arial';
const arabicCapable = (face: string) => /^(arial|times new roman|tahoma|segoe ui)$/i.test(face.trim());

/** One run (`<a:r>…</a:r>`): when its text holds Arabic, mark its language and give it a face that has Arabic letters. */
export function arabicRun(run: string): string {
  const t = /<a:t>([^<]*)<\/a:t>/.exec(run);
  if (!t || !RTL_TEXT.test(t[1])) return run;
  return run.replace(/<a:rPr([^>]*?)(\/?)>([\s\S]*?)(?=<a:t>)/, (_m, attrs: string, selfClose: string, inner: string) => {
    const a = ` lang="ar-SA"${attrs.replace(/\slang="[^"]*"/, '').replace(/\saltLang="[^"]*"/, '')}`;
    // children of a:rPr in schema order: ln, fill, effect, highlight, …, latin, ea, cs, sym, hlinkClick …
    let body = selfClose ? '' : inner.replace(/<\/a:rPr>\s*$/, '');
    const cs = /<a:cs\b[^>]*?typeface="([^"]*)"[^>]*\/>/.exec(body);
    if (cs) {
      if (!arabicCapable(cs[1])) body = body.replace(cs[0], `<a:cs typeface="${ARABIC_FACE}"/>`);
    } else {
      const tail = /<a:(sym|hlinkClick|hlinkMouseOver|rtl|extLst)\b/.exec(body);
      const cut = tail ? tail.index : body.length;
      body = body.slice(0, cut) + `<a:cs typeface="${ARABIC_FACE}"/>` + body.slice(cut);
    }
    return `<a:rPr${a}>${body}</a:rPr>`;
  });
}

/** Every paragraph of a right-to-left deck runs right to left, and every table is a right-to-left table (it runs from the right). */
export function rtlParagraphs(xml: string): string {
  let out = xml.replace(/<a:pPr(?![^>]*\srtl=)([^>]*?)(\/?)>/g, '<a:pPr rtl="1"$1$2>');
  out = out.replace(/<a:pPr([^>]*?)\srtl="0"/g, '<a:pPr$1 rtl="1"');
  out = out.replace(/<a:tblPr(?![^>]*\srtl=)([^>]*?)(\/?)>/g, '<a:tblPr rtl="1"$1$2>');
  return out;
}

/** Is this a right-to-left deck? PptxGenJS marks the whole presentation (`rtl="1"` on `p:presentation`) when `rtlMode` is on. */
const isRtlDeck = (presentationXml: string) => /<p:presentation\b[^>]*\srtl="1"/.test(presentationXml);

/** The whole Arabic pass over one slide, layout or master part. Never throws: a part it cannot read stays as it was. */
export function arabicPart(xml: string, rtlDeck: boolean): string {
  try {
    let out = xml;
    if (RTL_TEXT.test(out)) out = out.replace(/<a:r>[\s\S]*?<\/a:r>/g, arabicRun);
    if (rtlDeck) out = rtlParagraphs(out);
    return out;
  } catch {
    return xml;
  }
}

/** The theme's complex-script face is empty, so PowerPoint picks one by itself (a serif for Arabic): name one. */
export function arabicTheme(xml: string): string {
  return xml.replace(/<a:cs typeface=""\s*\/>/g, `<a:cs typeface="${ARABIC_FACE}"/>`);
}

export async function postprocessPptx(buf: ArrayBuffer, transition: string): Promise<ArrayBuffer> {
  try {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files).filter((n) => /^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/.test(n));
    const rtlDeck = isRtlDeck((await zip.file('ppt/presentation.xml')?.async('string')) ?? '');
    if (rtlDeck) {
      for (const n of Object.keys(zip.files).filter((x) => /^ppt\/theme\/[^/]+\.xml$/.test(x))) {
        const themeXml = await zip.file(n)!.async('string');
        const nx = arabicTheme(themeXml);
        if (nx !== themeXml) zip.file(n, nx);
      }
    }
    for (const n of names) {
      let xml = await zip.file(n)!.async('string');
      let changed = false;
      const ar = arabicPart(xml, rtlDeck);
      if (ar !== xml) {
        xml = ar;
        changed = true;
      }
      if (/^ppt\/slide(s|Layouts)\//.test(n) && /idx="10[0-4]"/.test(xml)) {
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
