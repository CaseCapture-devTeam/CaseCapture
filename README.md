# CaseCapture

CaseCapture is an offline-first dental case-presentation app. Dentists add photos and clinical notes; the app produces PowerPoint, PDF and interactive web exports tailored to a specialty. A small admin console lets the owner manage accounts, subscriptions, payment requests and published content.

## Documentation

**Coverage:** full — identity, billing/subscriptions, sync/usage, admin console, and cases/export were read in this run.

Onboarding docs live under [`docs/discovery/`](./docs/discovery/):

| Doc | What's inside |
|---|---|
| [docs/discovery/tech/current-architecture.md](./docs/discovery/tech/current-architecture.md) | How the system is built, as-is |
| [docs/discovery/tech/integrations.md](./docs/discovery/tech/integrations.md) | External systems and dependencies |
| [docs/discovery/domain/domain-model.md](./docs/discovery/domain/domain-model.md) | Core entities and cross-area relationships |
| [docs/discovery/domain/domain-glossary.md](./docs/discovery/domain/domain-glossary.md) | Business language |
| [docs/discovery/business/business-requirements.md](./docs/discovery/business/business-requirements.md) | Functional + non-functional requirements |
| [docs/discovery/business/user-personas.md](./docs/discovery/business/user-personas.md) | Who uses it |

### Areas

| Area | What it covers | Coverage |
|---|---|---|
| [docs/discovery/areas/identity-auth/](./docs/discovery/areas/identity-auth/) | Register, login, sessions, staff MFA, permissions | full |
| [docs/discovery/areas/billing-subscriptions/](./docs/discovery/areas/billing-subscriptions/) | Plans, subscriptions, quota, wallet/credits, payment requests | full |
| [docs/discovery/areas/sync-usage/](./docs/discovery/areas/sync-usage/) | Device-to-server event sync, anonymous usage data | full |
| [docs/discovery/areas/admin-console/](./docs/discovery/areas/admin-console/) | Owner/staff console: users, requests, plans, settings, audit | full |
| [docs/discovery/areas/cases-export/](./docs/discovery/areas/cases-export/) | On-device cases, photos, learning, export engines | full |

## Getting started

From the repo root:

```bash
npm run dev        # API + web concurrently
npm test           # all workspaces
npm run typecheck  # all workspaces
npm run lint       # eslint
```

## Open questions & risks

- The original plan described PostgreSQL/Node VPS hosting; the deployed stack is Cloudflare Workers + D1. — see [docs/discovery/_discovery/assumptions-register.md](./docs/discovery/_discovery/assumptions-register.md)
- All open assumptions from this run have been resolved; see the register for the audit trail.
