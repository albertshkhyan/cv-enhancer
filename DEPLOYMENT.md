# Deploying the hosted AI

This guide sets up the hosted AI backend of CV Enhancer on Vercel at `https://cv-enhancer.albertshkhyan.me`. It covers the Anthropic workspace, Google sign-in, Redis, enrolling the owner, smoke tests, emergency shutdown and credential rotation. [SECURITY.md](SECURITY.md) explains the design.

Every step here changes an external account, so only the site owner can do it. Do the steps in order: enrollment (step 5) needs Google and Redis to be working already.

Menu names were checked against the providers' docs on 2026-12-22. Steps marked *(not verified)* are not described in those docs, so the screen you see may differ slightly.

## What changes for visitors

- Visitors can no longer enter their own API key. Keys that earlier versions saved in the browser are deleted on the next visit, and CVs are kept.
- The editor, the sample CV and PDF export still work for everyone, without signing in.
- AI features work only for the owner after Google sign-in.

## 0. Before you start

- Merge the `security/server-ai-owner-auth` branch. The Vercel project is deployed from the CLI and isn't connected to git, so merging doesn't deploy anything. You deploy the new code yourself in step 5, from an up-to-date `main` checkout linked to the project:

  ```sh
  vercel deploy --prod
  ```

- **A deploy before step 4 is done has AI and sign-in off.** It fails closed, and the rest of the site works.
- Use a password manager or a private note for the values below. Never paste them into chat, an issue or a commit.

## 1. Anthropic: a separate workspace with a spend limit

The workspace spend limit is the only hard cap on what the API can cost. The app's own budget (`AI_MONTHLY_BUDGET_USD`) is an estimate on top of it.

