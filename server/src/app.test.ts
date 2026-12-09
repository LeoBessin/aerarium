import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { AddressInfo } from 'net'
import type { Server } from 'http'

// Each run gets its own data folder; the app reads these at import time.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aerarium-test-'))
const DATA = path.join(dir, 'aerarium.json')
const BACKUPS = path.join(dir, 'backups')
process.env.AERARIUM_DATA_FILE = DATA
process.env.AERARIUM_PASSWORD = 'correct horse'
delete process.env.CORS_ORIGIN

const seed = {
  transactions: [{ id: 't1', label: 'Coffee', amount: 3.5, type: 'expense', date: '2026-12-01', categories: ['Food'] }],
  periods: [{ id: 'p1', label: 'Trip', color: '#5e6ad2', startDate: '2026-12-01', endDate: '2026-12-10' }],
  budgets: [],
  dashboard: [],
  settings: { currency: 'EUR' },
  importRules: [],
}

let server: Server
let base = ''
let cookie = ''
let attempts: Map<string, unknown>

const api = (p: string, init: RequestInit = {}) =>
  fetch(`${base}${p}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...init.headers },
  })
const send = (method: string, p: string, body?: unknown) => api(p, { method, body: body === undefined ? undefined : JSON.stringify(body) })
const login = (password: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ password }) })
const readFile = () => fs.readFileSync(DATA, 'utf-8')
/** Response bodies are untyped JSON; the assertions are what check their shape. */
const json = (res: Response): Promise<any> => res.json()

beforeAll(async () => {
  const { createApp } = await import('./app.js')
  ;({ attempts } = await import('./routes/auth.js'))
  server = createApp().listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server?.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

beforeEach(async () => {
  fs.rmSync(BACKUPS, { recursive: true, force: true })
  fs.writeFileSync(DATA, JSON.stringify(seed))
  attempts.clear()
  const res = await login('correct horse')
  cookie = res.headers.get('set-cookie')!.split(';')[0]
})

describe('login', () => {
  it('locks an IP out after 5 wrong passwords, even for the right one', async () => {
    for (let i = 0; i < 5; i++) expect((await login('wrong')).status).toBe(401)
    expect((await login('wrong')).status).toBe(401) // 6th failure starts the lock
    const locked = await login('correct horse')
    expect(locked.status).toBe(429)
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(50)
    expect((await json(locked)).error).toMatch(/Too many wrong passwords/)
  })

  it('a success clears the count', async () => {
    for (let i = 0; i < 4; i++) await login('wrong')
    expect((await login('correct horse')).status).toBe(200)
    expect(attempts.size).toBe(0)
  })

  it('rejects a password sent as something other than text', async () => {
    const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":["correct horse"]}' })
    expect(res.status).toBe(401)
  })

  it('sets a Secure cookie when the proxy says the page is HTTPS, and only then', async () => {
    expect((await login('correct horse')).headers.get('set-cookie')).not.toMatch(/Secure/i)
    const https = await login('correct horse', { 'X-Forwarded-Proto': 'https' })
    expect(https.headers.get('set-cookie')).toMatch(/; Secure/i)
    expect(https.headers.get('set-cookie')).toMatch(/HttpOnly/i)
  })

  it('protects the API', async () => {
    cookie = ''
    expect((await api('/api/transactions')).status).toBe(401)
  })
})

describe('validation', () => {
  it('rejects a negative amount with a readable reason and changes nothing', async () => {
    const before = readFile()
    const res = await send('POST', '/api/transactions', { label: 'X', amount: -5, type: 'expense', date: '2026-12-01', categories: [] })
    expect(res.status).toBe(400)
    expect((await json(res)).error).toBe('Invalid input: amount: must be above zero')
    expect(readFile()).toBe(before)
  })

  it('stores a valid transaction rounded to cents, ignoring unknown fields', async () => {
    const res = await send('POST', '/api/transactions', { label: 'X', amount: 1.005, type: 'expense', date: '2026-12-01', categories: [], admin: true })
    expect(res.status).toBe(201)
    const saved = await json(res)
    expect(saved.amount).toBe(1.01)
    expect(saved).not.toHaveProperty('admin')
  })

  it('checks a partial update against the whole record', async () => {
    const res = await send('PUT', '/api/periods/p1', { startDate: '2026-12-20' })
    expect(res.status).toBe(400)
    expect((await json(res)).error).toMatch(/endDate: must not be before the start date/)
  })

  it('refuses a currency that would crash the display', async () => {
    expect((await send('PUT', '/api/settings', { currency: 'XYZ' })).status).toBe(400)
  })

  it('refuses a second budget for the same category and scope', async () => {
    expect((await send('POST', '/api/budgets', { category: 'Food', amount: 300 })).status).toBe(201)
    expect((await send('POST', '/api/budgets', { category: 'Food', amount: 100 })).status).toBe(409)
    const trip = await send('POST', '/api/budgets', { category: 'Food', amount: 100, periodLabel: 'Trip' })
    expect(trip.status).toBe(201)
    expect((await send('POST', '/api/budgets', { category: 'Food', amount: 50, periodLabel: 'Trip' })).status).toBe(409)
  })

  it('turns overspending carry on and off', async () => {
    const created = await json(await send('POST', '/api/budgets', { category: 'Food', amount: 300 }))
    const on = await json(await send('PUT', `/api/budgets/${created.id}`, { carryFrom: '2026-12-01' }))
    expect(on).toMatchObject({ amount: 300, carryFrom: '2026-12-01' })
    const off = await json(await send('PUT', `/api/budgets/${created.id}`, { carryFrom: '' }))
    expect(off).not.toHaveProperty('carryFrom')
    expect((await send('PUT', `/api/budgets/${created.id}`, { carryFrom: 'soon' })).status).toBe(400)
  })

  it('answers malformed JSON and unknown API paths with JSON errors', async () => {
    const bad = await api('/api/transactions', { method: 'POST', body: '{nope' })
    expect(bad.status).toBe(400)
    expect(await json(bad)).toHaveProperty('error')
    const missing = await api('/api/nothing-here')
    expect(missing.status).toBe(404)
    expect(await json(missing)).toEqual({ error: 'Not found' })
  })
})

describe('data file safety', () => {
  it('keeps a daily copy before the first change of the day', async () => {
    await send('POST', '/api/transactions', { label: 'X', amount: 1, type: 'expense', date: '2026-12-01', categories: [] })
    const files = fs.readdirSync(BACKUPS)
    expect(files).toHaveLength(1)
    expect(JSON.parse(fs.readFileSync(path.join(BACKUPS, files[0]), 'utf-8'))).toEqual(seed)
  })

  it('refuses to read or write a damaged file instead of starting from empty', async () => {
    const damaged = readFile().slice(0, 40) // as if a write had been cut short
    fs.writeFileSync(DATA, damaged)
    const get = await api('/api/transactions')
    expect(get.status).toBe(503)
    expect((await json(get)).error).toMatch(/can't be read/)
    const post = await send('POST', '/api/transactions', { label: 'X', amount: 1, type: 'expense', date: '2026-12-01', categories: [] })
    expect(post.status).toBe(503)
    expect(readFile()).toBe(damaged)
  })

  it('leaves no temp files behind', async () => {
    await send('POST', '/api/transactions', { label: 'X', amount: 1, type: 'expense', date: '2026-12-01', categories: [] })
    expect(fs.readdirSync(dir).filter(f => f.endsWith('.tmp'))).toEqual([])
  })
})

describe('restore', () => {
  it('rejects an invalid file and changes nothing', async () => {
    const before = readFile()
    const res = await send('POST', '/api/settings/import', { ...seed, transactions: [{ ...seed.transactions[0], amount: 'lots' }] })
    expect(res.status).toBe(400)
    expect(readFile()).toBe(before)
  })

  it('keeps a copy of the current data before replacing it', async () => {
    const replacement = { ...seed, transactions: [] }
    const res = await send('POST', '/api/settings/import', replacement)
    expect(res.status).toBe(200)
    const { backup } = await json(res)
    expect(backup).toMatch(/^aerarium-pre-restore-/)
    expect(JSON.parse(fs.readFileSync(path.join(BACKUPS, backup), 'utf-8'))).toEqual(seed)
    expect(JSON.parse(readFile()).transactions).toEqual([])
  })

  it('restores a backup even when the current file is damaged', async () => {
    await send('POST', '/api/transactions', { label: 'X', amount: 1, type: 'expense', date: '2026-12-01', categories: [] })
    fs.writeFileSync(DATA, '{"transactions": [')
    const list = await json(await api('/api/backups'))
    expect(list).toHaveLength(1)
    const res = await send('POST', `/api/backups/${list[0].name}/restore`)
    expect(res.status).toBe(200)
    // Restore fills in lists older files lack
    expect(JSON.parse(readFile())).toEqual({ ...seed, recurring: [], accounts: [], transfers: [] })
    expect((await api('/api/transactions')).status).toBe(200)
  })

  it('only serves backup files', async () => {
    fs.mkdirSync(BACKUPS, { recursive: true })
    for (const name of ['..%2Faerarium.json', '%2E%2E%2F%2E%2E%2Fetc%2Fpasswd', 'aerarium-2026-12-01.json']) {
      expect((await api(`/api/backups/${name}`)).status).toBe(404)
    }
  })
})

describe('recurring transactions', () => {
  // Ends in the past, so the outcome doesn't depend on today's date
  const rent = {
    label: 'Rent', amount: 800, type: 'expense', categories: ['Housing'],
    frequency: 'monthly', interval: 1, startDate: '2025-01-31', endDate: '2025-04-30',
  }
  const stored = () => JSON.parse(readFile())
  const fromRule = (id: string) => stored().transactions.filter((t: { recurringId?: string }) => t.recurringId === id)

  it('creates the occurrences already due as soon as the rule is saved', async () => {
    const res = await send('POST', '/api/recurring', rent)
    expect(res.status).toBe(201)
    const { rule, created } = await json(res)
    expect(created).toBe(4)
    expect(fromRule(rule.id).map((t: { date: string }) => t.date)).toEqual(['2025-01-31', '2025-02-28', '2025-03-31', '2025-04-30'])
    expect(stored().recurring[0].lastCreated).toBe('2025-04-30')
  })

  it('creates nothing for a rule that starts in the future', async () => {
    const { created } = await json(await send('POST', '/api/recurring', { ...rent, startDate: '2099-01-01', endDate: '' }))
    expect(created).toBe(0)
  })

  it('does not bring back an occurrence you deleted', async () => {
    const { rule } = await json(await send('POST', '/api/recurring', rent))
    const feb = fromRule(rule.id).find((t: { date: string }) => t.date === '2025-02-28')
    expect((await send('DELETE', `/api/transactions/${feb.id}`)).status).toBe(200)
    await api('/api/transactions') // loading transactions is when due occurrences are created
    expect(fromRule(rule.id)).toHaveLength(3)
  })

  it('applies an edit to future occurrences only', async () => {
    const { rule } = await json(await send('POST', '/api/recurring', rent))
    const res = await send('PUT', `/api/recurring/${rule.id}`, { amount: 850, endDate: '2025-06-30' })
    expect((await json(res)).created).toBe(2)
    const amounts = fromRule(rule.id).map((t: { date: string; amount: number }) => `${t.date} ${t.amount}`)
    expect(amounts).toEqual(['2025-01-31 800', '2025-02-28 800', '2025-03-31 800', '2025-04-30 800', '2025-05-31 850', '2025-06-30 850'])
  })

  it('creates nothing while paused', async () => {
    const res = await send('POST', '/api/recurring', { ...rent, paused: true })
    expect((await json(res)).created).toBe(0)
  })

  it('keeps the created transactions when the rule is deleted, unlinked', async () => {
    const { rule } = await json(await send('POST', '/api/recurring', rent))
    expect((await send('DELETE', `/api/recurring/${rule.id}`)).status).toBe(200)
    expect(fromRule(rule.id)).toHaveLength(0)
    expect(stored().transactions.filter((t: { label: string }) => t.label === 'Rent')).toHaveLength(4)
  })

  it('validates rules', async () => {
    const res = await send('POST', '/api/recurring', { ...rent, interval: 0, endDate: '2024-01-01' })
    expect(res.status).toBe(400)
    expect((await json(res)).error).toMatch(/interval/)
  })

  it('clears an end date sent as empty', async () => {
    const { rule } = await json(await send('POST', '/api/recurring', { ...rent, startDate: '2099-01-01', endDate: '2099-12-31' }))
    const { rule: updated } = await json(await send('PUT', `/api/recurring/${rule.id}`, { endDate: '' }))
    expect(updated).not.toHaveProperty('endDate')
  })
})

describe('accounts and transfers', () => {
  const stored = () => JSON.parse(readFile())
  const newAccount = async (name: string, openingBalance = 0) =>
    json(await send('POST', '/api/accounts', { name, color: '#5e6ad2', openingBalance }))

  it('creates accounts with any opening balance, negative included', async () => {
    const res = await send('POST', '/api/accounts', { name: 'Card', color: '#5e6ad2', openingBalance: -120.555 })
    expect(res.status).toBe(201)
    expect((await json(res)).openingBalance).toBe(-120.56)
  })

  it('refuses a transaction, rule or import pointing to an unknown account', async () => {
    const tx = { label: 'X', amount: 1, type: 'expense', date: '2026-12-01', categories: [], accountId: 'nope' }
    expect((await send('POST', '/api/transactions', tx)).status).toBe(400)
    expect((await send('PUT', '/api/transactions/t1', { accountId: 'nope' })).status).toBe(400)
    const rule = { ...tx, frequency: 'monthly', interval: 1, startDate: '2099-01-01' }
    expect((await send('POST', '/api/recurring', rule)).status).toBe(400)
    const commit = { transactions: [{ ...tx, importRef: 'csv:1' }], rules: [] }
    expect((await send('POST', '/api/imports/commit', commit)).status).toBe(400)
    expect(stored().transactions).toHaveLength(1)
  })

  it('moves transactions between accounts in bulk', async () => {
    const bank = await newAccount('Bank')
    expect(await json(await send('PATCH', '/api/transactions/account', { ids: ['t1'], accountId: bank.id }))).toEqual({ updated: 1 })
    expect(stored().transactions[0].accountId).toBe(bank.id)
    await send('PATCH', '/api/transactions/account', { ids: ['t1'], accountId: '' })
    expect(stored().transactions[0]).not.toHaveProperty('accountId')
  })

  it('refuses a transfer to the same account or an unknown one', async () => {
    const bank = await newAccount('Bank')
    const base = { date: '2026-12-01', amount: 10, fromAccountId: bank.id }
    expect((await send('POST', '/api/transfers', { ...base, toAccountId: bank.id })).status).toBe(400)
    expect((await send('POST', '/api/transfers', { ...base, toAccountId: 'nope' })).status).toBe(400)
  })

  it('turns a transaction into a transfer in one save, keeping its bank reference', async () => {
    const bank = await newAccount('Bank')
    const savings = await newAccount('Savings')
    const imported = { transactions: [{ label: 'To savings', amount: 200, type: 'expense', date: '2026-12-02', categories: [], importRef: 'csv:ref', accountId: bank.id }], rules: [] }
    await send('POST', '/api/imports/commit', imported)
    const tx = stored().transactions.find((t: { importRef?: string }) => t.importRef === 'csv:ref')
    const res = await send('POST', '/api/transfers', {
      date: tx.date, amount: tx.amount, fromAccountId: bank.id, toAccountId: savings.id, replaceTransactionId: tx.id,
    })
    expect(res.status).toBe(201)
    expect((await json(res)).importRef).toBe('csv:ref')
    expect(stored().transactions.some((t: { id: string }) => t.id === tx.id)).toBe(false)
    // Importing the same bank row again adds nothing
    expect(await json(await send('POST', '/api/imports/commit', imported))).toEqual({ created: 0, skipped: 1 })
  })

  it('only deletes an account with no history', async () => {
    const bank = await newAccount('Bank')
    await send('PATCH', '/api/transactions/account', { ids: ['t1'], accountId: bank.id })
    const refused = await send('DELETE', `/api/accounts/${bank.id}`)
    expect(refused.status).toBe(409)
    expect((await json(refused)).error).toMatch(/Archive/)
    expect((await send('PUT', `/api/accounts/${bank.id}`, { archived: true })).status).toBe(200)
    const unused = await newAccount('Unused')
    expect((await send('DELETE', `/api/accounts/${unused.id}`)).status).toBe(200)
  })

  it('refuses a restore whose records point to accounts it lacks', async () => {
    const res = await send('POST', '/api/settings/import', {
      ...seed, transactions: [{ ...seed.transactions[0], accountId: 'ghost' }],
    })
    expect(res.status).toBe(400)
    expect((await json(res)).error).toMatch(/unknown account/)
  })
})
