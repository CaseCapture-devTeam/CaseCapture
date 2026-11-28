/* global self, URL */
/*
 * Phone notifications for every dentist (standard Web Push): team cases, replies of our support team, payments and the plan, rewards and invitations. This is a plain script, loaded INTO the generated service worker by
 * `workbox.importScripts` (apps/web/vite.config.ts), so it has no imports and must stay ES2017-safe.
 *
 * What it does:
 *  - push                    : something happened (a colleague acted on a shared case, support replied, a payment was decided ...). Words it from the notice type
 *                              (the payload carries no text), shows ONE notification per case for team notices and per type for the rest (the tag), with the phone's
 *                              own sound and a short vibration; or, when a window of the app is open and in front, tells that window instead (it plays its own chime).
 *  - notificationclick       : brings the app to the front and opens the place the notice is about; opens a new window when none is open. ALWAYS on the main
 *                              address (MAIN_ORIGIN), even if this worker runs on another address.
 *  - pushsubscriptionchange  : the browser replaced the subscription; subscribes again and tells an open window (the app registers the new one
 *                              with the server; with no window open it does so the next time the app starts).
 *
 * Privacy: a payload holds only the notice type and the language, and for a team notice the team-case id, the colleague's name, the entry kind and the stage id of a
 * mention (a stage naming carries the colleague's name too; packages/shared/src/push.ts). Never a comment, a stage title, a tooth, a patient, an amount, a plan, the note
 * of a rejected payment or a support message. The team sentences are COPIES of the bell's (features/billing/notifications.ts `SHARED_WORDS`), the account sentences say
 * the same as the bell in fewer words, and `pushLink` is a copy of the one in packages/shared/src/push.ts; apps/web/src/features/push/pushSw.test.ts fails when they drift.
 */
