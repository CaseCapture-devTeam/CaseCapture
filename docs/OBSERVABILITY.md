# Observability runbook (staging)

How to read the app's traces, logs and issue reports in Cloudflare.

> **Staging only.** The production Worker is not wired to this yet.

## What is logged

Every API request the Worker handles gets a short JSON record:

```json
{
  "message": "POST /v1/issues",
  "method": "POST",
  "path": "/v1/issues",
  "status": 200,
  "ms": 12,
  "traceId": "00000000-0000-0000-0000-000000000001",
  "sessionId": "00000000-0000-0000-0000-000000000002",
  "clientTraceId": "00000000-0000-0000-0000-000000000003",
  "userId": "00000000-0000-0000-0000-000000000004",
  "userName": "Dr Mona Said"
}
```

- `message` — a readable summary (`METHOD routePattern(path)`) shown in the Cloudflare UI.
- `sessionId` — the browser session on one device.
- `clientTraceId` — one browser operation (like a Drive pass, a sync send or an export).
- `traceId` — one server request.
- `path` / `method` — what the app did.
- `status` / `ms` — what the server answered and how long it took.
- `userId` / `userName` — the signed-in account, when the request is authenticated.
- `operation` — one of `sync`, `issues`, `drive`, `charges` for critical flows.
- `errorCode` / `errorName` / `errorMessage` — safe error details when a request fails.

Request and response bodies are never logged.

On a problem report the app also stores a small **journey**: what the user did right before the report.

## How the report's ids map to Cloudflare

In an issue report you can see:

| Report field | Meaning | Use in Cloudflare |
| --- | --- | --- |
| `userId` | The account that sent the report. | Finds every request from that account. |
| `userName` | The account display name. | Makes it easy to know which dentist you are looking at. |
| `sessionId` | The browser session. | Finds **all** requests from that device during that session. |
| `clientTraceId` | One client operation. | Finds the requests that belong to **that operation** (for example the sending of one report or one Drive pass). |
| `serverTraceId` | The request id that the server answered with. | Correlates a single API call to a Cloudflare trace or log record. |
| `journey` | The plain-language timeline of what happened. | Helps you understand what the user was doing before the report. |

In Cloudflare use the **`sessionId`** to find the whole session, then use `clientTraceId` or `serverTraceId` to drill into a single request.

Because the server now stores both a report-level `clientTraceId` and the newest `serverTraceId` seen before the report, you can search Cloudflare with any of them.

## Where to look in Cloudflare

1. Cloudflare dashboard → **Workers & Pages** → `casecapture-staging` → **Observability** → **Invocations**.
2. That is where the JSON request logs live (`sessionId`, `clientTraceId`, `traceId`, `userId`, `userName`).
3. Filter by `sessionId`, `clientTraceId`, `traceId`, or `userId`.
4. Admin → Issues on staging holds the report timeline itself.

> Notes:
> - The **Logs** page is the edge/security log, not the app's JSON log. Use `Invocations` for our own requests.
> - Cloudflare's automatic **invocation logs** are disabled on staging to avoid paying twice for the same request. Only our own structured access log is stored.

## Quick examples

- "Get every request from a session":

  filter on `sessionId` to find every request the device made during that session.

- "Get one request inside that session":

  filter on `clientTraceId` to find just the requests of one operation, then use `traceId` for the single request inside it.

- "What was happening before a report":

  Open the report in Admin → Issues. The drawer shows `userName`, `sessionId`, `clientTraceId`, `serverTraceId` and the Journey timeline.

## Retention

- Cloudflare logs, traces and issues are kept for **7 days**.
- The in-app reports are kept for **30 days** (90 days for a dentist's own report).

## Privacy note

Nothing here carries a case, a patient, a photo, a link, a token or a request/response body. Only session/trace ids, the account id/name, the route pattern, the screen the user was on, and the kind and duration of what the app did.

## What to do when something breaks

1. Open the report in Admin → Issues and note `userName`, `sessionId`, `clientTraceId` and `serverTraceId`.
2. In Cloudflare **Observability → Invocations**, filter on `sessionId` to see the requests around the report.
3. If you want the exact endpoints and times, use `clientTraceId` and `serverTraceId`.
4. If the request failed, the log includes `errorCode`, `errorName` and a redacted `errorMessage`.
5. If the report has no journey, it means the device sent a report without a browser journey; check the kind of report and build id.

## Issue ingestion metadata

When a device sends problem reports to `POST /v1/issues`, the access log also includes:

- `reportsCount` — how many reports were in the batch.
- `accepted` — how many were stored.
- `dropped` — how many were rejected (for example over the daily limit).
- `failureReason` — why an ingestion failed, if it failed.

