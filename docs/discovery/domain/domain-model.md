# Domain Model

> **Last updated:** 2026-10-22
> **Scope:** Core domain entities and relationships of CaseCapture
> **Mode:** code-only
> **Status:** code-derived, not validated by a person — see ../_discovery/assumptions-register.md

## Area ownership

```mermaid
graph LR
  cases[Cases / Export] --> sync[Sync / Usage]
  cases --> billing[Billing / Subscriptions]
  identity[Identity / Auth] --> billing
  identity --> admin[Admin Console]
  billing --> admin
  sync --> admin
```

| Aggregate | Owned by area | Referenced by |
|---|---|---|
| Case, Photo, Snapshot, Learning | cases-export | sync-usage (events), billing-subscriptions (quota) |
| Plan, Subscription, PaymentRequest, WalletLedger, QuotaLedger | billing-subscriptions | admin-console (approvals, settings), sync-usage (events) |
| User, Session, RolePermission, StaffTotp | identity-auth | billing-subscriptions, admin-console |
| UsageEvent, CaseFingerprint, Notification | sync-usage | admin-console (overview), billing-subscriptions |
| ContentVersion, SupportThread, AdminAuditLog | admin-console | identity-auth (actor), cases-export (content) |

## Privacy boundary

```mermaid
graph LR
  subgraph Device
    cases[Cases + Photos]
    meta[Meta DB + Licence]
    outbox[Outbox]
  end
  subgraph Server
    users[Users + Sessions]
    billing[Billing + Subscriptions]
    fingerprints[Fingerprints + UsageEvents]
  end
  outbox -. anonymous events .-> fingerprints
  billing --> meta
```

Cases and photos never cross to the server. Only anonymous events, account metadata and billing records do.
