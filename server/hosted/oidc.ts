/** Google sign-in (OpenID Connect, authorization code + PKCE + state + nonce) with openid-client. */
import * as client from 'openid-client'
import type { Config } from './config.js'

let cached: { key: string; config: Promise<client.Configuration> } | null = null

/** Google's discovered metadata, cached per instance. `fetchImpl` lets tests stand in for Google. */
export function googleConfig(c: Config, fetchImpl?: typeof fetch): Promise<client.Configuration> {
  const key = `${c.googleId}|${fetchImpl ? 'custom' : 'net'}`
  if (cached?.key === key) return cached.config
  const options = fetchImpl ? { [client.customFetch]: fetchImpl as client.CustomFetch } : undefined
  const config = client
    .discovery(new URL('https://accounts.google.com'), c.googleId, c.googleSecret, undefined, options)
    .then((cfg) => {
      // The cast is needed where DOM fetch types are in scope (Vercel's function build), redundant elsewhere.
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
      if (fetchImpl) cfg[client.customFetch] = fetchImpl as client.CustomFetch
      return cfg
    })
  config.catch(() => (cached = null))
  cached = { key, config }
  return config
}

export const redirectUri = (c: Config) => `${c.origin}/api/auth/callback`

export async function authorizationUrl(cfg: client.Configuration, c: Config) {
  const verifier = client.randomPKCECodeVerifier()
  const state = client.randomState()
  const nonce = client.randomNonce()
  const url = client.buildAuthorizationUrl(cfg, {
    redirect_uri: redirectUri(c),
    scope: 'openid email',
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
    state,
    nonce,
    prompt: 'select_account',
  })
  return { url, tx: { verifier, state, nonce } }
}

/** Exchanges the code and returns the verified identity from the ID token. Throws on any mismatch. */
export async function completeSignIn(
  cfg: client.Configuration,
  callbackUrl: URL,
  tx: { verifier: string; state: string; nonce: string },
): Promise<{ sub: string; email: string; emailVerified: boolean }> {
  const tokens = await client.authorizationCodeGrant(cfg, callbackUrl, {
    pkceCodeVerifier: tx.verifier,
    expectedState: tx.state,
    expectedNonce: tx.nonce,
    idTokenExpected: true,
  })
  const claims = tokens.claims()
  if (!claims) throw new Error('No ID token')
  return {
    sub: String(claims.sub),
    email: typeof claims.email === 'string' ? claims.email.toLowerCase() : '',
    emailVerified: claims.email_verified === true,
  }
}
