import { useEffect, useState } from 'react';
import { buildClosingQr, type ClosingQr } from './closingQr';
import type { MadeWith } from './madeWith';

/**
 * The closing QR code for the review screen's slide preview: the same code the export would put on the closing slide (null while it is being made, and when the file carries
 * no sign-up line). The preview shows nothing new for it to wait on: the slides draw at once and the closing slide joins the end of the list a moment later.
 */
export function useClosingQr(mw: MadeWith | null): ClosingQr | null {
  const [qr, setQr] = useState<{ key: string; qr: ClosingQr | null } | null>(null);
  const key = mw?.scan ? `${mw.url}|${mw.scan}|${mw.line}` : '';
  useEffect(() => {
    if (!key) return;
    let live = true;
    void buildClosingQr(mw).then((q) => live && setQr({ key, qr: q }));
    return () => {
      live = false;
    };
    // `key` stands for everything read from `mw`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return key && qr?.key === key ? qr.qr : null;
}
