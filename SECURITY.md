# Security

How CV Enhancer keeps its Anthropic key, its budget and visitors' CVs safe on the hosted site (cv-enhancer.albertshkhyan.me), and how to set it up, rotate it and roll it back.

To report a vulnerability, open a private security advisory on the GitHub repository. Please don't open a public issue.

## Summary

- **The browser never holds an API key.** Hosted AI runs only in the site's own Vercel Functions (`api/`, `server/hosted/`), with the key in a server environment variable.
- **AI is for one account only.** Each AI request needs a Google sign-in whose verified email equals `OWNER_EMAIL`, pinned to one Google account id. Everyone else can still use the editor and the sample CV, which run in the browser.
- **Requests are checked before they reach Anthropic.** Every paid request passes these checks in order: same origin, session, owner, CSRF token, size, strict schema, rate limits, concurrency, duplicate check and an atomic budget reservation in Redis.
- **Fail closed.** If anything AI needs is missing, AI is off: Redis, the key, an allowlisted model, the Google configuration, or a Production deployment.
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
  7 owner                  403   (email == OWNER_EMAIL and Google sub pinned)
  8 CSRF token             403   (per-session, constant-time compare)
  9 body ≤ 100 KB          413   (Content-Length and counted bytes)
 10 strict schema          400   (zod strictObject per action, length caps, no unknown fields)
 11 AI available           503   (key present, model allowlisted, budget > 0)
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
3. **Owner check.** All three must hold: `email_verified === true`, the email equals `OWNER_EMAIL` (case-insensitive), and the Google `sub` matches.
   - If `OWNER_GOOGLE_SUB` is set, the `sub` must equal it.
   - If not, the first successful owner sign-in pins the `sub` in Redis (`{cvx}:owner:sub`) and later sign-ins must match it.
   - Anyone else gets a 403 page and no session.
4. **Session.** On success the server creates the session cookie and sends a 303 to `/`. The page then calls `/api/auth/session` to learn the user, the CSRF token, AI status and this month's usage.

## Environment variables

Set these in Vercel for **Production only**. Preview and Development must have no secrets. Even if a secret is added there by mistake, `VERCEL_ENV !== 'production'` turns sign-in and AI off. Placeholders are in `.env.example`.

| Variable | Required | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | yes | A key from a dedicated Anthropic workspace (see below). Sensitive. |
| `ANTHROPIC_MODEL` | no | Default `claude-opus-5-6`. Must be in `server/pricing.ts`, or AI turns off. |
| `AUTH_GOOGLE_ID` | yes | Google OAuth client id. |
| `AUTH_GOOGLE_SECRET` | yes | Google OAuth client secret. Sensitive. |
| `OWNER_EMAIL` | yes | The only account allowed to use AI. |
| `OWNER_GOOGLE_SUB` | recommended | The owner's Google account id. Without it, the first owner sign-in pins it. |
| `APP_ORIGIN` | yes | `https://cv-enhancer.albertshkhyan.me` (exact, no trailing slash). |
| `REDIS_URL` | yes | `rediss://…` from the Redis provider. Sensitive. |
| `AI_MONTHLY_BUDGET_USD` | no | Default 5. |
| `AI_REQUESTS_PER_MINUTE` / `_PER_HOUR` / `_PER_DAY` | no | Defaults 5 / 30 / 100 per user. |
| `AI_GLOBAL_REQUESTS_PER_DAY` | no | Default 150, for all users together. |
| `AI_MAX_CONCURRENT` | no | Default 2. |

None of these has a `VITE_` prefix, so Vite never puts them in the browser bundle. `npm run scan:bundle` checks that with synthetic values.

## Setup

These steps change external accounts, so the owner does them. Nothing here was done by the code change.

### 1. Anthropic: a separate workspace with a spend limit

