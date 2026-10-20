import type { AskOptions, MoveChoice, MoveScreen, MoveView } from './moveToMain';

/**
 * The screen of the move ("Moving to casecapture.pro…"). It is drawn by plain code, with its own small style sheet and no pictures or fonts from anywhere, so it
 * works offline and before any part of the app has started. English and Arabic (right to left), light and dark (the page's own `dark` mark), 44 px buttons.
 * Motion: a ring that turns; on a phone that asks for less motion it keeps turning, slower and softer (never frozen).
 */

type Lang = 'en' | 'ar';

const WORDS: Record<Lang, Record<string, string>> = {
  en: {
    title: 'Moving to casecapture.pro…',
    checking: 'Checking that everything is saved…',
    sending: 'Saving your latest work first…',
    account: 'Opening your account…',
    team: 'Sending your team notes…',
    extras: 'Sending the last details…',
    drive: 'Saving to your Google Drive…',
    moving: 'Almost there…',
    keep: 'Please keep this page open.',
    askTitle: 'Some of your work is only on this device',
    askBody: 'We could not send it to your Google Drive just now. Save a backup file first so nothing is lost, then move.',
    askRisk: 'If you move without saving, that work stays on this device under the old address and will not show on casecapture.pro.',
    backup: 'Save a backup file first',
    retry: 'Try sending again',
    move: 'Move anyway',
    saved: 'Backup file saved. You can move now.',
    failed: 'Could not make the backup file. Your cases are still safe on this device.',
  },
  ar: {
    title: 'جارٍ الانتقال إلى casecapture.pro…',
    checking: 'جارٍ التأكد من حفظ كل شيء…',
    sending: 'جارٍ حفظ آخر أعمالك أولًا…',
    account: 'جارٍ فتح حسابك…',
    team: 'جارٍ إرسال ملاحظات الفريق…',
    extras: 'جارٍ إرسال التفاصيل الأخيرة…',
    drive: 'جارٍ الحفظ في Google Drive…',
    moving: 'أوشكنا على الانتهاء…',
    keep: 'من فضلك أبقِ هذه الصفحة مفتوحة.',
    askTitle: 'بعض أعمالك موجودة على هذا الجهاز فقط',
    askBody: 'لم نتمكن من إرسالها إلى Google Drive الآن. احفظ ملف نسخة احتياطية أولًا حتى لا يضيع شيء، ثم انتقل.',
    askRisk: 'إذا انتقلت دون حفظ، سيبقى هذا العمل على هذا الجهاز تحت العنوان القديم ولن يظهر على casecapture.pro.',
    backup: 'احفظ ملف نسخة احتياطية أولًا',
    retry: 'حاول الإرسال مرة أخرى',
    move: 'انتقل على أي حال',
    saved: 'تم حفظ ملف النسخة الاحتياطية. يمكنك الانتقال الآن.',
    failed: 'تعذّر إنشاء ملف النسخة الاحتياطية. حالاتك ما زالت محفوظة على هذا الجهاز.',
  },
};

/** The language the dentist chose in the app (`cc.lang`), else the device's. */
export function moveLang(): Lang {
  let lang: Lang = /^ar/i.test(typeof navigator === 'undefined' ? '' : navigator.language || '') ? 'ar' : 'en';
  try {
    const saved = localStorage.getItem('cc.lang');
    if (saved === 'ar' || saved === 'en') lang = saved;
  } catch {
    /* no storage */
  }
  return lang;
}

