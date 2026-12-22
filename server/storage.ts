import { mkdir, readFile, rename, writeFile, access } from 'node:fs/promises'
import path from 'node:path'

const DATA_DIR = path.resolve(process.cwd(), 'data')
const MAIN_FILE = path.join(DATA_DIR, 'workspace.json')
const WORKSPACES_DIR = path.join(DATA_DIR, 'workspaces')
const INDEX_FILE = path.join(WORKSPACES_DIR, 'index.json')
const BACKUP_DIR = path.join(DATA_DIR, 'backups')

/**
 * Workspace ids come from the browser: only `ws-` plus short lowercase ids, so a request can never name another
 * path or a reserved file such as index.json.
 */
const ID = /^ws-[a-z0-9-]{1,40}$/

/** The main workspace keeps its original file; the others live in data/workspaces/<id>.json. */
function fileFor(id: string | null): string {
  if (!id || id === 'main') return MAIN_FILE
  if (!ID.test(id)) throw new Error('Invalid workspace id')
  return path.join(WORKSPACES_DIR, `${id}.json`)
}

async function readJsonFile(file: string): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

async function writeAtomic(file: string, data: unknown) {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2))
  await rename(tmp, file)
}

export const readWorkspace = (id: string | null = null) => readJsonFile(fileFor(id))

/** Writes atomically (temp file + rename) and keeps one backup per workspace per day of the first save that day. */
export async function writeWorkspace(data: unknown, id: string | null = null): Promise<{ savedAt: number }> {
  if (!data || typeof data !== 'object' || !Array.isArray((data as { versions?: unknown }).versions)) {
    throw new Error('Invalid workspace: expected { versions: [...] }')
  }
  const file = fileFor(id)
  await mkdir(BACKUP_DIR, { recursive: true })

  const day = new Date().toISOString().slice(0, 10)
  const backup = path.join(BACKUP_DIR, !id || id === 'main' ? `workspace-${day}.json` : `workspace-${id}-${day}.json`)
  const hasBackup = await access(backup).then(() => true, () => false)
  if (!hasBackup) {
    // Back up the previous file (state before today's first change), if there is one.
    const previous = await readFile(file, 'utf8').catch(() => null)
    if (previous) await writeFile(backup, previous)
  }
  await writeAtomic(file, data)
  return { savedAt: Date.now() }
}

/** Deleting a workspace moves its file into data/backups/, so a mistaken delete can still be recovered by hand. */
export async function deleteWorkspace(id: string): Promise<{ deleted: boolean }> {
  if (id === 'main') throw new Error('The main workspace cannot be deleted')
  const file = fileFor(id)
  await mkdir(BACKUP_DIR, { recursive: true })
  try {
    await rename(file, path.join(BACKUP_DIR, `deleted-${id}-${Date.now()}.json`))
    return { deleted: true }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { deleted: false }
    throw e
  }
}

export const readIndex = () => readJsonFile(INDEX_FILE)

export async function writeIndex(data: unknown): Promise<{ savedAt: number }> {
  if (!data || typeof data !== 'object' || !Array.isArray((data as { list?: unknown }).list)) {
    throw new Error('Invalid workspace list: expected { list: [...] }')
  }
  await writeAtomic(INDEX_FILE, data)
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
