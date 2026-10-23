# Payment request flow

> **Last updated:** 2026-10-22
> **Scope:** The dentist upgrade / top-up request and owner approval flow
> **Mode:** code-only
> **Status:** code-derived, not validated by a person — see ../../_discovery/assumptions-register.md

**Actors:** Dentist, owner/staff · **Trigger:** Dentist chooses a plan/pack/top-up · **Outcome:** Subscription/credits provisioned or request rejected

```mermaid
flowchart TD
  start([Choose item]) --> preview[POST /payment-requests/preview]
  preview --> submit[Upload receipt + submit]
  submit --> store[Store file + create payment_request]
  store --> notify[Notify admins]
  submit -->|retry same clientRequestId| idempotent[Return existing request]
  notify --> queue[Admin reviews queue]
  queue --> approve{Approve?}
  approve -->|yes| provision[Provision subscription / pack / topup]
  provision --> audit[Audit log + notification + email]
  approve -->|no| reject[Reject with note]
  reject --> audit
```

- **Decision points:** Is the chosen item active/not removed? Does the preview match the server-computed price? Is the receipt valid? Does the admin approve?
- **Unhappy paths:** Inactive/removed plan; invalid receipt; insufficient amount (recomputed at approval); duplicate charge; bulk-approve partial failure.
- **Hand-offs / approvals:** Owner/staff with `requests.decide` permission approves or rejects manually.
- **Timing:** Reference code is generated; token expiry is not used for requests. Approval is atomic via `db.batch`.
- **Rules that govern it:** [rules-quota.md](./rules-quota.md)
