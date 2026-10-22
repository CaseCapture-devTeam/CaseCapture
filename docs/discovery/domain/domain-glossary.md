# Domain Glossary

> **Last updated:** 2026-10-22
> **Scope:** Business language used in CaseCapture
> **Mode:** code-only
> **Status:** code-derived, not validated by a person — see ../_discovery/assumptions-register.md

| Term | Area | Meaning | Also known as / code name | Related |
|---|---|---|---|---|
| case | cases-export | A dental clinical case with photos, notes, findings and treatment plan, stored on the device | `CaseRecord` | patient, specialty, export |
| specialty | cases-export | A dental discipline (e.g. orthodontics, endodontics) that defines templates and slide layouts | `specialty` code | case, content catalog |
| photo category | cases-export | Auto-detected classification such as X-ray, face, mouth; user corrections train the classifier | `category`, `autoCategory` | learning, corrections |
| snapshot | cases-export | A saved point-in-time copy of a case; max 20 per case | `snapshots` table | case history |
| export | cases-export | Output of a case to PPTX, PDF or HTML | `case_exported` event | formats, slide plan |
| licence card | billing-subscriptions | Signed JWT held on the device that encodes plan, limits and quota state for offline enforcement | `licenceToken` | quota, subscription |
| quota | billing-subscriptions | Allowance of cases a dentist can create/export in a period | `monthlyLimit`, `trialLimit` | plan, credits, wallet |
| cycle | billing-subscriptions | A chargeable period of a case; cycle 1 = first paid export; new cycles start after free window or photo replacement | `cycle` | quota_ledger, case_exported |
| plan | billing-subscriptions | Recurring subscription tier with price, period and feature flags | `plans` table | subscription, pack |
| pack | billing-subscriptions | One-off purchase of extra case credits | `packs` table | bonus_credits |
| credits | billing-subscriptions | Pay-as-you-go wallet balance denominated in cases/currency | `walletBalance`, `wallet_ledger` | topup, bonus |
| payment request | billing-subscriptions | A submitted receipt awaiting owner approval | `payment_requests` table | receipt, subscription |
| receipt | billing-subscriptions | Uploaded image proving a manual payment | `files` table with purpose='receipt' | payment request |
| subscription | billing-subscriptions | A purchased recurring entitlement with start/end dates and status | `subscriptions` table | plan, payment request |
| outbox | sync-usage | Device-side queue of anonymous events waiting to sync | `outbox` table | sync, events |
| fingerprint | sync-usage | Anonymous per-case metadata stored on the server (specialty, export count, formats, photo count) | `case_fingerprints` table | case, usage_events |
| event | sync-usage | One of 7 anonymous device events uploaded by sync | `SyncEvent` | outbox, usage_events |
| user | identity-auth | A registered account: dentist, owner or staff | `users` table | role, session |
| session | identity-auth | A refresh-token family tied to a device/login | `sessions` table | user, familyId |
| role | identity-auth | `'user'`, staff roles, or `'owner'`; determines permissions | `users.role` | role_permissions |
| staff MFA | identity-auth | TOTP two-step login required for staff | `staff_totp` table | recovery codes |
| admin note | admin-console | Private staff note about a dentist | `admin_notes` table | user |
| audit log | admin-console | Record of staff actions with before/after snapshots | `admin_audit_log` table | actor, target |
| content version | admin-console | A published snapshot of the specialty catalog | `content_versions` table | content_drafts |
| support thread | admin-console | A conversation between a dentist and support | `support_threads` table | support_messages |
