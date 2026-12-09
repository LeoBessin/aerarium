import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'fs'
import path from 'path'
import { Client, json, seedUser, startServer, tempDir, type SeededUser, type TestServer } from './__testing__/helpers.js'

/**
 * Two users, each with a full set of data. A knows (or guesses) every id of
 * B's, and tries every route on them: nothing of B's may be read, changed or
 * deleted, and B's file must come out byte for byte the same.
 */

const dir = tempDir()
let srv: TestServer
let A: SeededUser, B: SeededUser
let a: Client, b: Client

interface Ids { tx: string; account: string; account2: string; transfer: string; period: string; budget: string; rule: string; importRule: string }
let bIds: Ids

async function fill(c: Client, label: string): Promise<Ids> {
  const account = await json(await c.send('POST', '/api/accounts', { name: `${label} bank`, color: '#5e6ad2', openingBalance: 100 }))
  const account2 = await json(await c.send('POST', '/api/accounts', { name: `${label} savings`, color: '#5e6ad2', openingBalance: 0 }))
  const tx = await json(await c.send('POST', '/api/transactions', { label: `${label} coffee`, amount: 3, type: 'expense', date: '2026-12-01', categories: ['Food'], accountId: account.id }))
  const transfer = await json(await c.send('POST', '/api/transfers', { date: '2026-12-01', amount: 5, fromAccountId: account.id, toAccountId: account2.id }))
  const period = await json(await c.send('POST', '/api/periods', { label: `${label} trip`, color: '#5e6ad2', startDate: '2026-12-01', endDate: '2026-12-05' }))
  const budget = await json(await c.send('POST', '/api/budgets', { category: 'Food', amount: 50 }))
  const { rule } = await json(await c.send('POST', '/api/recurring', { label: `${label} rent`, amount: 800, type: 'expense', categories: ['Housing'], frequency: 'monthly', interval: 1, startDate: '2099-01-01' }))
  await c.send('POST', '/api/imports/commit', { transactions: [], rules: [{ key: `${label.toLowerCase()} shop`, label: `${label} shop`, categories: ['Food'] }] })
  const importRule = (await json(await c.fetch('/api/imports/rules')))[0]
  await c.send('PUT', '/api/settings', { currency: label === 'A' ? 'EUR' : 'USD' })
  return { tx: tx.id, account: account.id, account2: account2.id, transfer: transfer.id, period: period.id, budget: budget.id, rule: rule.id, importRule: importRule.id }
}

beforeAll(async () => {
  srv = await startServer(dir)
  A = await seedUser(srv, 'usera', { role: 'admin' })
  B = await seedUser(srv, 'userb')
  a = await new Client(srv).signIn(A)
  b = await new Client(srv).signIn(B)
  await fill(a, 'A')
  bIds = await fill(b, 'B')
})

