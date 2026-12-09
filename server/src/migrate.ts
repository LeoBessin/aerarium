import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { v4 as uuid } from 'uuid'
import { hashPassword } from './passwords.js'
import { userDir } from './paths.js'
import { DATA_FILE_NAME, writeFileAtomic } from './store.js'
import { normalizeUsername, UserRegistry, USERNAME_RULES } from './users.js'

/**
 * First start with user accounts.
 *
 * With no users.json yet, an admin is created from AERARIUM_ADMIN_USERNAME
 * (default "admin") and AERARIUM_PASSWORD, and the single data file of earlier
 * versions (data/aerarium.json and its backups/ folder) becomes that admin's
 * data:
 *
 *   1. start     record what's there (sizes, SHA-256) in data/migration.json
 *   2. copy      copy it all to data/legacy-pre-users/, checked, then kept
 *   3. move      rename aerarium.json and backups/ into data/users/<admin id>/
 *   4. register  write users.json with the admin
 *   5. done
 *
 * Every step is recorded in migration.json before the next starts and can be
 * run again: a step already done is skipped, and a rename (atomic within the
 * folder) leaves either the old place or the new one, never half of each. So a
 * crash or power cut at any point is picked up on the next start, with nothing
 * lost or duplicated. If the files ever disagree in a way it can't explain
 * (both places hold different contents), it stops and changes nothing.
 *
 * Once done, it does nothing: users.json exists and the journal says "done".
 */

export type MigrationStep = 'started' | 'copied' | 'moved-file' | 'moved-backups' | 'registered' | 'done'

interface Journal {
  version: 1
  step: MigrationStep
  startedAt: string
  adminId: string
  adminUsername: string
  legacyFile: string
  legacyBackupDir: string
  /** Every legacy file, by path relative to the data folder ('aerarium.json', 'backups/…'), with its SHA-256. */
  files: Record<string, { size: number; sha256: string }>
  log: string[]
}

export interface MigrateOptions {
  dataDir: string
  /** The old single data file; its backups are in backups/ next to it. */
  legacyFile: string
  adminUsername?: string
  adminPassword?: string
  /** Tests: throw right after this point, as if the process had died there. */
  crashAt?: CrashPoint
  log?: (line: string) => void
}

/** Points the tests can crash at: after each action, before it's recorded. */
export type CrashPoint =
  | 'after-journal' | 'after-copy-files' | 'after-copy-rename' | 'after-move-file'
  | 'after-move-backups' | 'after-register' | 'after-done'

export class MigrationError extends Error {}

export type MigrationResult = 'none' | 'bootstrapped' | 'migrated'

export const LEGACY_COPY_DIR = 'legacy-pre-users'
const JOURNAL_FILE = 'migration.json'

const sha256 = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

/** Every file under `dir`, relative to it, sorted. */
function listFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  const out: string[] = []
  const walk = (rel: string) => {
    for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const child = rel ? path.join(rel, entry.name) : entry.name
      if (entry.isDirectory()) walk(child)
      else if (entry.isFile()) out.push(child)
    }
  }
  walk('')
  return out.sort()
}

function fsyncPath(p: string): void {
  try {
    const fd = fs.openSync(p, 'r')
    try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  } catch { /* not every platform can open a folder for this */ }
}