1. Open the Claude Console at [platform.claude.com/settings/workspaces](https://platform.claude.com/settings/workspaces) and click **Create workspace**. Name it `cv-enhancer-prod`, then click **Create workspace** again. Only organization admins can do this.
2. Open **Spend limits** at [platform.claude.com/spending/spend-limits](https://platform.claude.com/spending/spend-limits). Under **Workspace limits**, select `cv-enhancer-prod` and click **Set limit** next to **Monthly spend limit**. Enter a limit at or just above the app budget, for example **$10** with the default $5 app budget.
   - A workspace limit can't be higher than the organization's limit, which is set on the same page.
   - When the limit is reached, Anthropic refuses requests (HTTP 400, "You have reached your specified workspace API usage limits") until the next month. The site then shows "The AI request failed. Please try again."
3. Create an API key in that workspace only: go to the Console's **API keys** page, click **Create key** and choose the `cv-enhancer-prod` workspace *(not verified)*. Name it `cv-enhancer-vercel-prod`.
4. Copy the key once into your password manager. It goes into Vercel in step 4. Don't reuse a key from another project, and don't put this key in `.env.local`.

## 2. Google: an OAuth client for sign-in

1. Open [console.cloud.google.com](https://console.cloud.google.com) and create a project, for example `cv-enhancer`, or select an existing one.
2. Configure the Google Auth Platform. You may be asked to register the app first.
   - **Branding:** app name `CV Enhancer`, your support email, and the home page `https://cv-enhancer.albertshkhyan.me`.
   - **Audience:** user type **External**. Leave publishing status on **Testing** and add your own Google account as a test user.
     - The app asks only for `openid` and `email`. For those scopes Google says users don't need to be listed and the 7-day expiry for test users doesn't apply.
     - The server allows only the owner either way.
   - **Data access:** add only `openid` and `.../auth/userinfo.email`. Add no other scopes.
3. Open **Clients** at [console.developers.google.com/auth/clients](https://console.developers.google.com/auth/clients), click **Create client**, and choose the application type **Web application**. Name it `cv-enhancer-prod`.
   - **Authorized JavaScript origins:** `https://cv-enhancer.albertshkhyan.me`
   - **Authorized redirect URIs:** `https://cv-enhancer.albertshkhyan.me/api/auth/callback`
   - Enter both exactly as shown: https, no trailing slash, no wildcards.
4. Click **Create**. Copy the **Client ID** and the **Client secret** into your password manager now. Google shows the full secret **only once**; after that it shows only the last four characters.
5. Changes to a client can take from 5 minutes to a few hours to apply.

## 3. Redis: sessions, rate limits and the budget

The backend needs a Redis server it can reach over the Redis protocol (`redis://` or `rediss://`). An HTTP/REST-only endpoint won't work.

1. In Vercel, open the project, then **Storage** (or the Marketplace), and choose a Redis provider. The Vercel docs list **Redis** (Redis Cloud, "Official Redis for Vercel") with a **Free** plan; Upstash Redis is also offered. Choose the free plan. **Don't enter payment details or pick a paid plan.** If the provider asks for a card, stop and decide first.
2. When you connect the database to the project, select **Production only**, not Preview or Development.
3. Open the project's **Settings → Environment Variables** and look at what the integration added.
   - If it added `REDIS_URL` with a value that starts with `redis://` or `rediss://`, you're done.
   - If it added other names (for example `KV_URL`, or a REST URL and token), copy the value of the one that starts with `redis://` or `rediss://` into a new variable `REDIS_URL`, Production only, type **Secret**.
   - The Vercel docs don't say which names each provider creates, so check.
4. Prefer a TLS URL (`rediss://`) if the provider offers one.

What Redis holds: sessions (the owner's email and Google account id, under hashed session ids), rate-limit counters, the monthly budget, and request-id and SHA-256 duplicate markers. It never holds CV, job posting or notes text; `tests/hosted-hardening.test.ts` checks that. Everything except the budget expires on its own.

## 4. Vercel: environment variables

**Recommended: enter values through `scripts/vercel-secret.sh`** in your own terminal, for example:

```sh
scripts/vercel-secret.sh ANTHROPIC_API_KEY AUTH_GOOGLE_SECRET AUTH_GOOGLE_ID OWNER_EMAIL
```

- It asks for each value with hidden input and passes it to `vercel env add` on standard input only, so it isn't in your shell history, the process list, files or logs.
- It stores secrets as type Secret for Production, never reads a value back, and prints only ✓ or ✗.
- It accepts only the names in the table below and refuses to run without an interactive terminal.

Or use the dashboard: open **Project → Settings → Environment Variables**.

For each variable below:

- Choose **Production** as the only target environment.
- Choose type **Secret** for the sensitive ones. Secret values are write-only after saving, and Vercel can't convert a saved Secret back.

| Variable | Value | Type |
|---|---|---|
| `ANTHROPIC_API_KEY` | the key from step 1 | Secret |
| `AUTH_GOOGLE_ID` | the Client ID from step 2 | Config |
| `AUTH_GOOGLE_SECRET` | the Client secret from step 2 | Secret |
| `OWNER_EMAIL` | the Google address you sign in with | Config |
| `APP_ORIGIN` | `https://cv-enhancer.albertshkhyan.me` (exact, no trailing slash) | Config |
| `REDIS_URL` | from step 3 | Secret |
| `OWNER_ENROLLMENT` | `1` (temporary, removed in step 6) | Config |
| `OWNER_GOOGLE_SUB` | leave it out for now (set in step 6) | — |

Optional variables. Defaults apply when they are not set.

| Variable | Default | Meaning |
|---|---|---|
| `ANTHROPIC_MODEL` | `claude-opus-5-6` | Must be listed in `server/pricing.ts`, or AI turns off. |
| `AI_MONTHLY_BUDGET_USD` | `5` | The app's own monthly estimate; 0 turns AI off. |
| `AI_REQUESTS_PER_MINUTE` / `_PER_HOUR` / `_PER_DAY` | `5` / `30` / `100` | Per signed-in account. |
| `AI_GLOBAL_REQUESTS_PER_DAY` | `150` | For everyone together. |
| `AI_MAX_CONCURRENT` | `2` | Parallel AI calls per account. |
| `AI_DISABLED` | empty | `1` turns AI off (needs a redeploy). See step 8. |

Then check:

- **Preview** and **Development** have none of these secrets. Even if one is added there by mistake, previews keep sign-in and AI off (`VERCEL_ENV` must be `production`).
- No variable has a `VITE_` prefix. Vite would put `VITE_` variables in the browser bundle.

Env changes take effect only in a **new deployment**: existing deployments keep their old values. There are two ways to redeploy:

- For code changes, run `vercel deploy --prod` from the linked checkout.
- For env changes only, open **Deployments** and click **⋯** on the latest Production deployment, then **Redeploy**.

## 5. Enroll the owner: find your Google account id

The owner is decided by configuration only: `OWNER_EMAIL` **and** `OWNER_GOOGLE_SUB` must both match the Google sign-in. The first person to sign in never becomes the owner. Your Google account id (`sub`) never changes and Google never reuses it, unlike an email address. Enrollment mode shows you your own id so you can copy it.

1. Deploy the merged code to Production with `vercel deploy --prod`, with the variables from step 4 in place. `OWNER_ENROLLMENT=1` must be set and `OWNER_GOOGLE_SUB` unset.
2. Open `https://cv-enhancer.albertshkhyan.me/api/auth/session`. It should show `"signIn": true` and the reason `"Owner enrollment: sign in to see your Google account id."`.
3. Open the site, click **Sign in with Google** and sign in with the `OWNER_EMAIL` account.
4. The **Owner enrollment** page shows "Your Google account id is …". Copy the number. It is usually 21 digits.
   - Enrollment creates no session and stores nothing, and AI stays off.
   - Any other Google account gets "Not allowed", as does an account whose email Google hasn't verified.
5. If the page says "Sign-in failed", check that the redirect URI in step 2 matches exactly and that `REDIS_URL` works.

The id isn't a password, but it identifies your Google account. Keep it with your other private notes and don't post it.

## 6. Turn enrollment off and set the owner

1. Add `OWNER_GOOGLE_SUB` = the copied id (Production, type Config).
2. **Delete** `OWNER_ENROLLMENT`. It has no effect once the sub is set, but leaving it around invites mistakes.
3. Redeploy Production.

If `OWNER_GOOGLE_SUB` is ever removed or invalid, sign-in and AI turn off. They don't fall back to first-login-wins.

## 7. Production smoke test

Run these steps right after step 6. Steps a–d cost nothing; step g makes one small paid AI call.

**a. Headers.** Run:

```sh
curl -sI https://cv-enhancer.albertshkhyan.me/ | grep -iE 'content-security|strict-transport|x-frame|permissions-policy'
```

- The CSP should include `connect-src 'self'`, `style-src 'self'` and `font-src 'self'`, with no `unsafe-inline` and no Google Fonts hosts.
- HSTS should be `max-age=63072000`.

**b. Session endpoint, signed out.** Run:

```sh
curl -s https://cv-enhancer.albertshkhyan.me/api/auth/session
```

- Expected: `{"signIn":true,"user":null,"ai":{"available":false,"reason":"Sign in to use AI features."}}`.
- If it says `"signIn":false`, a required variable is missing or invalid. The public message is generic on purpose, so compare the variables against step 4.

**c. AI endpoint without a session.** Each command should be refused:

```sh
# Cross-origin: expect 403
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://cv-enhancer.albertshkhyan.me/api/ai \
  -H 'Origin: https://example.com' -H 'Content-Type: application/json' -d '{}'
# Same origin, no session: expect 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://cv-enhancer.albertshkhyan.me/api/ai \
  -H 'Origin: https://cv-enhancer.albertshkhyan.me' -H 'Sec-Fetch-Site: same-origin' -H 'Content-Type: application/json' -d '{}'
```

**d. Preview.** Open any Preview deployment's `/api/auth/session`. It should show `"signIn": false`.

**e. Another account.** In a private window, sign in with a Google account that isn't the owner. You should see "Not allowed", and the footer should stay signed out.

**f. Owner sign-in.** Sign in as the owner. The footer shows your email, "Claude" and the month's spend out of $5.

**g. One AI call.** Open the sample CV and run **Score** once. It is the cheapest action, with 4,096 output tokens at medium effort.

- The result appears and the footer's spend goes up a little.
- Within a few minutes, the `cv-enhancer-prod` workspace usage in the Claude Console shows the call.

**h. Sign out.** Click **Sign out**, then reload. The footer shows "Sign in with Google", and `/api/auth/session` shows `"user": null` again.

**i. Logs.** In Vercel, open **Logs** for the deployment.

- Log lines carry only event names, the action, the outcome, durations, cost and reason codes.
- They should contain no email, Google id, cookie or CV text.

If any step fails, turn AI off (step 8) and fix it before using the site.

## 8. Emergency: turn AI off

Choose by how fast you need the stop. The first option is the fastest.

1. **Instant, no redeploy: the Redis kill switch.** Set the key `{cvx}:ai:disabled` to any value. Every AI request is then refused with 503, and the footer says "AI is switched off on this site".
   - **Provider console:** use the Redis provider's web console (a data browser or CLI).
   - **Terminal on your Mac:** the URL is read without echo, so it stays out of your shell history:

     ```sh
     read -rs REDIS_URL && export REDIS_URL       # paste the URL, press Enter
     redis-cli -u "$REDIS_URL" SET '{cvx}:ai:disabled' 1
     redis-cli -u "$REDIS_URL" DEL '{cvx}:ai:disabled'   # later, to turn AI back on
     ```

     `redis-cli` warns about a password in `-u`: anyone who can list processes on your Mac could briefly see it.
   - **If Redis itself is unreachable,** AI is already off: the backend fails closed.
2. **Hard stop at Anthropic: revoke the key.** In the Claude Console, disable or delete `cv-enhancer-vercel-prod`. Nothing can spend through it anymore, wherever a copy might be. Then follow the rotation steps below before turning AI back on.
3. **Lower the cap.** Lower the workspace's monthly spend limit in the Console. This takes effect at Anthropic and needs no redeploy.
4. **By configuration: a redeploy.** Set `AI_DISABLED=1` or `AI_MONTHLY_BUDGET_USD=0`, or remove `ANTHROPIC_API_KEY`, then redeploy. Sign-in keeps working and AI reports unavailable.
5. **Sign everyone out.** This deletes every session:

   ```sh
   redis-cli -u "$REDIS_URL" --scan --pattern '{cvx}:sess:*' | xargs -n 100 redis-cli -u "$REDIS_URL" DEL
   ```

## 9. Rotating credentials

Rotate a credential at once if it may have leaked, and otherwise whenever you choose. After each rotation, run smoke test steps f and g.

**Anthropic API key**
1. Create a new key in the `cv-enhancer-prod` workspace.
2. In Vercel, replace `ANTHROPIC_API_KEY` (Production): a Secret can't be edited in place, so remove it and add it again. Then redeploy.
3. Delete the old key in the Console.
4. Check the workspace usage for calls you don't recognize.

**Google client secret**
1. In **Clients**, open `cv-enhancer-prod` and click **Add Secret**. Copy it now, because it is shown only once. A client can have two secrets at a time, and both work until you disable one.
2. Replace `AUTH_GOOGLE_SECRET` in Vercel and redeploy.
3. Back in the client, **Disable** the old secret, check that sign-in still works, then **Delete** it. Deleting can't be undone; a disabled secret can be enabled again.

**Redis password**
1. Rotate the password or credentials at the Redis provider.
2. Update `REDIS_URL` in Vercel and redeploy.
3. This signs everyone out, and the month's budget and limits continue unless the database itself is replaced.

**A new Google account for the owner**
1. Set `OWNER_EMAIL` to the new address and delete `OWNER_GOOGLE_SUB`.
2. Set `OWNER_ENROLLMENT=1` and repeat steps 5 and 6.
3. Sessions of the old account stop working at once, because every request checks both values against the configuration.

## 10. Rollback

- **Vercel:** open **Deployments**, find the previous Production deployment, and use **Instant Rollback** from its **⋯** menu *(not verified; on the Hobby plan Vercel may allow rolling back only to the immediately previous Production deployment)*.
  - The previous version is the bring-your-own-key build. It needs no env vars.
  - It accepts browser keys again, so only roll back if you accept that.
- **Git:** revert the merge commit. Nothing migrates CV data, so a rollback never touches CVs in visitors' browsers.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `/api/auth/session` shows `"signIn": false` on Production | A required variable is missing or invalid: `APP_ORIGIN` (exact https origin), `AUTH_GOOGLE_ID` or `_SECRET`, `OWNER_EMAIL`, `REDIS_URL`, or `OWNER_GOOGLE_SUB` (without `OWNER_ENROLLMENT=1`). Or the change wasn't redeployed. |
| Google shows `redirect_uri_mismatch` | The redirect URI in step 2 doesn't exactly match `APP_ORIGIN` + `/api/auth/callback`, or Google hasn't applied the change yet. |
| "Sign-in expired" | More than 10 minutes passed between clicking Sign in and returning, or the page was reloaded or opened twice. Sign in again. |
| "Not allowed" for the owner | `OWNER_EMAIL` or `OWNER_GOOGLE_SUB` doesn't match that account, or Google reports the email as unverified. Re-enroll (steps 5–6). |
| AI says "temporarily unavailable" | Redis is unreachable. |
| "The AI request failed" or "Anthropic is busy" | Anthropic refused the call: the workspace spend limit was reached (it answers 400), the key was revoked, or Anthropic is overloaded (429/529). Check the workspace usage and limit in the Console and `ai_call` outcomes in the Vercel logs. |
| AI says "switched off" | The Redis kill switch is set, or `AI_DISABLED=1`. |
| 429 with a wait time | A per-minute, hour or day limit or the monthly budget was reached. The message says when to try again. |