afterAll(async () => {
  await srv?.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('data isolation', () => {
  it('keeps each user in their own folder', () => {
    expect(A.dir).not.toBe(B.dir)
    expect(fs.readFileSync(A.dataFile, 'utf-8')).not.toContain('B coffee')
    expect(fs.readFileSync(B.dataFile, 'utf-8')).not.toContain('A coffee')
  })

  it('shows A only their own records on every list', async () => {
    for (const p of ['/api/transactions', '/api/accounts', '/api/transfers', '/api/periods', '/api/budgets', '/api/recurring', '/api/imports/rules', '/api/settings', '/api/dashboard', '/api/settings/export']) {
      const body = await (await a.fetch(p)).text()
      for (const id of Object.values(bIds)) expect(body, p).not.toContain(id)
      expect(body, p).not.toMatch(/B (coffee|bank|trip|rent|shop)|USD/)
    }
  })

  it("can't change or delete B's records with B's ids", async () => {
    const before = fs.readFileSync(B.dataFile, 'utf-8')
    const attempts: [string, string, unknown?][] = [
      ['PUT', `/api/transactions/${bIds.tx}`, { amount: 999 }],
      ['DELETE', `/api/transactions/${bIds.tx}`],
      ['PUT', `/api/accounts/${bIds.account}`, { name: 'pwned' }],
      ['DELETE', `/api/accounts/${bIds.account2}`],
      ['PUT', `/api/transfers/${bIds.transfer}`, { amount: 999 }],
      ['DELETE', `/api/transfers/${bIds.transfer}`],
      ['PUT', `/api/periods/${bIds.period}`, { label: 'pwned' }],
      ['DELETE', `/api/periods/${bIds.period}`],
      ['PUT', `/api/budgets/${bIds.budget}`, { amount: 1 }],
      ['DELETE', `/api/budgets/${bIds.budget}`],
      ['PUT', `/api/recurring/${bIds.rule}`, { amount: 1 }],
      ['DELETE', `/api/recurring/${bIds.rule}`],
      ['DELETE', `/api/imports/rules/${bIds.importRule}`],
    ]
    for (const [method, p, body] of attempts) {
      expect((await a.send(method, p, body)).status, `${method} ${p}`).toBe(404)
    }
    // Bulk routes match nothing
    expect(await json(await a.send('DELETE', '/api/transactions', { ids: [bIds.tx] }))).toEqual({ deleted: 0 })
    expect(await json(await a.send('PATCH', '/api/transactions/account', { ids: [bIds.tx], accountId: '' }))).toEqual({ updated: 0 })
    // B's account ids don't exist for A
    expect((await a.send('POST', '/api/transactions', { label: 'x', amount: 1, type: 'expense', date: '2026-12-01', categories: [], accountId: bIds.account })).status).toBe(400)
    expect((await a.send('POST', '/api/transfers', { date: '2026-12-01', amount: 1, fromAccountId: bIds.account, toAccountId: bIds.account2 })).status).toBe(400)

    expect(fs.readFileSync(B.dataFile, 'utf-8')).toBe(before)
  })

  it("runs the recurring job for each user, in each user's own file", async () => {
    const { catchUpAllUsers } = await import('./jobs.js')
    const created = catchUpAllUsers(srv.ctx, '2099-03-15')
    expect(created).toBe(6) // Jan, Feb, Mar for each
    const rents = (file: string) => JSON.parse(fs.readFileSync(file, 'utf-8')).transactions.filter((t: { label: string }) => /rent/.test(t.label)).map((t: { label: string }) => t.label)
    expect(rents(A.dataFile)).toEqual(['A rent', 'A rent', 'A rent'])
    expect(rents(B.dataFile)).toEqual(['B rent', 'B rent', 'B rent'])
    expect(catchUpAllUsers(srv.ctx, '2099-03-15')).toBe(0)
  })

  it("lists, downloads and restores only A's own backups, even with the same names", async () => {
    // A second change of the day makes the daily backup (the first had no file to copy yet)
    await a.send('PUT', '/api/settings', { currency: 'GBP' })
    await b.send('PUT', '/api/settings', { currency: 'CHF' })
    const bBefore = fs.readFileSync(B.dataFile, 'utf-8')
    const bBackups = fs.readdirSync(path.join(B.dir, 'backups'))

    const list = await json(await a.fetch('/api/backups'))
    expect(list.length).toBeGreaterThan(0)
    expect(list.map((x: { name: string }) => x.name)).toEqual(fs.readdirSync(path.join(A.dir, 'backups')).sort().reverse())

    for (const { name } of list) {
      const raw = await (await a.fetch(`/api/backups/${name}`)).text()
      // The day's backup was taken at A's first change: A's bank account, before anything else
      expect(raw).toContain('A bank')
      expect(raw).not.toMatch(/B (bank|coffee)/)
    }
    // Paths that try to climb into B's folder
    for (const name of [`..%2F..%2F${B.user.id}%2Faerarium.json`, `..%2F${B.user.id}%2Fbackups%2F${bBackups[0]}`]) {
      expect((await a.fetch(`/api/backups/${name}`)).status).toBe(404)
      expect((await a.send('POST', `/api/backups/${name}/restore`)).status).toBe(404)
    }

    expect((await a.send('POST', `/api/backups/${list[0].name}/restore`)).status).toBe(200)
    expect(fs.readFileSync(A.dataFile, 'utf-8')).toContain('A bank')
    expect(fs.readFileSync(B.dataFile, 'utf-8')).toBe(bBefore)
    expect(fs.readdirSync(path.join(B.dir, 'backups'))).toEqual(bBackups)
  })

  it("exports only A's data, and nothing about users or sessions", async () => {
    const exported = await (await a.fetch('/api/settings/export')).text()
    expect(exported).toContain('A bank')
    expect(exported).not.toMatch(/B bank|B coffee|passwordHash|scrypt|totp|sessionVersion|usera|userb/)
    expect(Object.keys(JSON.parse(exported)).sort()).toEqual(
      ['accounts', 'budgets', 'dashboard', 'importRules', 'periods', 'recurring', 'settings', 'transactions', 'transfers'],
    )
  })

  it('imports into A only, dropping anything that is not finance data', async () => {
    const bBefore = fs.readFileSync(B.dataFile, 'utf-8')
    const usersBefore = fs.readFileSync(path.join(dir, 'users.json'), 'utf-8')
    const data = JSON.parse(await (await a.fetch('/api/settings/export')).text())
    const res = await a.send('POST', '/api/settings/import', {
      ...data,
      users: [{ username: 'evil', role: 'admin' }],
      sessions: { x: 1 },
      passwordHash: 'scrypt$1',
    })
    expect(res.status).toBe(200)
    const stored = fs.readFileSync(A.dataFile, 'utf-8')
    expect(stored).not.toMatch(/evil|sessions|passwordHash/)
    expect(fs.readFileSync(B.dataFile, 'utf-8')).toBe(bBefore)
    expect(fs.readFileSync(path.join(dir, 'users.json'), 'utf-8')).toBe(usersBefore)
  })

})
