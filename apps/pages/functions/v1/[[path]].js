// Pages front door: every /v1/* request goes to the CaseCapture API Worker (same origin, so the login cookie works).
export const onRequest = ({ request, env }) => env.API.fetch(request);