(function () {
  'use strict';

  var WORDS = {
    en: {
      who: function (name) {
        return name ? 'Dr ' + name : 'A colleague';
      },
      shared_invited: '{who} invited you to a shared case.',
      shared_joined: '{who} joined your shared case.',
      comment: '{who} commented on a shared case.',
      step: '{who} updated a step on a shared case.',
      proposal: '{who} suggested a change on a shared case.',
      decision: '{who} answered a suggestion on a shared case.',
      photo: '{who} added a photo to a shared case.',
      chart: '{who} updated the tooth chart on a shared case.',
      other: '{who} was active on a shared case.',
      shared_removed: 'A shared case is no longer available to you.',
      shared_turn: "It's your turn. {who} finished a stage on a shared case.",
      shared_mention: '{who} mentioned you in a comment.',
      shared_suggested: '{who} suggests adding a colleague to your case.',
      support_reply: 'Our support team replied to you.',
      payment_approved: 'Your payment was approved.',
      payment_rejected: 'Your payment was not accepted. Open CaseCapture to see why.',
      subscription_expiring: 'Your plan ends soon.',
      level_reached: 'You reached a new level.',
      referral_reward: 'Your invitation reward has arrived.',
      stage_specialist: '{who} named you specialist for a stage.',
      team_promoted: 'Your staff role changed.',
      share_signup: 'A colleague joined from a case you shared.',
      share_updated: '{who} updated a case you follow.',
      share_ask: 'New question about a shared case.',
      patient_answer: 'A patient answered on their page.',
      patient_call: 'A patient asked you to call.',
      patient_low: 'A patient left a low rating or some pain. Please look.',
      patient_news: 'News about your treatment',
      generic: 'Something new on CaseCapture.',
    },
    ar: {
      who: function (name) {
        return name ? 'د. ' + name : 'أحد الزملاء';
      },
      shared_invited: '{who} دعاك إلى حالة مشتركة.',
      shared_joined: '{who} انضم إلى حالتك المشتركة.',
      comment: '{who} علّق على حالة مشتركة.',
      step: '{who} حدّث خطوة في حالة مشتركة.',
      proposal: '{who} اقترح تعديلًا في حالة مشتركة.',
      decision: '{who} ردّ على اقتراح في حالة مشتركة.',
      photo: '{who} أضاف صورة إلى حالة مشتركة.',
      chart: '{who} حدّث مخطط الأسنان في حالة مشتركة.',
      other: '{who} لديه نشاط في حالة مشتركة.',
      shared_removed: 'لم تعد إحدى الحالات المشتركة متاحة لك.',
      shared_turn: 'حان دورك. {who} أنهى مرحلة في حالة مشتركة.',
      shared_mention: 'أشار إليك {who} في تعليق.',
      shared_suggested: 'يقترح {who} إضافة زميل إلى حالتك.',
      support_reply: 'ردّ عليك فريق الدعم لدينا.',
      payment_approved: 'تمت الموافقة على دفعتك.',
      payment_rejected: 'لم تتم الموافقة على دفعتك. افتح CaseCapture لمعرفة السبب.',
      subscription_expiring: 'باقتك على وشك الانتهاء.',
      level_reached: 'وصلت إلى مستوى جديد.',
      referral_reward: 'وصلتك مكافأة دعوتك.',
      stage_specialist: '{who} اختارك أخصائيًا لإحدى المراحل.',
      team_promoted: 'تغيّر دورك في الفريق.',
      share_signup: 'انضم زميل من حالة شاركتها.',
      share_updated: '{who} حدّث حالة تتابعها.',
      share_ask: 'سؤال جديد عن حالة مشاركة.',
      patient_answer: 'أجاب أحد المرضى على صفحته.',
      patient_call: 'طلب منك أحد المرضى أن تتصل به.',
      patient_low: 'ترك أحد المرضى تقييمًا منخفضًا أو ذكر ألمًا. من فضلك تابعه.',
      patient_news: 'جديد عن علاجك',
      generic: 'هناك جديد في CaseCapture.',
    },
  };

  /** A failure that is expected and harmless: nothing to do but carry on (returns `fallback`). */
  function ignore(_error, fallback) {
    return fallback;
  }

  var TEAM_TYPES = ['shared_activity', 'shared_mention', 'shared_turn', 'shared_invited', 'shared_joined', 'shared_suggested', 'shared_removed'];
  var ACCOUNT_TYPES = ['support_reply', 'payment_approved', 'payment_rejected', 'subscription_expiring', 'level_reached', 'referral_reward', 'stage_specialist', 'team_promoted', 'share_signup', 'share_updated', 'share_ask', 'patient_answer', 'patient_call', 'patient_low'];
  // A patient's phone gets ONE kind of push: {type, page, lang}. The clinic's name and the page's address are on the phone itself (cache below), never in the push.
  var PAGE_ID_RE = /^[A-Za-z0-9_-]{16}$/;
  var PATIENT_STORE = 'cc-patient-pages';
  var PATIENT_VIBRATE = [200, 100, 200, 100, 200];
  var ENTRY_KINDS = ['step', 'comment', 'proposal', 'decision', 'photo', 'chart'];
  var STAGE_ID_RE = /^[A-Za-z0-9_:-]{1,40}$/;
  var INVITE_ID_RE = /^[A-Za-z0-9_-]{16}$/;
  var TITLE_RE = /^(dr|doctor|prof|د|دكتور|دكتورة|الدكتور|الدكتورة|أ\.د)\.?\s+/i;
  // The picture of a notification: our mark drawn larger and bolder than in the app icon, so it reads at the small size a phone shows it.
  var ICON = '/notify-256.png';
  // The small mark in the phone's status bar: Android paints it in one colour from its shape, so it must be white on a transparent square
  // (the full-colour icon would show as a plain square there).
  var BADGE = '/badge-96.png';
  var SHARED_LIST = '/cases/shared';
  // The ONE address a tap opens, whichever address this worker happens to run on (a worker left over on a test address must never open that address).
  var MAIN_ORIGIN = 'https://casecapture.pro';
  // Where a tap goes when the push cannot be read: Home.
  var HOME = '/';
  // A short double buzz; the phone's own notification sound plays too (a notification is never created "silent").
  var VIBRATE = [120, 60, 120];

  /** A name without its leading title, so "Dr {name}" never reads "Dr Dr Sara" (the same rule as `plainName` in src/lib/text.ts). */
  function plainName(name) {
    var out = String(name || '').trim();
    for (var i = 0; i < 2 && TITLE_RE.test(out); i += 1) out = out.replace(TITLE_RE, '');
    return out || String(name || '').trim();
  }

  function deviceLang() {
    var l = (self.navigator && self.navigator.language) || '';
    return String(l).toLowerCase().indexOf('ar') === 0 ? 'ar' : 'en';
  }

  /** Where a tap goes: a copy of `pushLink` (packages/shared/src/push.ts), which equals where the bell sends the same notice. */
  function pushLink(p) {
    if (p.type === 'support_reply') return '/?support=1';
    if (p.type === 'stage_specialist') return '/cases';
    if (p.type === 'team_promoted') return '/admin';
    if (p.type === 'share_signup') return '/';
    if (p.type === 'share_updated') return '/cases';
    if (p.type === 'share_ask') return '/cases';
    if (p.type === 'patient_low') return '/feedback';
    if (p.type === 'patient_answer' || p.type === 'patient_call') return '/cases';
    if (ACCOUNT_TYPES.indexOf(p.type) >= 0) return '/subscription';
    if (!p.teamCaseId) return SHARED_LIST;
    var base = '/cases/shared/' + encodeURIComponent(p.teamCaseId);
    if (p.type === 'shared_removed') return SHARED_LIST;
    if (p.type === 'shared_invited' && typeof p.inviteId === 'string' && INVITE_ID_RE.test(p.inviteId)) return base + '?invite=' + p.inviteId;
    if (p.type === 'shared_mention') return p.stageId ? base + '?tab=journey&comments=' + encodeURIComponent(p.stageId) : base + '?tab=journey';
    if (p.type === 'shared_activity') return base + '?tab=activity';
    return base + '?tab=overview';
  }

  /** The one sentence of a notification, in the payload's language. */
  function sentenceOf(p) {
    var w = WORDS[p.lang === 'ar' ? 'ar' : 'en'];
    var line = p.type === 'shared_activity' ? w[ENTRY_KINDS.indexOf(p.kind) >= 0 ? p.kind : 'other'] : w[p.type];
    return line.replace('{who}', function () {
      return w.who(p.fromName ? plainName(p.fromName) : '');
    });
  }

  /** The payload of a push, or null when it is missing, not JSON, or not one of ours. Never throws. */
  function readPayload(event) {
    try {
      if (!event || !event.data) return null;
      var raw = event.data.json();
      if (!raw || typeof raw !== 'object') return null;
      var lang = raw.lang === 'ar' ? 'ar' : 'en';
      if (raw.type === 'patient_news') return typeof raw.page === 'string' && PAGE_ID_RE.test(raw.page) ? { type: 'patient_news', page: raw.page, lang: lang } : null;
      if (ACCOUNT_TYPES.indexOf(raw.type) >= 0) {
        // Nothing but the type and the language, and the colleague's name for a stage naming. Anything else the payload carries is ignored.
        return { type: raw.type, fromName: (raw.type === 'stage_specialist' || raw.type === 'share_updated') && typeof raw.fromName === 'string' ? raw.fromName.slice(0, 120) : '', lang: lang };
      }
      if (TEAM_TYPES.indexOf(raw.type) < 0 || typeof raw.teamCaseId !== 'string' || !raw.teamCaseId) return null;
      return {
        type: raw.type,
        teamCaseId: raw.teamCaseId.slice(0, 64),
        fromName: typeof raw.fromName === 'string' ? raw.fromName.slice(0, 120) : '',
        kind: typeof raw.kind === 'string' ? raw.kind.slice(0, 20) : undefined,
        stageId: typeof raw.stageId === 'string' && STAGE_ID_RE.test(raw.stageId) ? raw.stageId : undefined,
        inviteId: typeof raw.inviteId === 'string' && INVITE_ID_RE.test(raw.inviteId) ? raw.inviteId : undefined,
        lang: lang,
      };
    } catch (e) {
      return ignore(e, null);
    }
  }

  /**
   * Apple's browsers insist that every push shows a notification (a few silent ones and the subscription is cancelled), so there the "app is in front"
   * shortcut is not used. Chrome, Edge and Firefox allow it.
   */
  function insistsOnNotification() {
    var ua = String((self.navigator && self.navigator.userAgent) || '');
    if (/iPhone|iPad|iPod/.test(ua)) return true;
    return /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|Android|Firefox\//.test(ua);
  }

  async function windows() {
    try {
      return await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    } catch (e) {
      return ignore(e, []);
    }
  }

  /** What this phone remembers about a patient's page (the clinic's name and the page's address with its key), or null. It never leaves the phone. */
  async function patientRecord(page) {
    try {
      var cache = await self.caches.open(PATIENT_STORE);
      var hit = await cache.match('/__pp/' + page);
      return hit ? await hit.json() : null;
    } catch (e) {
      return ignore(e, null);
    }
  }

  /** The path (with the key after the #) a tap on a patient notification opens: only an address inside this site. */
  function patientUrl(rec, page) {
    try {
      var u = new URL(rec && rec.url, self.location.origin);
      if ((u.origin === self.location.origin || u.origin === MAIN_ORIGIN) && u.pathname.indexOf('/p/' + page) === 0) return u.pathname + u.search + u.hash;
    } catch (e) {
      ignore(e);
    }
    return '/p/' + page;
  }

  /** A patient's "News about your treatment": always shown (the patient page never listens), titled with the clinic's name from this phone, opening the page. */
  async function onPatientPush(payload) {
    // A copy of this page that is open on the phone learns of the news at once and fetches the newer page (it never needs a reload; the key stays in its address).
    var open = await windows();
    open.forEach(function (c) {
      try {
        if (String(c.url).indexOf('/p/' + payload.page) >= 0) c.postMessage({ type: 'cc-patient-news', page: payload.page });
      } catch (e) {
        ignore(e); // a window that is going away
      }
    });
    var rec = await patientRecord(payload.page);
    var clinic = rec && typeof rec.clinic === 'string' ? rec.clinic.slice(0, 60) : '';
    await self.registration.showNotification(clinic || 'CaseCapture', {
      body: WORDS[payload.lang === 'ar' ? 'ar' : 'en'].patient_news,
      icon: ICON,
      badge: BADGE,
      dir: payload.lang === 'ar' ? 'rtl' : 'ltr',
      lang: payload.lang,
      tag: 'patient-' + payload.page,
      renotify: true,
      requireInteraction: true,
      vibrate: PATIENT_VIBRATE,
      data: { url: patientUrl(rec, payload.page) },
    });
  }

  async function onPush(event) {
    var payload = readPayload(event);
    if (payload && payload.type === 'patient_news') {
      await onPatientPush(payload);
      return;
    }
    var list = await windows();
    if (payload) {
      // Every open window learns of it at once (the bell refreshes without waiting for the next look at the server).
      list.forEach(function (c) {
        try {
          c.postMessage({ type: 'cc-push', payload: payload });
        } catch (e) {
          ignore(e); // a window that is going away
        }
      });
      var inFront = list.some(function (c) {
        return c.focused === true && c.visibilityState === 'visible';
      });
      if (inFront && !insistsOnNotification()) return;
    }
    var lang = payload ? payload.lang : deviceLang();
    var options = {
      body: payload ? sentenceOf(payload) : WORDS[lang].generic,
      icon: ICON,
      badge: BADGE,
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      lang: lang,
      // One notification per case for a team notice, one per type for the rest; a new one with the same tag still alerts (renotify). Never `silent`.
      tag: payload ? (payload.teamCaseId ? 'team-' + payload.teamCaseId : 'cc-' + payload.type) : 'cc-any',
      renotify: true,
      vibrate: VIBRATE,
      data: { url: payload ? pushLink(payload) : HOME },
    };
    await self.registration.showNotification('CaseCapture', options);
  }

  /** Only an address inside the app: a path that starts with one slash. */
  function safeUrl(url) {
    return typeof url === 'string' && url.charAt(0) === '/' && url.charAt(1) !== '/' ? url : HOME;
  }

  /** The full address of a place inside the app: always on the main address. */
  function mainUrl(path) {
    return MAIN_ORIGIN + path;
  }

  async function onClick(event) {
    var url = safeUrl(event.notification && event.notification.data && event.notification.data.url);
    // A worker that runs on any other address (a test address) cannot hand the tap to a window of the app: it opens the main address.
    if (self.location.origin !== MAIN_ORIGIN) {
      if (self.clients.openWindow) await self.clients.openWindow(mainUrl(url));
      return;
    }
    var origin = self.location.origin;
    var list = await windows();
    var ours = list.filter(function (c) {
      return String(c.url).indexOf(origin) === 0;
    });
    // Prefer the window that is in front, then a visible one, then any.
    var target =
      ours.find(function (c) {
        return c.focused === true;
      }) ||
      ours.find(function (c) {
        return c.visibilityState === 'visible';
      }) ||
      ours[0];
    // A patient's page is its own little site: open it, never post to a window as if it were the app.
    if (target && url.indexOf('/p/') !== 0) {
      try {
        if (typeof target.focus === 'function') await target.focus();
        // The app moves by its own router, so nothing reloads and nothing typed is lost.
        target.postMessage({ type: 'cc-push-click', url: url });
        return;
      } catch (e) {
        ignore(e); // fall through to a new window
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(mainUrl(url));
  }

  async function onSubscriptionChange(event) {
    try {
      var old = event.oldSubscription;
      var key = old && old.options && old.options.applicationServerKey;
      if (!event.newSubscription && key && self.registration && self.registration.pushManager) {
        await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      }
    } catch (e) {
      ignore(e); // the app tries again when it starts
    }
    var list = await windows();
    list.forEach(function (c) {
      try {
        c.postMessage({ type: 'cc-push-changed' });
      } catch (e) {
        ignore(e);
      }
    });
  }

  self.addEventListener('push', function (event) {
    event.waitUntil(
      onPush(event).catch(function () {
        // A push must show something on most browsers: say the least harmful thing.
        return self.registration.showNotification('CaseCapture', { body: WORDS[deviceLang()].generic, icon: ICON, badge: BADGE, tag: 'cc-any', vibrate: VIBRATE, data: { url: HOME } });
      }),
    );
  });
  self.addEventListener('notificationclick', function (event) {
    if (event.notification) event.notification.close();
    event.waitUntil(onClick(event).catch(ignore));
  });
  self.addEventListener('pushsubscriptionchange', function (event) {
    event.waitUntil(onSubscriptionChange(event));
  });
})();
