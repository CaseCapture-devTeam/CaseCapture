# Business Requirements

> **Last updated:** 2026-10-22
> **Scope:** Functional + non-functional requirements of CaseCapture, reconstructed from code
> **Mode:** code-only
> **Status:** code-derived, not validated by a person — see ../_discovery/assumptions-register.md

## Purpose & outcomes

CaseCapture lets dentists create polished clinical case presentations from photos and notes without sending patient data to the company's servers. Revenue comes from subscriptions and one-off case credits after a free trial; the owner manages accounts, payments and content through a web console.

## Functional requirements

| ID | Requirement |
|---|---|
| FR-1 | A dentist can register and log in with email or phone and a password. |
| FR-2 | The app works offline: cases, photos and notes are stored on the device. |
| FR-3 | The app exports a case to PPTX, PDF or HTML, formatted for the chosen dental specialty. |
| FR-4 | Patient names, photos and clinical notes never leave the device (except to the dentist's own backup or exported files). |
| FR-5 | New accounts get a free trial of N cases before payment is required. |
| FR-6 | A dentist can buy a subscription, a one-off case pack, or wallet top-up credits by submitting a payment receipt for manual approval. |
| FR-7 | The owner/staff can review payment requests, approve or reject them, and manage user accounts, plans and settings. |
| FR-8 | The app syncs anonymous usage events to the server in the background when online. |
| FR-9 | The owner can publish and version the specialty content catalog. |
| FR-10 | Dentists can back up their data to their own Google Drive as a zip file. |

## Non-functional requirements

| ID | Category | Requirement / constraint |
|---|---|---|
| NFR-1 | Privacy | No case-content endpoint exists on the server; only 7 anonymous event types are accepted. |
| NFR-2 | Offline | Licence and quota are enforced locally; the app is usable without network for a configurable grace period. |
| NFR-3 | Security | Passwords are Argon2id-hashed; sessions use rotating refresh tokens in httpOnly cookies; staff use TOTP MFA. |
| NFR-4 | Resilience | Sync retries with exponential backoff; a case charge is idempotent by `(user, case, cycle)`. |
| NFR-5 | Compliance | Audit log records every staff action; auth events never store passwords. |
| NFR-6 | i18n | UI in English and Arabic (RTL); PDF export currently drops Arabic glyphs. |

## Out of scope / known gaps

- Automatic payment gateway integration (InstaPay/Vodafone Cash are manual-receipt flows).
- Server-side storage of case content.
- Native mobile apps (the PWA is intended to wrap later with Capacitor).
- Marketing insights and bulk messaging pages exist in navigation but are marked "coming soon".
