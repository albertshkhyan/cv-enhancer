/**
 * Starts a private redis-server on a free port for the test run, with no persistence, and stops it afterwards.
 * Set REDIS_SERVER to the binary if it is not on PATH or in Homebrew's location.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer, connect } from 'node:net'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  export interface ProvidedContext {
    redisUrl: string
  }
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => resolve(port))
    })
  })

const reachable = (port: number) =>
  new Promise<boolean>((resolve) => {
    const c = connect(port, '127.0.0.1')
    c.once('connect', () => (c.destroy(), resolve(true)))
    c.once('error', () => resolve(false))
  })

export default async function setup(project: TestProject) {
  const bin = process.env.REDIS_SERVER ?? ['/opt/homebrew/bin/redis-server', '/usr/local/bin/redis-server', '/usr/bin/redis-server'].find(existsSync) ?? 'redis-server'
  const port = await freePort()
  const child = spawn(bin, ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' })
  child.once('error', (e) => {
    throw new Error(`Could not start redis-server (${bin}): ${e.message}. Install it (brew install redis) or set REDIS_SERVER.`)
  })
  for (let i = 0; i < 50 && !(await reachable(port)); i++) await new Promise((r) => setTimeout(r, 100))
  if (!(await reachable(port))) throw new Error('redis-server did not start')
  project.provide('redisUrl', `redis://127.0.0.1:${port}`)
  return () => {
    child.kill('SIGTERM')
  }
}