const CSS = `
#cc-move{--m-bg:#f5f6f8;--m-ink:#16191f;--m-ink2:#4a5361;--m-line:#d9dee6;--m-acc:#0780a6;--m-on:#fff;--m-warn:#8a5a00;position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483600;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px 20px;overflow:auto;background:var(--m-bg);color:var(--m-ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Arabic",Tahoma,sans-serif;text-align:center}
html.dark #cc-move{--m-bg:#0c1016;--m-ink:#e8ecf1;--m-ink2:#a9b3c1;--m-line:#242d3a;--m-acc:#35c3ea;--m-on:#04222e;--m-warn:#f0c36a}
#cc-move .m-wrap{display:flex;flex-direction:column;align-items:center;width:100%;max-width:24rem;margin:auto}
#cc-move .m-ring{width:84px;height:84px;flex:none;animation:m-turn 1.4s linear infinite}
#cc-move .m-t{fill:none;stroke:var(--m-line);stroke-width:5}
#cc-move .m-p{fill:none;stroke:var(--m-acc);stroke-width:5;stroke-linecap:round;stroke-dasharray:60 200}
#cc-move h1{margin:20px 0 0;font-size:19px;line-height:1.35;font-weight:700}
#cc-move p{margin:8px 0 0;font-size:15px;color:var(--m-ink2)}
#cc-move .m-step{min-height:24px}
#cc-move .m-risk{font-size:13.5px;color:var(--m-warn)}
#cc-move .m-btns{display:flex;flex-direction:column;gap:10px;width:100%;margin-top:18px}
#cc-move button{min-height:44px;padding:0 22px;border-radius:999px;border:1px solid var(--m-acc);background:transparent;color:var(--m-acc);font:inherit;font-weight:600;cursor:pointer}
#cc-move button.m-main{background:var(--m-acc);color:var(--m-on)}
#cc-move button:focus-visible{outline:2px solid var(--m-ink);outline-offset:3px}
#cc-move [hidden]{display:none!important}
@keyframes m-turn{to{transform:rotate(360deg)}}
@keyframes m-turn-soft{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){#cc-move .m-ring{animation-name:m-turn-soft;animation-duration:3.2s}}
`;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Draws the screen and returns the view the move talks to. `doc` is the page (replaced in tests). */
export function createMoveView(doc: Document = document, lang: Lang = moveLang()): MoveView {
  const w = WORDS[lang];
  const t = (key: string): string => w[key] ?? '';
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  // The loading ring of the link pages (index.html) must not sit on top of this screen.
  doc.getElementById('cc-boot')?.setAttribute('hidden', '');

  const style = el('style');
  style.id = 'cc-move-css';
  style.textContent = CSS;
  doc.head.appendChild(style);

  const root = el('div');
  root.id = 'cc-move';
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.dir = lang === 'ar' ? 'rtl' : 'ltr';
  root.lang = lang;

  const wrap = el('div', 'm-wrap');
  const ring = doc.createElementNS(SVG_NS, 'svg');
  ring.setAttribute('class', 'm-ring');
  ring.setAttribute('viewBox', '0 0 84 84');
  ring.setAttribute('aria-hidden', 'true');
  for (const cls of ['m-t', 'm-p']) {
    const c = doc.createElementNS(SVG_NS, 'circle');
    c.setAttribute('class', cls);
    c.setAttribute('cx', '42');
    c.setAttribute('cy', '42');
    c.setAttribute('r', '34');
    ring.appendChild(c);
  }
  const title = el('h1', undefined, t('title'));
  const step = el('p', 'm-step', t('checking'));
  const body = el('p', undefined, '');
  body.hidden = true;
  const risk = el('p', 'm-risk', t('askRisk'));
  risk.hidden = true;
  const note = el('p', undefined, '');
  note.hidden = true;
  const keep = el('p', undefined, t('keep'));
  keep.hidden = true;
  const btns = el('div', 'm-btns');
  btns.hidden = true;
  wrap.append(ring, title, step, body, risk, note, keep, btns);
  root.appendChild(wrap);
  // Inside the page's own `#root`: the blank-page guard (public/boot-guard.js) treats an empty #root as "the app did not start" and would reload the page in the middle of a send.
  (doc.getElementById('root') ?? doc.body).appendChild(root);

  const button = (label: string, main: boolean, onClick: () => void): HTMLButtonElement => {
    const b = el('button', main ? 'm-main' : undefined, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };

  const showWorking = (words: string) => {
    ring.removeAttribute('hidden');
    title.textContent = t('title');
    step.textContent = words;
    step.hidden = false;
    body.hidden = risk.hidden = note.hidden = btns.hidden = true;
    btns.replaceChildren();
  };

  return {
    show(screen: MoveScreen) {
      if (screen.kind === 'checking') {
        showWorking(t('checking'));
        keep.hidden = true;
      } else if (screen.kind === 'moving') {
        showWorking(t('moving'));
        keep.hidden = true;
      } else {
        const base = screen.step ? t(screen.step) : t('sending');
        const count = screen.total && screen.total > 0 ? ` ${Math.min(screen.done ?? 0, screen.total)}/${screen.total}` : '';
        showWorking(base + count);
        keep.hidden = false;
      }
    },
    ask(options: AskOptions) {
      return new Promise<MoveChoice>((resolve) => {
        ring.setAttribute('hidden', '');
        title.textContent = t('askTitle');
        step.hidden = true;
        keep.hidden = true;
        body.textContent = t('askBody');
        body.hidden = false;
        risk.hidden = false;
        note.textContent = options.backupFailed ? t('failed') : options.savedBackup ? t('saved') : '';
        note.hidden = !note.textContent;
        btns.replaceChildren();
        const done = (choice: MoveChoice) => () => resolve(choice);
        btns.appendChild(button(t('backup'), !options.savedBackup, done('backup')));
        if (options.canRetry) btns.appendChild(button(t('retry'), false, done('retry')));
        btns.appendChild(button(t('move'), options.savedBackup, done('move')));
        btns.hidden = false;
        (btns.firstElementChild as HTMLButtonElement | null)?.focus();
      });
    },
  };
}
