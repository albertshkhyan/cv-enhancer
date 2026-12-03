import { mkdir, readFile, rename, writeFile, access } from 'node:fs/promises'
import path from 'node:path'

const DATA_DIR = path.resolve(process.cwd(), 'data')
const FILE = path.join(DATA_DIR, 'workspace.json')
const BACKUP_DIR = path.join(DATA_DIR, 'backups')

export async function readWorkspace(): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(FILE, 'utf8'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

/** Writes atomically (temp file + rename) and keeps one backup per day of the first save that day. */
export async function writeWorkspace(data: unknown): Promise<{ savedAt: number }> {
  if (!data || typeof data !== 'object' || !Array.isArray((data as { versions?: unknown }).versions)) {
    throw new Error('Invalid workspace: expected { versions: [...] }')
  }
  await mkdir(BACKUP_DIR, { recursive: true })

  const day = new Date().toISOString().slice(0, 10)
  const backup = path.join(BACKUP_DIR, `workspace-${day}.json`)
  const hasBackup = await access(backup).then(() => true, () => false)
  if (!hasBackup) {
    // Back up the previous file (state before today's first change), if there is one.
    const previous = await readFile(FILE, 'utf8').catch(() => null)
    if (previous) await writeFile(backup, previous)
  }

  const tmp = `${FILE}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2))
  await rename(tmp, FILE)
  return { savedAt: Date.now() }
}

export interface UsageEntry {
  at: number
  route: string
  model: string
  inputTokens: number
  outputTokens: number
  cost: number
  seconds: number
}

const USAGE_FILE = path.join(DATA_DIR, 'usage.json')

async function readUsage(): Promise<UsageEntry[]> {
  try {
    return JSON.parse(await readFile(USAGE_FILE, 'utf8'))
  } catch {
    return []
  }
}

export async function appendUsage(entry: UsageEntry) {
  await mkdir(DATA_DIR, { recursive: true })
  const all = await readUsage()
  all.push(entry)
  const tmp = `${USAGE_FILE}.tmp`
  await writeFile(tmp, JSON.stringify(all, null, 1))
  await rename(tmp, USAGE_FILE)
}

/** Totals for the current calendar month and all time. */
export async function usageSummary() {
  const all = await readUsage()
  const now = new Date()
  const month = all.filter((e) => {
    const d = new Date(e.at)
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()
  })
  const sum = (list: UsageEntry[]) => list.reduce((s, e) => s + e.cost, 0)
  return { monthCost: sum(month), monthCalls: month.length, totalCost: sum(all), totalCalls: all.length }
}
