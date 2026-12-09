import fs from 'fs'
import path from 'path'
import type { AerariumData } from '../../src/types/index.js'
import { BACKUP_DIR, DATA_FILE } from './paths.js'

/** A fresh object each call: callers mutate what readData returns, so a shared
 *  default would leak those mutations into every later fallback. */
function defaultData(): AerariumData {
  return {
    transactions: [],
    periods: [],
    budgets: [],
    dashboard: [],
    settings: { currency: 'EUR' },
    importRules: [],
    recurring: [],
    accounts: [],
    transfers: [],
  }
}

/**
 * The data file exists but can't be used. Every route refuses to read or write
 * until it's fixed: treating it as empty would let the next save overwrite
 * everything with a near-empty file. Restoring a backup (which doesn't read the
 * current file) is the way out.
 */
export class DataFileError extends Error {
  constructor(reason: string) {
    super(
      `The data file ${DATA_FILE} can't be read (${reason}). Nothing was changed. ` +
      'Restore a backup from Settings, or fix the file by hand.',
    )
  }
}

const LIST_KEYS = [
  'transactions', 'periods', 'budgets', 'dashboard', 'importRules', 'recurring', 'accounts', 'transfers',
] as const

export function readData(): AerariumData {
  let raw: string
  try {
    raw = fs.readFileSync(DATA_FILE, 'utf-8')
  } catch (e) {
    // Only a missing file means "first run"; anything else (permissions, I/O) is an error
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return defaultData()
    throw new DataFileError((e as Error).message)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    throw new DataFileError(`not valid JSON: ${(e as Error).message}`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new DataFileError('not a JSON object')
  const file = parsed as Record<string, unknown>
  for (const key of LIST_KEYS) {
    if (key in file && !Array.isArray(file[key])) throw new DataFileError(`"${key}" is not a list`)
  }

  const data: AerariumData = { ...defaultData(), ...(file as Partial<AerariumData>) }
  // Migrate legacy card types
  data.dashboard = data.dashboard.map(card => ({
    ...card,
    type: card.type === ('spend-over-time' as string) ? 'daily-breakdown' : card.type,
    layout: {
      ...card.layout,
      x: card.layout?.x ?? 0,
      y: card.layout?.y ?? 9999,
      w: card.layout?.w ?? 4,
      h: card.layout?.h ?? 3,
    },
  }))
  return data
}

/**
 * Replace the data file without ever leaving a half-written one: write a temp
 * file next to it, flush it to disk, then rename it over the old one (a rename
 * within one folder is atomic). A crash or full disk at any point leaves either
 * the old file or the new one, never a truncated mix.
 */
function writeFileAtomic(file: string, contents: string): void {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.tmp`)
  try {
    const fd = fs.openSync(tmp, 'w', 0o600)
    try {
      fs.writeSync(fd, contents)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(tmp, file)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
  // Persist the rename itself; not every platform can open a folder for this
  try {
    const dfd = fs.openSync(dir, 'r')
    try { fs.fsyncSync(dfd) } finally { fs.closeSync(dfd) }
  } catch { /* Windows */ }
}

export function writeData(data: AerariumData): void {
  dailyBackup()
  writeFileAtomic(DATA_FILE, JSON.stringify(data, null, 2))
}

// ── Backups ────────────────────────────────────────────────────────────────

const KEEP_DAILY = 30
const KEEP_PRE_RESTORE = 10
const DAILY = /^aerarium-(\d{4}-\d{2}-\d{2})\.json$/
const PRE_RESTORE = /^aerarium-pre-restore-[\dTZ-]+\.json$/

/** Backup file names are generated here and checked against these patterns
 *  before use, so a name from a request can't point outside BACKUP_DIR. */
export function isBackupName(name: string): boolean {
  return DAILY.test(name) || PRE_RESTORE.test(name)
}

/** Today (or `d`) as yyyy-mm-dd in the server's time zone (TZ). */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Copy the current file to backups/, then drop the oldest beyond `keep` of that kind. */
function snapshot(name: string, pattern: RegExp, keep: number): void {
  if (!fs.existsSync(DATA_FILE)) return
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  writeFileAtomic(path.join(BACKUP_DIR, name), fs.readFileSync(DATA_FILE, 'utf-8'))
  fs.readdirSync(BACKUP_DIR)
    .filter(f => pattern.test(f))
    .sort()
    .slice(0, -keep)
    .forEach(f => fs.rmSync(path.join(BACKUP_DIR, f), { force: true }))
}

/**
 * Before the first write of each day, keep a copy of the file as it was: one
 * backup per day you change something, the last 30 kept. No timer needed, and
 * nothing is copied on days nothing changes.
 */
function dailyBackup(): void {
  const name = `aerarium-${localDay()}.json`
  if (fs.existsSync(path.join(BACKUP_DIR, name))) return
  try {
    snapshot(name, DAILY, KEEP_DAILY)
  } catch (e) {
    // A failed backup must not block saving, but it shouldn't pass silently
    console.error('Daily backup failed:', (e as Error).message)
  }
}

/** A copy taken right before a restore replaces everything. Returns its name. */
export function preRestoreBackup(): string | null {
  if (!fs.existsSync(DATA_FILE)) return null
  const name = `aerarium-pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
  snapshot(name, PRE_RESTORE, KEEP_PRE_RESTORE)
  return name
}

export interface BackupInfo {
  name: string
  kind: 'daily' | 'pre-restore'
  size: number
  modifiedAt: string
}

export function listBackups(): BackupInfo[] {
  if (!fs.existsSync(BACKUP_DIR)) return []
  return fs.readdirSync(BACKUP_DIR)
    .filter(isBackupName)
    .map(name => {
      const stat = fs.statSync(path.join(BACKUP_DIR, name))
      return {
        name,
        kind: DAILY.test(name) ? 'daily' as const : 'pre-restore' as const,
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      }
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
}

/** Raw contents of a backup, or null if there's no such backup. */
export function readBackup(name: string): string | null {
  if (!isBackupName(name)) return null
  const file = path.join(BACKUP_DIR, name)
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : null
}

/** Replace the data file with already-validated data, keeping a copy of what it replaces. */
export function replaceData(data: AerariumData): { backup: string | null } {
  const backup = preRestoreBackup()
  writeFileAtomic(DATA_FILE, JSON.stringify(data, null, 2))
  return { backup }
}
