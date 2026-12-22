# Security

How CV Enhancer keeps its Anthropic key, its budget and visitors' CVs safe on the hosted site (cv-enhancer.albertshkhyan.me). Step-by-step setup, smoke tests, emergency shutdown, rotation and rollback are in [DEPLOYMENT.md](DEPLOYMENT.md).

To report a vulnerability, open a private security advisory on the GitHub repository. Please don't open a public issue.

## Summary

- **The browser never holds an API key.** Hosted AI runs only in the site's own Vercel Functions (`api/`, `server/hosted/`), with the key in a server environment variable.
- **AI is for one account only, set by configuration.** Each AI request needs a Google sign-in with a verified email equal to `OWNER_EMAIL` **and** a Google account id (`sub`) equal to `OWNER_GOOGLE_SUB`. Nothing is decided by who signs in first. Everyone else can still use the editor and the sample CV, which run in the browser.
- **Requests are checked before they reach Anthropic.** Every paid request passes these checks in order: same origin, session, owner, CSRF token, size, strict schema, rate limits, concurrency, duplicate check and an atomic budget reservation in Redis.
- **Fail closed.** If anything AI needs is missing, AI is off: Redis, the key, an allowlisted model, the Google configuration, `OWNER_EMAIL`, `OWNER_GOOGLE_SUB`, or a Production deployment. An unexpected error in any route becomes a generic 503.
- **Two kill switches.** The Redis key `{cvx}:ai:disabled` stops AI at once; `AI_DISABLED=1` stops it after a redeploy.
- **Local development is unchanged** (`npm run dev`). It uses your own `ant auth login` or `.env.local` and listens on localhost only.

## Audit findings (before this change)

