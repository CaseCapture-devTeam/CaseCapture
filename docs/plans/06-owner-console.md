# Branch 6 plan: the full Owner Console (admin dashboard)

> Master plan: `docs/PLAN.md`. Branches 1–5 are built and waiting for your test. This plan covers the admin side.

## Context

You want the admin account to have a **complete control board**: settings for every part of CaseCapture that dentists see, plus users, money, insights and messaging.

Today, admins only have a minimal "Payment requests" page. This plan turns `/admin` into an **Owner Console** with its own menu. It has four jobs:
- Manage the business: users, subscriptions, plans, payments and trial rules.
- Control the product: every specialty's content, the export designs per plan, and feature switches.
- Grow the business: insights, announcements, email campaigns and WhatsApp contact.
- Run it safely: a staff team with roles, two-step login, and a full audit trail.

**The privacy rule stays:** the console shows dentists' accounts and anonymous usage, but **never** patient data.

## Your decisions (from the pop-ups)

| Topic | Decision |
|---|---|
| Content control | **Full.** You can edit specialties, suggestion chips, photo categories, case types, plan rows, and which designs each plan gets. Changes are **published to every dentist's app** on their next sync, and still work offline after that. |
| Admin team | **Owner plus staff with roles.** Every action is logged with who did it. |
| Messaging | In-app announcements and banners, email campaigns to segments, WhatsApp quick-contact, and push notifications prepared for the future mobile app. |

## The Owner Console: sections

1. **Overview:** today's numbers at a glance.
   - New dentists, active dentists (7 and 30 days) and paying dentists.
   - Revenue this month and trial → paid conversion.
   - Pending payment requests and subscriptions expiring in 7 days.
   - Sync health.
   - Each card links to its details.
2. **Insights (marketing):**
   - Specialties ranked by dentists, cases and exports, most to least used.
   - Funnel: registered → first case → first export → paid.
   - Weekly retention cohorts, and revenue by month and plan.
   - Export formats and feature usage (OCR, web page, templates).
   - Busiest days and hours, and device types.
   - **Governorate / city / main specialty**, from new optional profile questions asked once after signup.
   - **Automatic suggestions**, e.g. "32 trial dentists used 3/3 this week: send an offer", or "Endodontics exports are low: improve that template".
3. **Users:** a searchable table filtered by plan, status, specialty, governorate, last active and cases used, with CSV export.
4. **User detail (full screen):**
   - **Profile:** name, phone, email, verified, city, specialty, joined.
   - **Activity timeline:** logins, cases created and exported, requests, plan changes, devices and admin actions. It needs a new login-events log.
   - **Subscriptions** (current, scheduled, history) and **payment requests** with receipts.
   - **Case list:** specialty, case type, dates, formats, photo and slide counts. No patient info.
   - **Quota:** trial, monthly and bonus.
   - **Devices and sessions.**
   - **Private notes.**
   - **Actions:**
     - Message on WhatsApp, and send a password-reset link.
     - Log out all devices, suspend or reactivate.
     - Give a plan or extend it, add bonus cases, and change this dentist's trial limit.
     - Delete the account (owner only, confirmed twice).
5. **Payment requests:** the page that exists today, upgraded with filters, search by reference code and bulk approve.
6. **Subscriptions:** every active, scheduled and expired subscription, with filters and an "expiring soon" view.
7. **Plans and packs:**
   - Create, edit, reorder and archive plans (names in English and Arabic, monthly and yearly prices, cases per month, features, badge).
   - The same for extra-case packs.
   - A **design access matrix:** which themes, layout styles, web-page styles, fonts and motion styles each plan can use.
8. **Content (the dental content, published to all apps):**
   - **Specialties:** turn each one on or off, reorder them, and set names (English/Arabic), icon and description.
   - **Specialty editor, in tabs:**
     - problem-list columns with their suggestion chips
     - treatment phases
     - treatment-plan rows with their options and "why" reasons
     - key findings, chief complaints
     - photo categories and the shot checklist
     - case types, clinical widgets
   - Chip lists can be edited in place: add, remove, reorder.
   - **Draft → Publish** with a version number, **preview**, a **change note**, and **one-click rollback** to any earlier version.
   - **Import and export as a file**, for backups or bulk editing.
   - **Export defaults:** default theme, design and slide language, and the watermark text for plans that have a watermark.
