import { esc } from '@/lib/text';
import type { PageContent } from '../content';
import { retentionWords, type CardLang } from './patientText';
import type { AftercareKind, RetentionFacts } from './types';
import { STEP_KINDS, type StepKind } from './stepKinds';

/**
 * THE CARDS THAT BRING A PATIENT BACK, as static HTML written into the patient page (on the dentist's device, like every other part of it). The page stays script-free: every card is written HIDDEN
 * and made of several PANES (`data-p="ask yes"`), and one attribute on the card (`data-s`) says which panes show. The page's parent (`PatientViewPage`) decides on the patient's phone which cards are due
 * today (`cards.ts`), reveals them, and adds ONE tiny script that only reports taps (`frameScript.ts`); the buttons carry `data-a` (what was tapped), `data-v` (its value) and `data-to` (the pane to show
 * at once). A button that opens WhatsApp or the phone is a plain link and works without any script.
 *
 * What is the same in both languages is the card's skeleton; the words come from `patientText.ts` (a page holds one copy per language, like the rest of the page).
 */

export interface CardsOptions {
  content: PageContent;
  facts: RetentionFacts;
  lang: CardLang;
  /** The id prefix of this language's copy (`en-`). */
  p: string;
  /** A link that opens the clinic's WhatsApp with this text, or null when the clinic has no number. */
  wa: (text: string) => string | null;
  /** The before and after pictures (already built as `<svg><use/></svg>` windows with their captions), or ''. */
  pair: string;
  /** The page's own "visit" label, already formatted ("Tuesday 17 November 2026"). */
  visitLabel: string | null;
  /** The visit's time in the page language ("4:30 pm"), or null. */
  timeLabel: string | null;
}

export interface Cards {
  /** Under the greeting, above the progress card. */
  top: string;
  /** Under the progress card. */
  afterProgress: string;
  /** Where the page's next-visit section stands. */
  visit: string;
}

