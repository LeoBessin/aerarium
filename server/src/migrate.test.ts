import { afterEach, describe, expect, it } from 'vitest'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { migrate, MigrationError, LEGACY_COPY_DIR, type CrashPoint } from './migrate.js'
import { UserRegistry } from './users.js'
import { verifyPassword } from './passwords.js'
import { totpCode } from './totp.js'
import { Client, json, startServer, tempDir } from './__testing__/helpers.js'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

const legacyData = {
  transactions: [{ id: 't1', label: 'Old coffee', amount: 3.5, type: 'expense', date: '2025-06-01', categories: ['Food'] }],
  periods: [], budgets: [], dashboard: [], settings: { currency: 'EUR' }, importRules: [],
}

/** A data folder as the single-user version left it: aerarium.json and a few backups. */
function legacyInstall(): { dir: string; files: Record<string, string> } {
  const dir = tempDir('aerarium-migrate-')
  dirs.push(dir)
  // Exact bytes matter: odd spacing and a trailing newline must survive
  const files: Record<string, string> = {
    'aerarium.json': JSON.stringify(legacyData, null, 3) + '\n',
    'backups/aerarium-2025-06-01.json': '{"transactions":[],"periods":[]}',
    'backups/aerarium-2025-06-02.json': JSON.stringify(legacyData),
    'backups/aerarium-pre-restore-2025-06-03T10-00-00-000Z.json': '{ "transactions": [ ] }',
  }
  for (const [rel, contents] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), contents)
  }
  return { dir, files }
}

const run = (dir: string, extra: Partial<Parameters<typeof migrate>[0]> = {}) =>
  migrate({ dataDir: dir, legacyFile: path.join(dir, 'aerarium.json'), adminPassword: 'old shared password', log: () => {}, ...extra })

const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

/** Every file under `dir` with its hash: a picture of the folder to compare. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (rel: string) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const child = path.join(rel, e.name)
      if (e.isDirectory()) walk(child)
      else out[child] = sha(path.join(dir, child))
    }
  }
  walk('')
  return out
}

/** The end state every successful migration must reach, byte for byte. */
function expectMigrated(dir: string, files: Record<string, string>) {
  const users = new UserRegistry(path.join(dir, 'users.json')).list()
  expect(users).toHaveLength(1)
  const [admin] = users
  expect(admin).toMatchObject({ username: 'admin', role: 'admin', disabled: false, mustChangePassword: false, totp: null })
  const adminDir = path.join(dir, 'users', admin.id)
  for (const [rel, contents] of Object.entries(files)) {
    expect(fs.readFileSync(path.join(adminDir, rel), 'utf-8'), rel).toBe(contents)
    expect(fs.readFileSync(path.join(dir, LEGACY_COPY_DIR, rel), 'utf-8'), `copy of ${rel}`).toBe(contents)
  }
  // Moved, not duplicated: the old places are empty, and nothing else is in the admin's folder
  expect(fs.existsSync(path.join(dir, 'aerarium.json'))).toBe(false)
  expect(fs.existsSync(path.join(dir, 'backups'))).toBe(false)
  expect(Object.keys(tree(adminDir)).sort()).toEqual(Object.keys(files).sort())
  expect(fs.readdirSync(dir).filter(f => f.includes('.tmp'))).toEqual([])
  expect(JSON.parse(fs.readFileSync(path.join(dir, 'migration.json'), 'utf-8')).step).toBe('done')
  return admin
}

