import fs from 'fs'
import path from 'path'
import type { AerariumData } from '../../src/types/index.js'

/** A user's data file inside their folder (see paths.ts userDir). */
export const DATA_FILE_NAME = 'aerarium.json'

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
  /** For the server log only: the user sees the message, not where their file is. */
  constructor(reason: string, readonly file: string) {
    super(
      `Your data file can't be read (${reason}). Nothing was changed. ` +
      'Restore a backup from Settings, or fix the file by hand.',
    )
  }
}

const LIST_KEYS = [
  'transactions', 'periods', 'budgets', 'dashboard', 'importRules', 'recurring', 'accounts', 'transfers',
] as const

function readDataFile(file: string): AerariumData {
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf-8')
  } catch (e) {
    // Only a missing file means "first run"; anything else (permissions, I/O) is an error
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return defaultData()
    throw new DataFileError((e as Error).message, file)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    throw new DataFileError(`not valid JSON: ${(e as Error).message}`, file)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new DataFileError('not a JSON object', file)
  const obj = parsed as Record<string, unknown>
  for (const key of LIST_KEYS) {
    if (key in obj && !Array.isArray(obj[key])) throw new DataFileError(`"${key}" is not a list`, file)
  }

  const data: AerariumData = { ...defaultData(), ...(obj as Partial<AerariumData>) }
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
export function writeFileAtomic(file: string, contents: string): void {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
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

// ── Backups ────────────────────────────────────────────────────────────────

const KEEP_DAILY = 30
const KEEP_PRE_RESTORE = 10
const DAILY = /^aerarium-(\d{4}-\d{2}-\d{2})\.json$/
const PRE_RESTORE = /^aerarium-pre-restore-[\dTZ-]+\.json$/

/** Backup file names are generated here and checked against these patterns
 *  before use, so a name from a request can't point outside the backups folder. */
export function isBackupName(name: string): boolean {
  return DAILY.test(name) || PRE_RESTORE.test(name)
}

/** Today (or `d`) as yyyy-mm-dd in the server's time zone (TZ). */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export interface BackupInfo {
  name: string
  kind: 'daily' | 'pre-restore'
  size: number
  modifiedAt: string
}

/**
 * One user's data: their aerarium.json and backups/ folder, both inside `dir`.
 * Routes never build one themselves: the session middleware (auth.ts) makes it
 * from the signed-in user's id, so a request can only reach that user's files.
 */
export interface DataStore {
  read(): AerariumData
  /** Save, keeping a copy of the file as it was before the first change of the day. */
  write(data: AerariumData): void
  /** Replace everything with already-validated data, keeping a copy of what it replaces. */
  replace(data: AerariumData): { backup: string | null }
  listBackups(): BackupInfo[]
  /** Raw contents of a backup, or null if there's no such backup. */
  readBackup(name: string): string | null
}

export function createStore(dir: string): DataStore {
  const file = path.join(dir, DATA_FILE_NAME)
  const backupDir = path.join(dir, 'backups')

  /** Copy the current file to backups/, then drop the oldest beyond `keep` of that kind. */
  function snapshot(name: string, pattern: RegExp, keep: number): void {
    if (!fs.existsSync(file)) return
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 })
    writeFileAtomic(path.join(backupDir, name), fs.readFileSync(file, 'utf-8'))
    fs.readdirSync(backupDir)
      .filter(f => pattern.test(f))
      .sort()
      .slice(0, -keep)
      .forEach(f => fs.rmSync(path.join(backupDir, f), { force: true }))
  }

  /**
   * Before the first write of each day, keep a copy of the file as it was: one
   * backup per day you change something, the last 30 kept. No timer needed, and
   * nothing is copied on days nothing changes.
   */
  function dailyBackup(): void {
    const name = `aerarium-${localDay()}.json`
    if (fs.existsSync(path.join(backupDir, name))) return
    try {
      snapshot(name, DAILY, KEEP_DAILY)
    } catch (e) {
      // A failed backup must not block saving, but it shouldn't pass silently
      console.error('Daily backup failed:', (e as Error).message)
    }
  }

  /** A copy taken right before a restore replaces everything. Returns its name. */
  function preRestoreBackup(): string | null {
    if (!fs.existsSync(file)) return null
    const name = `aerarium-pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
    snapshot(name, PRE_RESTORE, KEEP_PRE_RESTORE)
    return name
  }

  return {
    read: () => readDataFile(file),

    write(data) {
      dailyBackup()
      writeFileAtomic(file, JSON.stringify(data, null, 2))
    },

    replace(data) {
      const backup = preRestoreBackup()
      writeFileAtomic(file, JSON.stringify(data, null, 2))
      return { backup }
    },

    listBackups() {
      if (!fs.existsSync(backupDir)) return []
      return fs.readdirSync(backupDir)
        .filter(isBackupName)
        .map(name => {
          const stat = fs.statSync(path.join(backupDir, name))
          return {
            name,
            kind: DAILY.test(name) ? 'daily' as const : 'pre-restore' as const,
            size: stat.size,
            modifiedAt: stat.mtime.toISOString(),
          }
        })
        .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
    },

    readBackup(name) {
      if (!isBackupName(name)) return null
      const backup = path.join(backupDir, name)
      return fs.existsSync(backup) ? fs.readFileSync(backup, 'utf-8') : null
    },
  }
}
