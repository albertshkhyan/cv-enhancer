/** Production wiring: real config from the environment, Redis from REDIS_URL, the real Anthropic SDK caller. */
import { callAnthropic } from './anthropic.js'
import { readConfig } from './config.js'
import type { Deps } from './handlers.js'
import { connectRedis } from './redis.js'

export function productionDeps(): Deps {
  const config = readConfig()
  return { config, redis: () => connectRedis(config.redisUrl), anthropic: callAnthropic }
}
