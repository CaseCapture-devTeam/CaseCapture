# Sign-in flow

> **Last updated:** 2026-10-22
> **Scope:** The dentist/staff sign-in flow
> **Mode:** code-only
> **Status:** code-derived, not validated by a person — see ../../_discovery/assumptions-register.md

**Actors:** Dentist or staff · **Trigger:** User submits credentials · **Outcome:** Access token issued, refresh cookie set

```mermaid
flowchart TD
  start([Credentials]) --> rate{Rate limit ok?}
  rate -->|no| reject429[429]
  rate -->|yes| lookup[Look up by email or phone]
  lookup --> verify[Verify Argon2 hash]
  verify -->|not found| dummy[Dummy hash timing defence]
  verify -->|wrong| fail[Login failed event]
  verify -->|ok| status{Active?}
  status -->|suspended| reject403[403 suspended]
  status -->|active| staff{Staff?}
  staff -->|yes + TOTP enabled| mfa[Return mfaRequired + mfaToken]
  staff -->|no| issue[Issue access token + set cc_refresh cookie]
  mfa --> code[TOTP / recovery code]
  code -->|valid| issue
  code -->|invalid| mfaFail[MFA failed event]
```

- **Decision points:** rate-limit bucket; user existence; password match; account status; staff role + TOTP state.
- **Unhappy paths:** rate limit exceeded; invalid credentials; suspended account; invalid/expired MFA code; missing TOTP setup.
- **Timing:** access token 15 min (user) / 10 min (staff); refresh cookie 30 days (persistent) / 12 hours (non-persistent or staff).
- **Rules that govern it:** [rules-auth.md](./rules-auth.md)