export async function migrate(options: MigrateOptions): Promise<MigrationResult> {
  const { dataDir, legacyFile } = options
  const legacyBackupDir = path.join(path.dirname(legacyFile), 'backups')
  const usersFile = path.join(dataDir, 'users.json')
  const journalFile = path.join(dataDir, JOURNAL_FILE)
  const log = options.log ?? ((line: string) => console.log(`Migration: ${line}`))
  const crash = (point: CrashPoint) => {
    if (options.crashAt === point) throw new Error(`Simulated crash at ${point}`)
  }

  let journal: Journal | null = null
  if (fs.existsSync(journalFile)) {
    try {
      journal = JSON.parse(fs.readFileSync(journalFile, 'utf-8')) as Journal
    } catch (e) {
      throw new MigrationError(`${journalFile} can't be read (${(e as Error).message}). Fix or remove it, then start again.`)
    }
  }

  // ── Already done ───────────────────────────────────────────────────────
  if (fs.existsSync(usersFile) && (!journal || journal.step === 'done')) {
    if (fs.existsSync(legacyFile)) {
      log(`${legacyFile} exists, but users have already been set up. It was left untouched; restore it from Settings → Data → Import if you need it.`)
    }
    return 'none'
  }

  const record = (step: MigrationStep, line: string) => {
    journal!.step = step
    journal!.log.push(`${new Date().toISOString()} ${line}`)
    writeFileAtomic(journalFile, JSON.stringify(journal, null, 2))
    log(line)
  }

  // ── 1. start ───────────────────────────────────────────────────────────
  if (!journal) {
    if (!options.adminPassword) {
      throw new MigrationError(
        'No users yet: set AERARIUM_PASSWORD to create the first admin (AERARIUM_ADMIN_USERNAME sets its name, "admin" by default).',
      )
    }
    const adminUsername = normalizeUsername(options.adminUsername ?? 'admin')
    if (!adminUsername) throw new MigrationError(`AERARIUM_ADMIN_USERNAME is not a valid username. ${USERNAME_RULES}`)

    const files: Journal['files'] = {}
    if (fs.existsSync(legacyFile)) {
      files[DATA_FILE_NAME] = { size: fs.statSync(legacyFile).size, sha256: sha256(legacyFile) }
    }
    for (const rel of listFiles(legacyBackupDir)) {
      const file = path.join(legacyBackupDir, rel)
      files[path.join('backups', rel)] = { size: fs.statSync(file).size, sha256: sha256(file) }
    }
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
    journal = {
      version: 1,
      step: 'started',
      startedAt: new Date().toISOString(),
      adminId: uuid(),
      adminUsername,
      legacyFile,
      legacyBackupDir,
      files,
      log: [],
    }
    const count = Object.keys(files).length
    record('started', count
      ? `found ${count} file(s) from the single-user version (${Object.keys(files).join(', ')}); they become the data of admin "${adminUsername}" (${journal.adminId})`
      : `fresh install: creating admin "${adminUsername}" (${journal.adminId})`)
    crash('after-journal')
  } else if (journal.step !== 'done') {
    log(`resuming an unfinished migration at step "${journal.step}"`)
  }

  const j = journal
  const hasLegacy = Object.keys(j.files).length > 0
  const adminDir = userDir(dataDir, j.adminId)
  const steps: MigrationStep[] = ['started', 'copied', 'moved-file', 'moved-backups', 'registered', 'done']
  const reached = (step: MigrationStep) => steps.indexOf(j.step) >= steps.indexOf(step)

  /** Check every recorded file is in `root` (by relative path) with the same contents. */
  const verify = (root: string, names: string[]) => {
    for (const rel of names) {
      const file = path.join(root, rel)
      if (!fs.existsSync(file) || sha256(file) !== j.files[rel].sha256) {
        throw new MigrationError(`${file} doesn't match the original ${rel}. Nothing more was changed; the originals are in ${path.join(dataDir, LEGACY_COPY_DIR)} or still in place.`)
      }
    }
  }

  // ── 2. copy ────────────────────────────────────────────────────────────
  if (hasLegacy && !reached('copied')) {
    const finalDir = path.join(dataDir, LEGACY_COPY_DIR)
    if (!fs.existsSync(finalDir)) {
      // Into a temp folder first, renamed once complete: a half-done copy is never mistaken for a full one
      const tmp = path.join(dataDir, `.${LEGACY_COPY_DIR}.tmp`)
      fs.rmSync(tmp, { recursive: true, force: true })
      fs.mkdirSync(path.join(tmp, 'backups'), { recursive: true, mode: 0o700 })
      for (const rel of Object.keys(j.files)) {
        const src = rel === DATA_FILE_NAME ? legacyFile : path.join(legacyBackupDir, path.relative('backups', rel))
        const dst = path.join(tmp, rel)
        fs.mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 })
        fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL)
        fsyncPath(dst)
      }
      verify(tmp, Object.keys(j.files))
      crash('after-copy-files')
      fs.renameSync(tmp, finalDir)
      fsyncPath(dataDir)
      crash('after-copy-rename')
    }
    verify(finalDir, Object.keys(j.files))
    record('copied', `copied the original files to ${finalDir} (kept as they were, checked against their SHA-256)`)
  }

  // ── 3. move ────────────────────────────────────────────────────────────
  if (!reached('moved-file')) {
    const dst = path.join(adminDir, DATA_FILE_NAME)
    if (j.files[DATA_FILE_NAME]) {
      fs.mkdirSync(adminDir, { recursive: true, mode: 0o700 })
      const srcExists = fs.existsSync(legacyFile)
      const dstExists = fs.existsSync(dst)
      if (srcExists && dstExists) {
        // Only possible if something else wrote one of them: only safe to resolve if they're the same
        if (sha256(legacyFile) !== sha256(dst)) {
          throw new MigrationError(`Both ${legacyFile} and ${dst} exist with different contents. Nothing was changed; move one away and start again.`)
        }
        fs.rmSync(legacyFile)
      } else if (srcExists) {
        fs.renameSync(legacyFile, dst)
        fsyncPath(adminDir)
        fsyncPath(path.dirname(legacyFile))
      } else if (!dstExists) {
        throw new MigrationError(`${legacyFile} is gone but was never moved to ${dst}. The original is in ${path.join(dataDir, LEGACY_COPY_DIR)}.`)
      }
      crash('after-move-file')
      verify(adminDir, [DATA_FILE_NAME])
      record('moved-file', `moved ${legacyFile} to ${dst}`)
    } else {
      record('moved-file', 'no data file to move')
    }
  }

  if (!reached('moved-backups')) {
    const backups = Object.keys(j.files).filter(rel => rel !== DATA_FILE_NAME)
    const dst = path.join(adminDir, 'backups')
    if (backups.length) {
      fs.mkdirSync(adminDir, { recursive: true, mode: 0o700 })
      const srcExists = fs.existsSync(legacyBackupDir)
      const dstExists = fs.existsSync(dst)
      if (srcExists && dstExists) {
        // Resolvable only if the destination already holds every source file, identical
        for (const rel of listFiles(legacyBackupDir)) {
          const there = path.join(dst, rel)
          if (!fs.existsSync(there) || sha256(there) !== sha256(path.join(legacyBackupDir, rel))) {
            throw new MigrationError(`Both ${legacyBackupDir} and ${dst} exist and differ. Nothing was changed; move one away and start again.`)
          }
        }
        fs.rmSync(legacyBackupDir, { recursive: true })
      } else if (srcExists) {
        fs.renameSync(legacyBackupDir, dst)
        fsyncPath(adminDir)
      } else if (!dstExists) {
        throw new MigrationError(`${legacyBackupDir} is gone but was never moved to ${dst}. The originals are in ${path.join(dataDir, LEGACY_COPY_DIR)}.`)
      }
      crash('after-move-backups')
      verify(adminDir, backups)
      record('moved-backups', `moved ${backups.length} backup(s) from ${legacyBackupDir} to ${dst}`)
    } else {
      record('moved-backups', 'no backups to move')
    }
  }

  // ── 4. register ────────────────────────────────────────────────────────
  if (!reached('registered')) {
    const registry = new UserRegistry(usersFile)
    if (!registry.get(j.adminId)) {
      if (registry.list().length) {
        throw new MigrationError(`${usersFile} exists without the admin this migration was creating. Nothing was changed.`)
      }
      if (!options.adminPassword) {
        throw new MigrationError('Set AERARIUM_PASSWORD again to finish creating the first admin.')
      }
      const passwordHash = await hashPassword(options.adminPassword)
      registry.create({ id: j.adminId, username: j.adminUsername, passwordHash, role: 'admin', mustChangePassword: false })
      crash('after-register')
    }
    record('registered', `created admin "${j.adminUsername}" in ${usersFile}; two-factor authentication is set up at their first sign-in`)
  }

  // ── 5. done ────────────────────────────────────────────────────────────
  record('done', hasLegacy
    ? `done: the existing data now belongs to "${j.adminUsername}". AERARIUM_PASSWORD is no longer needed and can be removed.`
    : `done. AERARIUM_PASSWORD is no longer needed and can be removed.`)
  crash('after-done')
  return hasLegacy ? 'migrated' : 'bootstrapped'
}