| # | Finding | Risk | Status |
|---|---|---|---|
| 1 | The browser could save the visitor's Anthropic or OpenAI API key in `localStorage` and call the providers directly. The Anthropic SDK ran with `dangerouslyAllowBrowser: true`. | Any XSS or browser extension could read the key. Keys were sent from the page. | Removed. Old keys are deleted on load (`src/lib/legacyKeys.ts`). |
| 2 | CSP `connect-src` allowed `api.anthropic.com` and `api.openai.com`. | Gave stolen keys and injected scripts a path out of the page. | Now `connect-src 'self'`. |
| 3 | The hosted site had no server-side AI, so it had no authentication, limits or budget. | Paid AI was impossible without exposing a key in the browser. | `POST /api/ai` added, owner-only. |
| 4 | Every AI request sent the full CV, including phone, email and portfolio link. | More personal data than needed went to the provider. | Contact fields are removed before sending (`server/redact.ts`), both hosted and local. |
| 5 | The portfolio link in the CV preview used `href={r.portfolioUrl}` unchanged. | An imported CV with a `javascript:` link runs script when the link is clicked. | `safeUrl()` (`src/lib/safeUrl.ts`). |
| 6 | Untrusted text (CV, job posting) went into prompts without a data boundary. | Prompt injection could steer the model. | Tagged data blocks, tags in the data neutralized, and a "data, not instructions" rule in every system prompt. Mitigation only: see Remaining risks. |
| 7 | No HSTS, Permissions-Policy or X-Frame-Options. | Downgrade attacks and framing. | Added in `vercel.json`. |
| 8 | `npm audit`: 2 moderate findings (`@stablelib/ed25519` via the Anthropic SDK's `standardwebhooks`). | Webhook verification only, which this app doesn't use. | Fixed with `npm audit fix`, non-breaking. 0 remain. |
| 9 | The local dev server (`server/enhance.ts`) passes Anthropic error messages to the page. | Local only, on localhost, and the user's own key. | Left as is: out of scope for the hosted site. |
| 10 | Hardening pass: with `OWNER_GOOGLE_SUB` unset, the first sign-in that passed the email check pinned its `sub` in Redis (`SET NX {cvx}:owner:sub`). | A random visitor could not become owner, because the verified email had to equal `OWNER_EMAIL`. But any other Google account with that verified address (for example a non-Gmail address someone else controls, or one that was recycled) could take the pin by signing in first. Wiping Redis reopened that window. | Removed. Ownership comes only from `OWNER_EMAIL` + `OWNER_GOOGLE_SUB`; without the sub, sign-in and AI are off. The sub is found through a one-time enrollment mode that creates no session and stores nothing. |
| 11 | Hardening pass: fonts came from Google Fonts, and the CSP had `style-src 'unsafe-inline'` and Google hosts. | Every visit sent the visitor's IP to Google; a looser CSP. | Inter and Newsreader are self-hosted from npm (`@fontsource`, SIL OFL 1.1). The CSP is now `style-src 'self'; font-src 'self'`. React's style props go through the CSSOM, which CSP allows; the e2e run confirms no violations. Screenshots before and after differ in under 0.04% of pixels, all anti-aliasing. |
| 12 | Hardening pass: sessions were checked only by their Redis TTL. | A session whose TTL was extended by mistake would live on. | `readSession` also rejects sessions older than 7 days by their own timestamp, with a future timestamp, or malformed. |
| 13 | Hardening pass: an unexpected exception in a route reached the platform's default error handling. | Possible stack traces or provider messages in responses. | Every route is wrapped in `guarded()`: a generic 503 and a log line with only the error's class name. |

## Architecture

```
Browser (static SPA, CSP connect-src 'self')
  │  CV stays in localStorage. AI request = {action, input, requestId}, header X-CSRF-Token, cookie __Host-cvx_session
  ▼
Vercel Function POST /api/ai  (server/hosted/handlers.ts → handleAi)
  1 method POST            405
  2 configured / Production 503   (config.ts: previews and missing setup turn AI off)
  3 same origin            403   (Origin == APP_ORIGIN, Sec-Fetch-Site same-origin)
  4 JSON content type      415
  5 Redis reachable        503   (fail closed)
  6 session                401   (opaque id → Redis, SHA-256 keyed)
  7 owner                  403   (verified email == OWNER_EMAIL and sub == OWNER_GOOGLE_SUB, from config)
  8 CSRF token             403   (per-session, constant-time compare)
  9 body ≤ 100 KB          413   (Content-Length and counted bytes)
 10 strict schema          400   (zod strictObject per action, length caps, no unknown fields)
 11 AI available           503   (key present, model allowlisted, budget > 0, AI_DISABLED unset, Redis kill switch unset)
 12 Redis Lua, atomic:     409 duplicate / 429 + Retry-After
      minute 5 · hour 30 · day 100 per user · 150 per day for everyone · 2 concurrent · budget reservation
 13 Anthropic call (official SDK, server key, no tools, no retries, timeout, cancel on client disconnect)
 14 output re-validated with the action's schema; generic error messages only
 15 budget settled: actual cost, full reservation kept if unknown, refund if refused before generating
```

The hosted backend accepts only these actions (`server/hosted/actions.ts`). The browser picks an action and sends documents. It never chooses the model, the prompt, the token limit or tools, and requests that try are refused with 400.

| Action | Output tokens | Time limit | Effort | Note |
|---|---|---|---|---|
| `score` | 4,096 | 30 s | medium | default limits |
| `email` | 4,096 | 30 s | low | default limits |
| `cover-letter` | 8,192 | 90 s | high | exception: a full letter after thinking |
| `tighten` | 8,192 | 90 s | high | exception: rewrites many CV lines |
| `enhance` | 16,000 | 120 s | high | exception: a full review of every line, ~4k-token answer after thinking |
| `interview` | 16,000 | 120 s | high | exception: 10–15 questions with draft answers |

Function limits (`vercel.json`): `api/ai.ts` maxDuration 150 s with `supportsCancellation`; auth routes 15 s.

### Budget

Before each call, Redis reserves its worst case: every input character counted as a token, plus the full output cap, at the highest listed price ($5 input / $25 output per million). The reservation, the rate-limit counters and the concurrency slot are taken in one Lua script, so two parallel requests can't both pass when only one fits. When the call ends:

- **Finished:** the reservation is replaced with the actual cost (tokens × the model's price).
- **Refused by Anthropic before generating** (an HTTP error status such as 401, 429 or 529): refunded.
- **Cut off, timed out, or a malformed answer:** the full reservation stays counted, because what it used is unknown.

A refusal falls back to a named model (`claude-opus-4-8` for Opus, `claude-sonnet-5` for Sonnet). Both are in the price table, so the reservation covers them.

**This is not a hard cap on Anthropic spend.** Anthropic only enforces the spend limit you set on its side (see setup below). The app's budget is an estimate and may drift slightly.

### Sessions and CSRF

- The `__Host-cvx_session` cookie (HttpOnly, Secure, SameSite=Lax, Path=/, 7 days) holds a random 256-bit id. Redis stores the session under SHA-256(id), so a Redis dump can't be turned back into cookies.
- Logout deletes the session in Redis, so an old cookie stops working at once.
- Each session has a CSRF token. `/api/auth/session` returns it, and the page keeps it in memory only, never in storage. `POST /api/ai` and `POST /api/auth/logout` require it plus a same-origin `Origin`.

## Google sign-in flow

1. **Start.** "Sign in with Google" → `GET /api/auth/login`. The server makes a PKCE verifier, state and nonce, stores them in Redis for 10 minutes under a random id (cookie `__Host-cvx_oauth`), and redirects to Google with scope `openid email` and `code_challenge_method=S256`.
2. **Callback.** Google → `GET /api/auth/callback?code&state`.
   - The server takes the transaction once (GETDEL) and rebuilds the callback URL on `APP_ORIGIN`, so it never trusts proxy host headers.
   - `openid-client` exchanges the code with the PKCE verifier and checks state, nonce, issuer, audience and expiry of the ID token.
3. **Owner check.** All three must hold: `email_verified === true`, the email equals `OWNER_EMAIL` (case-insensitive), and the `sub` equals `OWNER_GOOGLE_SUB`. Both values come from configuration only; nothing is pinned or learned at runtime. Anyone else gets a 403 page and no session. Every later request checks the session's email and `sub` against the configuration again, so changing either one locks out old sessions at once.
   - **Enrollment** (`OWNER_ENROLLMENT=1`, only while `OWNER_GOOGLE_SUB` is unset): a sign-in with the verified `OWNER_EMAIL` sees a page showing its own `sub` to copy into the configuration. No session is created and nothing is stored; AI stays off. Other accounts get 403. Once `OWNER_GOOGLE_SUB` is set, the flag does nothing.
   - **Incomplete configuration:** without a valid `OWNER_EMAIL`, or without `OWNER_GOOGLE_SUB` outside enrollment, sign-in and AI are off.
4. **Session.** On success the server creates the session cookie and sends a 303 to `/`. The page then calls `/api/auth/session` to learn the user, the CSRF token, AI status and this month's usage.

## Environment variables

Set these in Vercel for **Production only** ([DEPLOYMENT.md](DEPLOYMENT.md), step 4). Preview and Development must have no secrets. Even if a secret is added there by mistake, `VERCEL_ENV !== 'production'` turns sign-in and AI off. Placeholders are in `.env.example`.

| Variable | Required | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | yes | A key from a dedicated Anthropic workspace (see below). Sensitive. |
| `ANTHROPIC_MODEL` | no | Default `claude-opus-5-6`. Must be in `server/pricing.ts`, or AI turns off. |
| `AUTH_GOOGLE_ID` | yes | Google OAuth client id. |
| `AUTH_GOOGLE_SECRET` | yes | Google OAuth client secret. Sensitive. |
| `OWNER_EMAIL` | yes | The only account allowed to use AI. |
| `OWNER_GOOGLE_SUB` | yes | The owner's Google account id. Without it sign-in and AI are off. Found through enrollment. |
| `OWNER_ENROLLMENT` | no | `1` only during enrollment, while `OWNER_GOOGLE_SUB` is unset. Delete it afterwards. |
| `APP_ORIGIN` | yes | `https://cv-enhancer.albertshkhyan.me` (exact, no trailing slash). |
| `REDIS_URL` | yes | `rediss://…` from the Redis provider. Sensitive. |
| `AI_MONTHLY_BUDGET_USD` | no | Default 5. |
| `AI_REQUESTS_PER_MINUTE` / `_PER_HOUR` / `_PER_DAY` | no | Defaults 5 / 30 / 100 per user. |
| `AI_GLOBAL_REQUESTS_PER_DAY` | no | Default 150, for all users together. |
| `AI_MAX_CONCURRENT` | no | Default 2. |
| `AI_DISABLED` | no | `1` turns AI off after a redeploy. |

None of these has a `VITE_` prefix, so Vite never puts them in the browser bundle. `npm run scan:bundle` checks that with synthetic values.

## Setup, rotation and emergencies

See [DEPLOYMENT.md](DEPLOYMENT.md). It covers the Anthropic workspace and spend limit, the Google OAuth client, Redis, Vercel variables, owner enrollment, smoke tests, turning AI off, and rotating each credential. These steps change external accounts, so the owner does them; the code change did none of them.

**Old browser keys:** visitors who saved a key in earlier versions should revoke it at their provider. The app deletes it from their browser on the next visit, but a copy may already have been exposed. If the site owner ever used their own key in the browser, rotate that key too.

## Privacy

- **CVs stay in the browser.** The server keeps no CV, job posting or notes text. AI requests carry the documents to Anthropic and back; contact fields (phone, email, links) are removed first.
- **Redis holds** sessions (the owner's email and Google `sub`, keyed by SHA-256 of the session id), the OAuth transaction for up to 10 minutes, rate-limit and concurrency counters, the monthly budget, and request-id and SHA-256 content markers for duplicate detection. `tests/hosted-hardening.test.ts` puts canary strings in a CV, a job posting and notes, runs every action, and checks that none reach Redis or the logs.
- **Logs** carry event names, the action, the outcome, durations, cost and reason codes only: no email, `sub`, cookie, CSRF token or document text (also tested).
- **No third-party requests from the page.** Fonts are self-hosted and the CSP allows only the site itself; the e2e run fails on any request to another host.

## Verification

All results below come from the branch's own checks, run locally, with no network calls to Google or Anthropic and no paid API calls.

| Check | Command | What it covers |
|---|---|---|
| Typecheck | `npm run typecheck` | Browser and server/test configs |
| Lint | `npm run lint` | ESLint 10 flat config with type-aware typescript-eslint and React Hooks rules; `no-eval`, `no-implied-eval`, floating and misused promises, and a ban on `dangerouslySetInnerHTML` and `innerHTML`. The `no-unsafe-*` rules are errors in the security code (`api/`, `server/hosted/`, `server/redact.ts`, `src/lib/{account,api,legacyKeys,safeUrl}.ts`) and warnings elsewhere. |
| Unit and integration | `npm test` | 68 tests against a throwaway local `redis-server`, a fake Google (signed ID tokens, real `openid-client` checks) and a fake Anthropic caller: 401, 403 (non-owner, unverified email, sub mismatch, cross-origin, CSRF), 400 (unknown action, client-chosen model/prompt/tokens/tools, extra fields, lengths, bad JSON), 413, 415, 429 + Retry-After (rate limit, concurrency, budget), 409 duplicates, budget settlement and refunds, 503 (no key, Redis down, preview, unlisted model), sanitized errors and logs, cancellation, OAuth state/replay, logout invalidation, legacy-key cleanup, `safeUrl`, and client payloads matching the strict schemas. `tests/hosted-hardening.test.ts` adds: missing `OWNER_EMAIL` or `OWNER_GOOGLE_SUB`, an invalid sub, an attacker or the wrong sub signing in first, an unverified email, enrollment (shows the sub, no session, no storage, refuses others, escapes output, ignored once the sub is set), expired, malformed and logged-out sessions, Redis outage on every route, 8 parallel requests for a budget that fits one (exactly 1 succeeds), monthly budget exhaustion and reset, the kill switch, canaries absent from Redis and logs, and generic 503s for unexpected errors |
| Bundle scan | `npm run scan:bundle` | Builds with synthetic secrets and searches `dist/` for them and for `api.anthropic.com`, `api.openai.com`, `dangerouslyAllowBrowser`, `x-api-key` and `sk-ant-` |
| End to end | `npm run build:demo && npm run test:e2e` | 34 browser checks on the built site with the real headers and mocked `/api`: key cleanup keeps CVs, sign-in/out UI, no requests to other hosts, CSRF header, minimal CV payload, AI HTML not executed, 429 message, cancel, CV editing, PDF export, CSP/HSTS/headers, a tour of every tab at desktop and 390 px plus print with no CSP violations, self-hosted fonts loaded, no `unsafe-inline` in the CSP |
| Dependencies | `npm audit` | 0 vulnerabilities |
| Function build | `vercel build` with a placeholder project file | All 5 functions compile with no TypeScript errors; the compiled handlers fail closed (503, AI off) without full configuration |


## Remaining risks and limitations

- **Spend can exceed the app's budget slightly.** The budget is an estimate kept in Redis. Anthropic's workspace spend limit is the real cap; set it.
- **Prompt injection is reduced, not solved.** A job posting can still try to steer the answer. The damage is limited: no tools, a fixed output schema checked twice, answers shown as text, and only the owner's own documents go in.
- **The owner's account is the key to AI.** Anyone who controls that Google account can spend the AI budget, within the limits. Use 2-step verification.
- **Enrollment shows the `sub` to whoever holds the verified `OWNER_EMAIL`.** That alone grants nothing: the owner still has to put it in Vercel. Turn enrollment off right after use.
- **Sessions store the owner's email and Google `sub` in Redis** for up to 7 days. Use a Redis plan from a provider you trust, with TLS.
- **The CSP was checked in Chromium only.** Other browsers enforce the same policy, but weren't run.
- **Rate limits are per Google account plus one global daily cap.** Only the owner can pass authentication, so per-IP limits weren't added.
- **Data sent to Anthropic** is handled under Anthropic's terms for that API workspace. This site makes no claim about the provider's retention.
- **Two TypeScript compilers.** `npm run typecheck` uses TypeScript 7 (`@typescript/native`). The `typescript` package is aliased to the official TypeScript 6 compatibility release so typescript-eslint and Vercel's function build, which need its JavaScript API, keep working. Drop the alias when those tools support TypeScript 7.
- **29 lint warnings remain** in older browser code (React Compiler hints and loose `any` from parsed JSON). None are in the security code, where those rules are errors.
- **Not yet tested against real Google, Redis and Anthropic.** All tests use a local Redis and fakes. Run the smoke test in [DEPLOYMENT.md](DEPLOYMENT.md) step 7 after setup.

## Rollback

See [DEPLOYMENT.md](DEPLOYMENT.md), step 10. Nothing migrates CV data, so a rollback never touches CVs in browsers. The legacy-key cleanup only removes `cv-enhancer:ai` and `cv-enhancer:usage`.