9. **Messaging:**
   - **Announcements:** an in-app banner or a pop-up message for everyone or a segment. English and Arabic, start and end dates, dismissible or not, optional button link.
   - **Email campaigns:**
     - Choose a segment, write the message in English and Arabic, preview it, send a test, then send.
     - Every marketing email has an **unsubscribe** link, and each dentist has email preferences. This is a legal requirement for marketing emails.
     - Sending is throttled, with delivery counts.
   - **Segments** are saved filters (e.g. "Trial, used 3/3", "Orthodontists in Cairo", "Expiring in 7 days") that you can reuse.
   - **Push notifications:** the channel is prepared now and switched on with the mobile app.
10. **Settings:**
    - **Payments:** InstaPay (IPA, link, holder, QR image) and Vodafone Cash (number, holder), with instructions in English and Arabic.
    - **Trial and limits:** free cases, the counting rule (on export or on creation), and offline grace days.
    - **Features on/off for everyone:** OCR, web-page export, templates, backup, Google Drive (later).
    - **Registration:** open or closed; email verification required or optional.
    - **Support:** WhatsApp number, support email, and help/FAQ text.
    - **Legal:** Terms and Privacy pages in English and Arabic (shown in the app and at signup).
    - **Maintenance banner.**
11. **Team:**
    - Invite staff by email and assign a role, or remove them.
    - **Roles:**
      - **Owner:** everything, including the team and the danger zone.
      - **Manager:** everything except the team and the danger zone.
      - **Payments:** requests and subscriptions.
      - **Support:** users (view, notes, reset links, extend a trial).
      - **Content:** the content editor.
      - **Marketing:** insights, announcements, campaigns and segments.
      - **Viewer:** read-only.
    - The owner can adjust what each role is allowed to do.
12. **Audit log:** every admin action: who, what, when and before → after, **including who viewed which dentist's profile**. It can be searched and exported.

**Security for the console:**
- **Two-step login is required for all admin and staff accounts** (authenticator app).
- Admin sessions are shorter.
- Every page and action is checked against the person's permissions on the server, not just hidden in the screen.

## How content reaches dentists' apps

- The server stores the content as **published versions**: a validated JSON document per section, with the version number, a change note and who published it.
- The app downloads the latest version during sync (`GET /v1/content?since=<version>`, only when it has changed) and keeps it on the device.
- **Offline and first run keep working**, because the built-in content stays as the fallback.
- A dentist's own learned chips still sit on top, so personal learning isn't lost.
- Validation is shared between the server and the app, so a bad edit can't break any app. Rollback republishes an earlier version.

## Build order (three branches, each tested by you before merging)

| Branch | Contents |
|---|---|
| **6a `feat/admin-core`** | Console layout and menu; team and roles; two-step login; audit log; Overview; Users and User detail (timeline, sessions, actions); Payment requests (upgraded); Subscriptions; Plans and packs; Settings (payments with QR upload, trial and limits, features, registration, support, legal, maintenance). Adds a login-events log and optional profile questions. |
| **6b `feat/admin-content`** | Content versions API and publishing; specialty editor with chip editors; design access matrix per plan; export defaults; app-side download, cache and merge; preview and rollback. |
| **6c `feat/admin-growth`** | Insights and automatic suggestions; saved segments; announcements and banners (in the app too); email campaigns with unsubscribe and preferences; WhatsApp quick-contact everywhere; a notification channel ready for push. |

Each branch follows your rule: Sonnet builds the server, then the screens; Opus reviews security, permissions and privacy and tests in the browser; then it's committed and uploaded with your checklist. **Nothing is merged without your test.**

## Verification

- **Server tests:**
  - Every console endpoint refuses users without that permission (e.g. a Payments staff member can't edit content).
  - Every admin action writes an audit row, including profile views.
  - Two-step login is enforced.
  - Content publishing: a bad document is rejected, versions increase, and rollback works.
  - Segments select the right dentists.
  - An unsubscribed dentist gets no campaign emails.
  - Insights numbers are checked against seeded data.
- **App tests:**
  - Content download, cache and merge: offline and first run use the built-in content, and the dentist's learned chips are kept.
  - Announcement targeting and dismissal.
- **Browser, full journey:**
  1. The owner invites a Payments staff member, who logs in with two-step login and can only see payments.
  2. The owner edits the Orthodontics chips and publishes; the dentist's app shows them after sync. Roll back.
  3. The owner restricts a web-page style to Pro; a Basic dentist sees it locked.
  4. The owner changes the trial to 5 cases; the dentist's counter updates.
  5. Create a segment "trial 3/3" and send an announcement and a test email.
  6. Open a dentist's full profile and check the timeline, cases and subscriptions; the view is recorded in the audit log.
  7. Check it in Arabic, dark mode, and on a tablet and phone.
