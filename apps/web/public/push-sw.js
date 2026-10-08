/* global self */
/*
 * Phone notifications for team cases (standard Web Push). This is a plain script, loaded INTO the generated service worker by
 * `workbox.importScripts` (apps/web/vite.config.ts), so it has no imports and must stay ES2017-safe.
 *
 * What it does:
 *  - push                    : a colleague did something on a shared case. Words it from the notice type (the payload carries no text), shows ONE
 *                              notification per case (the tag), or, when a window of the app is open and in front, tells that window instead.
 *  - notificationclick       : brings the app to the front and opens the case (or the shared list); opens a new window when none is open.
 *  - pushsubscriptionchange  : the browser replaced the subscription; subscribes again and tells an open window (the app registers the new one
 *                              with the server; with no window open it does so the next time the app starts).
 *
 * Privacy: a payload holds only the notice type, the team-case id, the colleague's name, the stage id of a mention and the language
 * (packages/shared/src/push.ts). Never a comment, a tooth or a patient. The sentences below are COPIES of the bell's (features/billing/notifications.ts
 * `SHARED_WORDS`) and `pushLink` is a copy of the one in packages/shared/src/push.ts; apps/web/src/features/push/pushSw.test.ts fails when they drift.
 */
(function () {
  'use strict';

  var WORDS = {
    en: {
      who: function (name) {
        return name ? 'Dr ' + name : 'A colleague';
      },
      shared_invited: '{who} added you to a shared case.',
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
      generic: 'Something new on a shared case.',
    },
    ar: {
      who: function (name) {
        return name ? 'د. ' + name : 'أحد الزملاء';
      },
      shared_invited: '{who} أضافك إلى حالة مشتركة.',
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
      generic: 'هناك جديد في حالة مشتركة.',
    },
  };

  /** A failure that is expected and harmless: nothing to do but carry on (returns `fallback`). */
  function ignore(_error, fallback) {
    return fallback;
  }

  var TYPES = ['shared_activity', 'shared_mention', 'shared_turn', 'shared_invited', 'shared_joined', 'shared_suggested', 'shared_removed'];
  var ENTRY_KINDS = ['step', 'comment', 'proposal', 'decision', 'photo', 'chart'];
  var STAGE_ID_RE = /^[A-Za-z0-9_:-]{1,40}$/;
  var TITLE_RE = /^(dr|doctor|prof|د|دكتور|دكتورة|الدكتور|الدكتورة|أ\.د)\.?\s+/i;
  // The picture of a notification: our mark drawn larger and bolder than in the app icon, so it reads at the small size a phone shows it.
  var ICON = '/notify-256.png';
  // The small mark in the phone's status bar: Android paints it in one colour from its shape, so it must be white on a transparent square
  // (the full-colour icon would show as a plain square there).
  var BADGE = '/badge-96.png';
  var SHARED_LIST = '/cases/shared';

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

  /** Where a tap goes: a copy of `pushLink` (packages/shared/src/push.ts). */
  function pushLink(p) {
    var base = '/cases/shared/' + encodeURIComponent(p.teamCaseId);
    if (p.type === 'shared_removed') return SHARED_LIST;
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
      if (TYPES.indexOf(raw.type) < 0 || typeof raw.teamCaseId !== 'string' || !raw.teamCaseId) return null;
      return {
        type: raw.type,
        teamCaseId: raw.teamCaseId.slice(0, 64),
        fromName: typeof raw.fromName === 'string' ? raw.fromName.slice(0, 120) : '',
        kind: typeof raw.kind === 'string' ? raw.kind.slice(0, 20) : undefined,
        stageId: typeof raw.stageId === 'string' && STAGE_ID_RE.test(raw.stageId) ? raw.stageId : undefined,
        lang: raw.lang === 'ar' ? 'ar' : 'en',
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

  async function onPush(event) {
    var payload = readPayload(event);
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
      tag: payload ? 'team-' + payload.teamCaseId : 'team-any',
      renotify: true,
      data: { url: payload ? pushLink(payload) : SHARED_LIST },
    };
    await self.registration.showNotification('CaseCapture', options);
  }

  /** Only an address inside the app: a path that starts with one slash. */
  function safeUrl(url) {
    return typeof url === 'string' && url.charAt(0) === '/' && url.charAt(1) !== '/' ? url : SHARED_LIST;
  }

  async function onClick(event) {
    var url = safeUrl(event.notification && event.notification.data && event.notification.data.url);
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
    if (target) {
      try {
        if (typeof target.focus === 'function') await target.focus();
        // The app moves by its own router, so nothing reloads and nothing typed is lost.
        target.postMessage({ type: 'cc-push-click', url: url });
        return;
      } catch (e) {
        ignore(e); // fall through to a new window
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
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
        return self.registration.showNotification('CaseCapture', { body: WORDS[deviceLang()].generic, icon: ICON, badge: BADGE, tag: 'team-any', data: { url: SHARED_LIST } });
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