describe('first start migration', () => {
  it('moves the single-user data and backups to the new admin, byte for byte, keeping a copy', async () => {
    const { dir, files } = legacyInstall()
    expect(await run(dir)).toBe('migrated')
    const admin = expectMigrated(dir, files)
    expect(await verifyPassword('old shared password', admin.passwordHash)).toBe(true)
    const journal = JSON.parse(fs.readFileSync(path.join(dir, 'migration.json'), 'utf-8'))
    expect(journal.log.join('\n')).toMatch(/copied the original files[\s\S]*moved .*aerarium\.json[\s\S]*moved 3 backup/)
    expect((fs.statSync(path.join(dir, 'users.json')).mode & 0o777).toString(8)).toBe('600')
  })

  it('is a no-op the second time', async () => {
    const { dir } = legacyInstall()
    await run(dir)
    const before = tree(dir)
    expect(await run(dir)).toBe('none')
    expect(await run(dir, { adminPassword: undefined })).toBe('none')
    expect(tree(dir)).toEqual(before)
  })

  it('leaves a legacy file that reappears later alone', async () => {
    const { dir } = legacyInstall()
    await run(dir)
    fs.writeFileSync(path.join(dir, 'aerarium.json'), '{"stray":true}')
    const lines: string[] = []
    expect(await run(dir, { log: l => lines.push(l) })).toBe('none')
    expect(fs.readFileSync(path.join(dir, 'aerarium.json'), 'utf-8')).toBe('{"stray":true}')
    expect(lines.join()).toMatch(/left untouched/)
  })

  const points: CrashPoint[] = [
    'after-journal', 'after-copy-files', 'after-copy-rename', 'after-move-file', 'after-move-backups', 'after-register', 'after-done',
  ]
  for (const point of points) {
    it(`recovers from a crash ${point.replace(/-/g, ' ')}`, async () => {
      const { dir, files } = legacyInstall()
      await expect(run(dir, { crashAt: point })).rejects.toThrow(/Simulated crash/)
      // Picked up on the next start (after-done: already finished, so nothing to do)
      expect(await run(dir)).toBe(point === 'after-done' ? 'none' : 'migrated')
      expectMigrated(dir, files)
      expect(await run(dir)).toBe('none')
    })
  }

  it('recovers from two crashes in a row', async () => {
    const { dir, files } = legacyInstall()
    await expect(run(dir, { crashAt: 'after-copy-files' })).rejects.toThrow()
    await expect(run(dir, { crashAt: 'after-move-file' })).rejects.toThrow()
    await expect(run(dir, { crashAt: 'after-register' })).rejects.toThrow()
    await run(dir)
    expectMigrated(dir, files)
  })

  it('stops without changing anything when both places hold different files', async () => {
    const { dir } = legacyInstall()
    await expect(run(dir, { crashAt: 'after-copy-rename' })).rejects.toThrow()
    const journal = JSON.parse(fs.readFileSync(path.join(dir, 'migration.json'), 'utf-8'))
    const target = path.join(dir, 'users', journal.adminId, 'aerarium.json')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, '{"something":"else"}')
    // The journal may record that the copy step had finished; no data file may change
    const dataFiles = () => Object.fromEntries(Object.entries(tree(dir)).filter(([rel]) => rel !== 'migration.json'))
    const before = dataFiles()
    await expect(run(dir)).rejects.toThrow(MigrationError)
    expect(dataFiles()).toEqual(before)
    expect(fs.existsSync(path.join(dir, 'users.json'))).toBe(false)
  })

  it('refuses to start with no users and no AERARIUM_PASSWORD, creating nothing', async () => {
    const { dir } = legacyInstall()
    const before = tree(dir)
    await expect(run(dir, { adminPassword: undefined })).rejects.toThrow(/AERARIUM_PASSWORD/)
    expect(tree(dir)).toEqual(before)
  })

  it('refuses an invalid admin username', async () => {
    const { dir } = legacyInstall()
    await expect(run(dir, { adminUsername: '../root' })).rejects.toThrow(/AERARIUM_ADMIN_USERNAME/)
  })

  it('creates just the admin on a fresh install', async () => {
    const dir = tempDir('aerarium-fresh-')
    dirs.push(dir)
    expect(await run(dir, { adminUsername: 'Owner' })).toBe('bootstrapped')
    const users = new UserRegistry(path.join(dir, 'users.json')).list()
    expect(users.map(u => u.username)).toEqual(['owner'])
    expect(fs.existsSync(path.join(dir, LEGACY_COPY_DIR))).toBe(false)
  })

  it('picks up a legacy file with a custom name (AERARIUM_DATA_FILE)', async () => {
    const { dir, files } = legacyInstall()
    fs.renameSync(path.join(dir, 'aerarium.json'), path.join(dir, 'finances.json'))
    await migrate({ dataDir: dir, legacyFile: path.join(dir, 'finances.json'), adminPassword: 'pw', log: () => {} })
    const [admin] = new UserRegistry(path.join(dir, 'users.json')).list()
    expect(fs.readFileSync(path.join(dir, 'users', admin.id, 'aerarium.json'), 'utf-8')).toBe(files['aerarium.json'])
    expect(fs.existsSync(path.join(dir, 'finances.json'))).toBe(false)
  })

  it('then lets the admin sign in, set up TOTP and see their old data and backups', async () => {
    const { dir } = legacyInstall()
    await run(dir)
    const srv = await startServer(dir)
    try {
      const c = new Client(srv)
      expect(await json(await c.login('admin', 'old shared password'))).toEqual({ stage: 'totp-setup' })
      const { secret } = await json(await c.send('POST', '/api/auth/totp/setup'))
      expect((await c.send('POST', '/api/auth/totp/setup/confirm', { code: totpCode(secret) })).status).toBe(200)
      expect((await json(await c.fetch('/api/transactions'))).map((t: { label: string }) => t.label)).toEqual(['Old coffee'])
      expect(await json(await c.fetch('/api/backups'))).toHaveLength(3)
    } finally {
      await srv.close()
    }
  })
})