const ICONS = {
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  star: '<path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>',
  meh: '<circle cx="12" cy="12" r="10"/><path d="M8 15h8M9 9h.01M15 9h.01"/>',
  upload: '<path d="M12 3v12M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
  plus: '<rect width="18" height="18" x="3" y="3" rx="3"/><path d="M12 8v8M8 12h8"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11"/>',
} as const;
type IconName = keyof typeof ICONS;
const icon = (name: IconName): string => `<svg class="ci" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

/** A card button: `data-a` is what the page's parent hears, `data-to` the pane that shows at once. */
function button(o: { label: string; kind?: 'p' | 'o' | 'g' | 'q'; icon?: IconName; a?: string; v?: string; to?: string; extra?: string }): string {
  const attrs = `${o.a ? ` data-a="${o.a}"` : ''}${o.v !== undefined ? ` data-v="${esc(o.v)}"` : ''}${o.to ? ` data-to="${o.to}"` : ''}${o.extra ?? ''}`;
  return `<button type="button" class="cb ${o.kind ?? 'o'}"${attrs}>${o.icon ? icon(o.icon) : ''}<span>${esc(o.label)}</span></button>`;
}

/** A link styled as a card button (WhatsApp, phone, Google review, friend). */
function link(o: { label: string; href: string; kind?: 'p' | 'o' | 'g' | 'q'; icon?: IconName; a?: string; v?: string; extra?: string }): string {
  const attrs = `${o.a ? ` data-a="${o.a}"` : ''}${o.v !== undefined ? ` data-v="${esc(o.v)}"` : ''}${o.extra ?? ''}`;
  return `<a class="cb ${o.kind ?? 'o'}" href="${esc(o.href)}" target="_blank" rel="noopener"${attrs}>${o.icon ? icon(o.icon) : ''}<span>${esc(o.label)}</span></a>`;
}

const pane = (states: string, inner: string, extra = ''): string => `<div data-p="${states}"${extra}>${inner}</div>`;
const list = (items: readonly string[], cls = 'lines'): string => `<ul class="${cls}">${items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;

/** The opening tag of a card: hidden until the parent says it is due. */
function open(name: string, o: CardsOptions, state: string, tone: '' | 'warm' | 'ok' = '', hidden = true, extra = ''): string {
  return `<section class="cc${tone ? ` ${tone}` : ''}" data-cc="${name}" data-s="${state}"${extra}${hidden ? ' hidden' : ''} aria-labelledby="${o.p}cc-${name}-k">`;
}
/** The card's small heading (its icon and what it is). It is always on screen, so the card is named by it. */
const head = (o: CardsOptions, name: string, ic: IconName, kicker: string): string => `<p class="cck" id="${o.p}cc-${name}-k">${icon(ic)}<span>${esc(kicker)}</span></p>`;
const title = (o: CardsOptions, name: string, text: string, tag: 'h2' | 'h3' = 'h2'): string => `<${tag} id="${o.p}cc-${name}-h" class="cct">${esc(text)}</${tag}>`;

/** "Today's visit": on the day of the visit. */
function todayCard(o: CardsOptions): string {
  const w = retentionWords(o.lang);
  const { visit } = o.facts;
  if (!visit) return '';
  const lines = o.facts.todayDo[o.lang];
  const doctor = o.content.clinic.doctor;
  return (
    open('today', o, 'x') +
    head(o, 'today', 'calendar', w.today.kicker) +
    title(o, 'today', w.today.title(o.timeLabel)) +
    (doctor ? `<p class="ccs">${esc(w.today.with(doctor))}</p>` : '') +
    (lines.length ? `<h3 class="ccl">${esc(w.today.doing)}</h3>${list(lines)}` : '') +
    `<h3 class="ccl">${esc(w.today.before)}</h3><p class="ccp">${esc(w.today.beforeTip[o.facts.group])}</p>` +
    pane('x', button({ label: w.today.late, icon: 'chat', a: 'late', v: visit.date, to: 'late' })) +
    pane('late', `<p class="ccp ok-t">${icon('check')}<span>${esc(w.today.lateSent)}</span></p>`) +
    `</section>`
  );
}

/** "Your next step and why it matters": always there while the treatment goes on. */
function nextCard(o: CardsOptions): string {
  const { next } = o.facts;
  if (next === null || o.facts.finished) return '';
  const w = retentionWords(o.lang);
  const stepNow = o.content.stages.flatMap((s) => s.steps).find((x) => x.status === 'now');
  const words = next === 'generic' ? w.next.generic : w.next.byKind[next as Exclude<StepKind, 'generic'>] ?? w.next.generic;
  return (
    open('next', o, 'x', '', false) +
    head(o, 'next', 'heart', w.next.kicker) +
    title(o, 'next', stepNow?.text ?? '') +
    `<h3 class="ccl">${esc(w.next.why)}</h3><p class="ccp">${esc(words.why)}</p>` +
    `<h3 class="ccl">${esc(w.next.what)}</h3><p class="ccp">${esc(words.what)}</p>` +
    `</section>`
  );
}

/** "Your next visit": the date and, when the clinic gave one, the time; confirm, ask for another time, or add it to the calendar. */
function visitCard(o: CardsOptions): string {
  const { visit } = o.facts;
  if (!visit || !o.visitLabel) return '';
  const w = retentionWords(o.lang);
  const when = o.timeLabel ? `<p class="ccs">${esc(o.timeLabel)}</p>` : '';
  const choice = (key: 'earlier' | 'later' | 'other_day', label: string) => button({ label, icon: 'clock', a: 'pick', v: key, extra: ` data-pk="${key}"` });
  const send = (key: 'earlier' | 'later' | 'other_day', text: string) => {
    const href = o.wa(text);
    return href ? link({ label: w.visit.send, href, kind: 'g', icon: 'chat', a: 'other', v: key, extra: ` data-pk="${key}"` }) : '';
  };
  const msg = w.visit.msg;
  return (
    open('visit', o, 'ask') +
    head(o, 'visit', 'calendar', w.visit.kicker) +
    title(o, 'visit', o.visitLabel) +
    when +
    pane('ask', `<h3 class="ccl">${esc(w.visit.ask)}</h3>` + button({ label: w.visit.yes, kind: 'p', icon: 'check', a: 'confirm', v: 'yes', to: 'yes' }) + button({ label: w.visit.other, a: 'open_other', to: 'pick' }) + button({ label: w.visit.calendar, kind: 'q', icon: 'calendar', a: 'calendar' })) +
    pane('plain', button({ label: w.visit.calendar, kind: 'q', icon: 'calendar', a: 'calendar' })) +
    pane('yes', `<p class="ccp ok-t">${icon('check')}<span>${esc(w.visit.confirmed)}</span></p>` + button({ label: w.visit.calendar, kind: 'q', icon: 'calendar', a: 'calendar' })) +
    pane(
      'pick',
      `<h3 class="ccl">${esc(w.visit.pickTitle)}</h3><div class="picks">` +
        choice('earlier', w.visit.earlier) +
        choice('later', w.visit.later) +
        choice('other_day', w.visit.otherDay) +
        `</div>` +
        send('earlier', msg.earlier(o.visitLabel)) +
        send('later', msg.later(o.visitLabel)) +
        send('other_day', msg.otherDay(o.visitLabel)) +
        `<p class="cch">${esc(w.visit.sendHint)}</p>` +
        button({ label: w.visit.back, kind: 'q', a: 'back', to: 'ask' }),
    ) +
    `</section>`
  );
}

/** The gentle note when too many weeks have passed. */
function lateCard(o: CardsOptions): string {
  if (o.facts.lateAfterWeeks === null) return '';
  const w = retentionWords(o.lang);
  const href = o.wa(w.late.msg);
  return (
    open('late', o, 'x', 'warm') +
    head(o, 'late', 'clock', w.late.kicker) +
    title(o, 'late', w.late.title) +
    `<p class="ccp">${esc(w.late.body[o.facts.group])}</p>` +
    (href ? link({ label: w.late.book, href, kind: 'g', icon: 'chat', a: 'book' }) + `<p class="cch">${esc(w.late.hint)}</p>` : '') +
    `<p class="cch"><button type="button" class="cl" data-a="booked" data-to="gone">${esc(w.late.booked)}</button></p>` +
    `</section>`
  );
}

const CARE_ICON = { fine: 'smile', pain: 'meh', call: 'phone' } as const;

/** Care after a tooth removal, an implant or a root canal, with "How do you feel today?". */
function careCard(o: CardsOptions): string {
  const af = o.facts.aftercare;
  if (!af || !o.facts.on.checkin) return '';
  const w = retentionWords(o.lang);
  const words = w.care.kinds[af.kind as AftercareKind];
  const doctor = o.content.clinic.doctor;
  const waPain = o.wa(w.care.msgPain);
  const tel = o.content.whatsapp ? `tel:+${o.content.whatsapp.replace(/\D/g, '')}` : null;
  const tips = (day: 1 | 3 | 7) => `<div data-dd="${day}"><h3 class="ccl">${esc(w.care.todayPlease)}</h3>${list(day === 1 ? words.day1 : day === 3 ? words.day3 : words.day7)}</div>`;
  const reply = (state: 'fine' | 'pain' | 'call', tone: string, ic: IconName, titleText: string, body: string, action: string) =>
    pane(state, `<div class="cch2">${`<span class="bub">${icon(ic)}</span>`}<h2 class="cct" id="${o.p}cc-care-h-${state}">${esc(titleText)}</h2></div><p class="ccp">${esc(body)}</p>${action}<p class="cch">${esc(w.care.sent(doctor))}</p><p class="cch"><button type="button" class="cl" data-a="again" data-to="ask">${esc(w.care.change)}</button></p>`, ` data-tone="${tone}"`);
  return (
    open('care', o, 'ask', '', true, ' data-day="1"') +
    head(o, 'care', 'heart', w.care.kicker(words.name, '{day}')) +
    pane('ask', `<h2 class="cct" id="${o.p}cc-care-h">${esc(w.care.ask)}</h2><div class="feel">` + (['fine', 'pain', 'call'] as const).map((v) => `<button type="button" class="fb2" data-a="feel" data-v="${v}" data-to="${v}">${icon(CARE_ICON[v])}<span>${esc(w.care[v])}</span></button>`).join('') + `</div><p class="cch">${esc(w.care.only)}</p>`) +
    reply('fine', 'ok', 'smile', w.care.fineTitle, w.care.fineBody, '') +
    reply('pain', 'warm', 'meh', w.care.painTitle, words.pain, waPain ? link({ label: w.care.message, href: waPain, kind: 'g', icon: 'chat', a: 'care_wa' }) : '') +
    reply('call', 'warm', 'phone', w.care.callTitle, w.care.callBody, tel ? link({ label: w.care.callNow, href: tel, kind: 'p', icon: 'phone', a: 'care_call' }) : '') +
    pane('ask', tips(1) + tips(3) + tips(7)) +
    `</section>`
  );
}

/**
 * The patient's few words (a textarea) and their OWN tick "the doctor may show my words on their public page, without my name" (off by default). The tick travels inside the locked answer; nothing is public unless the patient ticked it
 * AND the dentist then chooses the words.
 */
function noteBox(placeholder: string, w: { shareTick: string; shareHint: string }): string {
  return (
    `<textarea class="cn" rows="3" maxlength="400" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}"></textarea>` +
    `<label class="ck"><input type="checkbox" class="cs"><span>${esc(w.shareTick)}</span></label><p class="cch3">${esc(w.shareHint)}</p>`
  );
}

/** Five stars after EVERY visit, private: a low one offers a private note to the doctor. No rating decides who is offered a public review (that is the finished-treatment card's job, for everyone). */
function rateCard(o: CardsOptions): string {
  if (!o.facts.on.confirm || o.facts.lastVisitAt === null || o.facts.finished) return '';
  const w = retentionWords(o.lang);
  const doctor = o.content.clinic.doctor;
  const stars = `<div class="stars" role="group" aria-label="${esc(w.rate.title)}">` + [1, 2, 3, 4, 5].map((n) => `<button type="button" class="star" data-a="rate" data-v="${n}" aria-label="${esc(w.rate.star(n))}">${icon('star')}</button>`).join('') + `</div><div class="srow2"><span>${esc(w.rate.notGood)}</span><span>${esc(w.rate.veryGood)}</span></div>`;
  return (
    open('rate', o, 'ask') +
    head(o, 'rate', 'heart', w.rate.kicker) +
    pane('ask', title(o, 'rate', w.rate.title) + stars) +
    pane('good', `<h2 class="cct" id="${o.p}cc-rate-h-good">${esc(w.rate.goodTitle)}</h2>` + stars + `<p class="ccp">${esc(w.rate.goodBody)}</p><p class="ccl">${esc(w.rate.goodNote)}</p>` + noteBox(w.rate.goodPlaceholder, w.rate) + button({ label: w.rate.goodSend, kind: 'p', icon: 'chat', a: 'note', to: 'thanks' })) +
    pane('low', `<h2 class="cct" id="${o.p}cc-rate-h-low">${esc(w.rate.lowTitle)}</h2>` + stars + `<p class="ccp">${esc(w.rate.lowBody(doctor))}</p>` + noteBox(w.rate.placeholder, w.rate) + button({ label: w.rate.send, kind: 'p', icon: 'chat', a: 'note', to: 'thanks' }) + `<p class="cch">${esc(w.rate.private)}</p>`) +
    pane('thanks', `<h2 class="cct" id="${o.p}cc-rate-h-thanks">${esc(w.rate.thanksTitle)}</h2><p class="ccp">${esc(w.rate.thanksBody)}</p>`) +
    `</section>`
  );
}

/**
 * "Share your experience": the Google and Facebook buttons a Pro dentist's finished patient sees (only the links the dentist filled; for anyone else the facts hold none and this is empty). EVERY patient who finishes
 * sees them: no rating, however low, hides a button (Google and Facebook forbid sending only the happy ones to public reviews). Gentle prompts are chips that copy a STARTER phrase the patient finishes in their own
 * words, never a ready-made review. "Tell the doctor privately first" is an extra door beside the public buttons, not instead of them.
 */
function shareBlock(o: CardsOptions): string {
  const google = o.facts.review;
  const fb = o.facts.reviewFb ?? '';
  if (!google && !fb) return '';
  const w = retentionWords(o.lang).done.share;
  const doctor = o.content.clinic.doctor;
  const chips = w.prompts.map((p, i) => `<button type="button" class="chip" data-a="prompt" data-v="${i}">${esc(p.trim())}</button>`).join('');
  const privateTo = o.wa(w.privateMsg(doctor));
  return (
    `<div class="share"><h3 class="ccl">${esc(w.title)}</h3><p class="ccp">${esc(w.body)}</p>` +
    `<p class="cch2s">${esc(w.promptsHint)}</p><div class="chips">${chips}</div>` +
    (google ? link({ label: w.google, href: google, kind: 'p', icon: 'star', a: 'review_google' }) : '') +
    (fb ? link({ label: w.facebook, href: fb, kind: google ? 'o' : 'p', icon: 'star', a: 'review_facebook' }) : '') +
    `<p class="cch">${esc(w.noPressure)}</p>` +
    (privateTo ? link({ label: w.privateFirst(doctor), href: privateTo, kind: 'q', icon: 'chat', a: 'care_wa' }) : '') +
    `</div>`
  );
}

/** The celebration when the treatment is finished. */
function doneCard(o: CardsOptions): string {
  const fin = o.facts.finished;
  if (!fin || !o.facts.on.finished) return '';
  const w = retentionWords(o.lang);
  const name = o.content.firstName;
  const nums: string[] = [];
  if (fin.months > 0) nums.push(`<div><b>${fin.months}</b><span>${esc(w.done.months)}</span></div>`);
  if (fin.visits > 0) nums.push(`<div><b>${fin.visits}</b><span>${esc(w.done.visits)}</span></div>`);
  nums.push(`<div><b>${esc(w.done.steps(fin.steps, fin.steps))}</b><span>${esc(o.lang === 'ar' ? 'خطوات' : 'steps')}</span></div>`);
  const clinic = o.content.clinic.name;
  const friendText = `${w.done.friendMsg(clinic)}${o.content.whatsapp ? ` https://wa.me/${o.content.whatsapp.replace(/\D/g, '')}` : ''}`;
  return (
    open('done', o, 'x', 'ok', false) +
    head(o, 'done', 'award', w.done.kicker) +
    title(o, 'done', w.done.title(name)) +
    `<p class="ccp">${esc(w.done.body)}</p>` +
    (o.pair ? `<div class="pairw">${o.pair}</div>` : '') +
    `<div class="nums">${nums.join('')}</div>` +
    `<h3 class="ccl">${esc(w.done.keep)}</h3><p class="ccp">${esc(w.done.keepBy[o.facts.group])}</p>` +
    shareBlock(o) +
    `<a class="friend" href="${esc(`https://wa.me/?text=${encodeURIComponent(friendText)}`)}" target="_blank" rel="noopener">${icon('share')}<span><b>${esc(w.done.friend)}</b>${esc(w.done.friendBody)}</span></a>` +
    `</section>`
  );
}

/** The "Notify me" card: ask, the iPhone guide, on, or blocked. The parent picks the pane. */
function notifyCard(o: CardsOptions): string {
  if (!o.facts.on.notify) return '';
  const w = retentionWords(o.lang);
  const n = w.notify;
  const guide =
    `<ol class="gsteps"><li><span class="gn">1</span><div><b>${esc(n.steps[0])}</b><div class="mock bar"><span>‹</span><span>›</span><span class="ring2">${icon('upload')}</span><span>▢</span><span>…</span></div></div></li>` +
    `<li><span class="gn">2</span><div><b>${esc(n.steps[1])}</b><div class="mock list"><span>${esc(o.lang === 'ar' ? 'نسخ' : 'Copy')}</span><span class="sel">${esc(n.addHome)}${icon('plus')}</span></div></div></li>` +
    `<li><span class="gn">3</span><div><b>${esc(n.steps[2])}</b></div></li></ol>`;
  return (
    open('notify', o, 'ask') +
    head(o, 'notify', 'bell', n.kicker) +
    pane('ask', title(o, 'notify', n.title) + `<p class="ccp">${esc(n.body)}</p>` + button({ label: n.yes, kind: 'p', icon: 'bell', a: 'notify_on' }) + button({ label: n.no, kind: 'q', a: 'notify_later', to: 'gone' }) + `<p class="cch">${esc(n.fine)}</p>`) +
    pane('guide', `<h2 class="cct" id="${o.p}cc-notify-h-guide">${esc(n.guideTitle)}</h2><p class="ccp">${esc(n.guideBody)}</p>${guide}`) +
    pane('on', `<h2 class="cct" id="${o.p}cc-notify-h-on">${esc(n.onTitle)}</h2><p class="ccp">${esc(n.onBody)}</p>` + button({ label: n.off, kind: 'q', a: 'notify_off' })) +
    pane('blocked', `<h2 class="cct" id="${o.p}cc-notify-h-blocked">${esc(n.blockedTitle)}</h2><p class="ccp">${esc(n.blockedBody)}</p>`) +
    pane('busy', `<p class="ccp">${esc(n.working)}</p>`) +
    `</section>`
  );
}

/** Every card of one language's copy of the page, in the three places the template puts them. */
export function retentionCards(o: CardsOptions): Cards {
  return {
    top: doneCard(o) + todayCard(o) + careCard(o) + lateCard(o) + rateCard(o),
    afterProgress: nextCard(o) + notifyCard(o),
    visit: visitCard(o),
  };
}

/** The states each card can be in (for the CSS that shows the panes of the state). */
const STATES = ['x', 'ask', 'plain', 'yes', 'pick', 'late', 'fine', 'pain', 'call', 'good', 'low', 'thanks', 'guide', 'on', 'blocked', 'busy'];

/** The styles of the cards. They use the page's own variables, so light and dark and both directions come for free. */
export const RETENTION_CSS =
  '.cc{--onok:#fff;border-inline-start:6px solid var(--accent-fill)}' +
  '@media (prefers-color-scheme:dark){.cc{--onok:#04231A}}' +
  '.cc[hidden]{display:none}.cc[data-s=gone]{display:none}.cc.warm{background:var(--warn-soft);border-color:var(--warn)}.cc.ok{background:var(--ok-soft);border-color:var(--ok)}' +
  '.cc [data-p],.cc [data-dd]{display:none}' +
  STATES.map((s) => `.cc[data-s="${s}"] [data-p~="${s}"]{display:block}`).join('') +
  '.cc[data-day="1"] [data-dd="1"],.cc[data-day="3"] [data-dd="3"],.cc[data-day="7"] [data-dd="7"]{display:block}' +
  '.cc.warm .cck,.cc.warm .cl{color:var(--warn)}.cc.ok .cck{color:var(--ok)}' +
  '.cck{display:flex;align-items:center;gap:8px;margin:0 0 8px;color:var(--accent);font-weight:700;font-size:17px;line-height:1.3}' +
  '.ci{width:22px;height:22px;flex:none}' +
  '.cct{margin:0 0 6px;font-size:24px;line-height:1.3}' +
  '.ccs{margin:0 0 8px;color:var(--ink2);font-size:17px}' +
  '.ccl{margin:14px 0 4px;font-size:16px;font-weight:700;color:var(--ink2)}' +
  '.ccp{margin:0 0 12px}.ok-t{display:flex;gap:10px;align-items:flex-start;color:var(--ok);font-weight:700}' +
  '.cch{margin:8px 0 0;text-align:center;color:var(--ink2);font-size:16px}' +
  '.cc .lines{margin-block-end:6px}' +
  '.cb{display:flex;align-items:center;justify-content:center;gap:10px;box-sizing:border-box;width:100%;min-height:56px;margin-block-start:10px;padding:12px 18px;border:2px solid var(--accent-fill);border-radius:14px;background:var(--card);color:var(--accent);font:inherit;font-size:19px;font-weight:700;line-height:1.25;text-align:center;text-decoration:none;cursor:pointer}' +
  '.cb.p{background:var(--accent-fill);color:var(--on-accent)}.cb.g{background:var(--ok);border-color:var(--ok);color:var(--onok)}.cb.q{border-color:var(--line);color:var(--ink2)}' +
  '.cb:focus-visible,.cl:focus-visible,.star:focus-visible,.fb2:focus-visible,.friend:focus-visible{outline:3px solid var(--accent);outline-offset:3px}' +
  '.cl{border:0;background:none;color:var(--accent);font:inherit;font-size:16px;text-decoration:underline;cursor:pointer;min-height:44px;padding:0 8px}' +
  '.picks .cb{justify-content:flex-start}.cc[data-pick=earlier] .picks [data-pk=earlier],.cc[data-pick=later] .picks [data-pk=later],.cc[data-pick=other_day] .picks [data-pk=other_day]{background:var(--now-soft)}' +
  '[data-p~=pick] a[data-pk]{display:none}.cc[data-pick=earlier] a[data-pk=earlier],.cc[data-pick=later] a[data-pk=later],.cc[data-pick=other_day] a[data-pk=other_day]{display:flex}' +
  '.feel{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-block:8px}' +
  '.fb2{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:96px;padding:10px 6px;border:2px solid var(--line);border-radius:14px;background:var(--card);color:var(--accent);font:inherit;font-size:16px;font-weight:700;line-height:1.25;text-align:center;cursor:pointer}' +
  '.fb2 .ci{width:28px;height:28px}' +
  '.cch2{display:flex;align-items:center;gap:12px;margin-block-end:6px}.cch2 .cct{margin:0}.bub{display:grid;place-items:center;flex:none;width:48px;height:48px;border-radius:50%;background:var(--card);color:var(--warn)}.cc[data-s=fine] .bub{color:var(--ok)}' +
  '.cc[data-s=fine]{background:var(--ok-soft);border-color:var(--ok)}.cc[data-s=pain],.cc[data-s=call]{background:var(--warn-soft);border-color:var(--warn)}' +
  '.stars{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-block:8px 4px}' +
  '.star{display:grid;place-items:center;min-height:56px;border:2px solid var(--line);border-radius:14px;background:var(--card);color:var(--accent);cursor:pointer}.star .ci{width:28px;height:28px}' +
  [1, 2, 3, 4, 5].map((n) => `.cc[data-r="${n}"] .star:nth-child(-n+${n}){background:var(--now-soft);border-color:var(--accent-fill)}.cc[data-r="${n}"] .star:nth-child(-n+${n}) .ci{fill:currentColor}`).join('') +
  '.srow2{display:flex;justify-content:space-between;color:var(--ink2);font-size:15px;margin-block-end:8px}' +
  '.cc[data-s=good]{background:var(--ok-soft);border-color:var(--ok)}.cc[data-s=low]{background:var(--warn-soft);border-color:var(--warn)}' +
  '.cn{box-sizing:border-box;display:block;width:100%;margin-block-end:4px;padding:12px 14px;border:2px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink);font:inherit;font-size:18px;resize:vertical}' +
  '.ck{display:flex;gap:12px;align-items:center;box-sizing:border-box;min-height:56px;margin-block:8px 4px;padding:10px 14px;border:2px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink);font-size:17px;line-height:1.35;cursor:pointer}.cs{flex:none;width:28px;height:28px;margin:0;accent-color:var(--accent-fill)}.cs:focus-visible{outline:3px solid var(--accent);outline-offset:3px}.cch3{margin:0 0 6px;color:var(--ink2);font-size:15px}' +
  '.cch2s{margin:0 0 4px;color:var(--ink2);font-size:16px}.chips{display:flex;flex-wrap:wrap;gap:8px;margin-block:6px 4px}.chip{min-height:44px;padding:8px 16px;border:1px solid var(--line);border-radius:999px;background:var(--card);color:var(--ink);font:inherit;font-size:17px;cursor:pointer}.chip:focus-visible{outline:3px solid var(--accent);outline-offset:3px}' +
  '.pairw{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-block:12px}.pairw figure{margin:0}' +
  '.nums{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-block:12px}.nums div{display:flex;flex-direction:column;align-items:center;padding:10px 4px;border-radius:12px;background:var(--card);text-align:center}.nums b{font-size:24px;line-height:1.2;color:var(--ok)}.nums span{font-size:15px;color:var(--ink2)}' +
  '.friend{display:flex;gap:12px;align-items:flex-start;margin-block-start:12px;padding:14px;border:1px solid var(--line);border-radius:14px;background:var(--card);color:var(--ink);text-decoration:none}.friend .ci{margin-block-start:2px;color:var(--ok)}.friend b{display:block}' +
  '.gsteps{display:flex;flex-direction:column;gap:14px;margin:12px 0 0;padding:0;list-style:none}.gsteps li{display:flex;gap:12px;align-items:flex-start}.gn{display:grid;place-items:center;flex:none;width:32px;height:32px;border-radius:50%;background:var(--accent-fill);color:var(--on-accent);font-weight:700}' +
  '.mock{display:flex;align-items:center;justify-content:space-around;margin-block-start:8px;padding:8px;border:1px solid var(--line);border-radius:12px;background:var(--bg);font-weight:600;color:var(--ink2)}.mock.list{flex-direction:column;align-items:stretch;gap:6px;justify-content:flex-start}.mock.list span{padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--card)}.mock.list .sel{display:flex;justify-content:space-between;align-items:center;border:2px solid var(--accent);color:var(--ink)}.ring2{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;border:2px solid var(--accent);color:var(--accent)}' +
  '.cc-on .vstatic{display:none}';

/** Is this a kind the cards know? (Used by the parent so a damaged page can never ask for words that do not exist.) */
export const isStepKind = (v: unknown): v is StepKind => (STEP_KINDS as readonly unknown[]).includes(v);
