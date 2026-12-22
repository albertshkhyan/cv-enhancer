/**
 * One Redis connection per function instance (Fluid compute reuses instances, so it is reused across requests).
 * Any failure to connect throws: callers turn that into 503 and never run AI without their limits (fail closed).
 */
import { createClient } from 'redis'

export interface RedisLike {
  get(key: string): Promise<string | null>
  set(key: string, value: string, options?: { EX?: number; NX?: boolean }): Promise<string | null>
  getDel(key: string): Promise<string | null>
  del(key: string | string[]): Promise<number>
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>
}

let pending: Promise<RedisLike> | null = null

export function connectRedis(url: string): Promise<RedisLike> {
  if (!url) return Promise.reject(new Error('REDIS_URL is not set'))
  pending ??= (async () => {
    const client = createClient({
      url,
      socket: { connectTimeout: 3000, reconnectStrategy: (retries) => (retries > 3 ? false : 200 * retries) },
    })
    // An error listener is required by node-redis; the message never includes request data.
    client.on('error', () => {})
    await client.connect()
    return client as unknown as RedisLike
  })().catch((error) => {
    pending = null
    throw error
  })
  return pending
}