1. In the [Claude Console](https://platform.claude.com), create a workspace, for example "cv-enhancer-prod".
2. Set a **monthly spend limit** on that workspace. This is the only hard stop on spending; set it at or just above `AI_MONTHLY_BUDGET_USD`, e.g. $5–10.
3. Create an API key in that workspace only. Don't reuse a key from another project.
4. Add it to Vercel as `ANTHROPIC_API_KEY`: Production only, marked Sensitive.

### 2. Google OAuth client

1. In Google Cloud Console → APIs & Services → Credentials, create an **OAuth client ID** of type **Web application**.
2. **Authorized JavaScript origins:** `https://cv-enhancer.albertshkhyan.me`
3. **Authorized redirect URIs:** `https://cv-enhancer.albertshkhyan.me/api/auth/callback`
4. **OAuth consent screen:** scopes `openid` and `email` only. Keep it in **Testing** with the owner as the only test user, or publish it: the server checks the owner either way.
5. Put the client id and secret in Vercel as `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` (Production).
6. Optional: after the first sign-in, copy the pinned id from Redis (`GET {cvx}:owner:sub`) into `OWNER_GOOGLE_SUB`.

### 3. Redis

Sessions, rate limits and the budget need a persistent Redis that speaks the Redis protocol (`REDIS_URL`). The Vercel Marketplace offers free tiers, for example Redis Cloud or Upstash. **Adding one is an account change; choose a free plan.** Copy its TLS URL (`rediss://…`) into `REDIS_URL` (Production). If Redis is unreachable, AI is off.

### 4. Vercel

1. Project → Settings → Environment Variables: add the variables above for **Production** only.
2. Check that Preview has none of the secrets. Previews show the sample CV with AI off.
3. Deploy. Check that `GET /api/auth/session` returns JSON. On a preview it should say `"signIn": false`.
4. Sign in as the owner. The footer shows the email, "Claude" and the month's spend out of $5.

## Key rotation

**Anthropic key** (any time, and at once if it may have leaked):
1. Create a new key in the same workspace.
2. Replace `ANTHROPIC_API_KEY` in Vercel (Production) and redeploy.
3. Delete the old key in the Console.
4. Check the workspace's usage page for calls you don't recognize.

**Google client secret:**
1. Add a new secret to the OAuth client.
2. Update `AUTH_GOOGLE_SECRET` and redeploy.
3. Delete the old secret.

**Redis password:** rotate it at the provider, update `REDIS_URL` and redeploy. This signs everyone out.

**Signing everyone out without rotating:** delete the `{cvx}:sess:*` keys in Redis.

**Old browser keys:** visitors who saved a key in earlier versions should revoke it at their provider. The app deletes it from their browser on the next visit, but a copy may already have been exposed. If the site owner ever used their own key in the browser, rotate that key too.

## Verification

All results below come from the branch's own checks, run locally, with no network calls to Google or Anthropic and no paid API calls.

| Check | Command | What it covers |
|---|---|---|
| Typecheck | `npm run typecheck` | Browser and server/test configs |
| Unit and integration | `npm test` | 46 tests against a throwaway local `redis-server`, a fake Google (signed ID tokens, real `openid-client` checks) and a fake Anthropic caller: 401, 403 (non-owner, unverified email, sub mismatch, cross-origin, CSRF), 400 (unknown action, client-chosen model/prompt/tokens/tools, extra fields, lengths, bad JSON), 413, 415, 429 + Retry-After (rate limit, concurrency, budget), 409 duplicates, budget settlement and refunds, 503 (no key, Redis down, preview, unlisted model), sanitized errors and logs, cancellation, OAuth state/replay, logout invalidation, legacy-key cleanup, `safeUrl`, and client payloads matching the strict schemas |
| Bundle scan | `npm run scan:bundle` | Builds with synthetic secrets and searches `dist/` for them and for `api.anthropic.com`, `api.openai.com`, `dangerouslyAllowBrowser`, `x-api-key` and `sk-ant-` |
| End to end | `npm run build:demo && npm run test:e2e` | 28 browser checks on the built site with the real headers and mocked `/api`: key cleanup keeps CVs, sign-in/out UI, no requests to other hosts, CSRF header, minimal CV payload, AI HTML not executed, 429 message, cancel, CV editing, PDF export, CSP/HSTS/headers, no CSP violations |
| Dependencies | `npm audit` | 0 vulnerabilities |
| Function build | `vercel build` with a placeholder project file | All 5 functions compile; the compiled handlers return 503 with AI off on a preview and with Redis down |

Lint is not configured in this project.

## Remaining risks and limitations

- **Spend can exceed the app's budget slightly.** The budget is an estimate kept in Redis. Anthropic's workspace spend limit is the real cap; set it.
- **Prompt injection is reduced, not solved.** A job posting can still try to steer the answer. The damage is limited: no tools, a fixed output schema checked twice, answers shown as text, and only the owner's own documents go in.
- **The owner's account is the key to AI.** Anyone who controls that Google account can spend the AI budget, within the limits. Use 2-step verification. Trust-on-first-use pinning means the first owner sign-in after setup decides the account id; set `OWNER_GOOGLE_SUB` to remove that window.
- **The CSP still has `style-src 'unsafe-inline'`.** The app sets inline styles from React. Scripts are `'self'` only, so this doesn't allow script injection.
- **Google Fonts is a third party.** Font requests reveal visitors' IPs to Google. Self-hosting the fonts would remove that.
- **Rate limits are per Google account plus one global daily cap.** Only the owner can pass authentication, so per-IP limits weren't added.
- **Data sent to Anthropic** is handled under Anthropic's terms for that API workspace. This site makes no claim about the provider's retention.
- **`vercel build` prints TS2688 diagnostics** (type roots) when transpiling functions with TypeScript 7. The output is unaffected; `npm run typecheck` is the real type check.
- **Not yet tested against real Google, Redis and Anthropic.** Do one owner sign-in and one AI call after setup.

## Rollback

- **Vercel:** Deployments → pick the previous production deployment → **Instant Rollback**. The previous version is the browser-key build: it needs no env vars, and old browser keys come back into use only for visitors who still have them saved.
- **Turn AI off without a rollback:** remove `ANTHROPIC_API_KEY`, or set `AI_MONTHLY_BUDGET_USD=0`, and redeploy. Sign-in keeps working and AI reports unavailable.
- **Git:** revert the merge commit of this change. Nothing migrates CV data, so a rollback never touches CVs in browsers. The legacy-key cleanup only removes `cv-enhancer:ai` and `cv-enhancer:usage`.
