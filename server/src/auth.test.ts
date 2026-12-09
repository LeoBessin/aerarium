import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import path from 'path'
import { Client, json, seedUser, startServer, tempDir, type SeededUser, type TestServer } from './__testing__/helpers.js'
import { totpCode } from './totp.js'

const dir = tempDir()
let srv: TestServer
let alice: SeededUser

beforeAll(async () => {
  srv = await startServer(dir)
  await seedUser(srv, 'root', { role: 'admin' })
  alice = await seedUser(srv, 'alice')
})

afterAll(async () => {
  await srv?.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

beforeEach(() => {
  srv.ctx.ipLimiter.attempts.clear()
  srv.ctx.userLimiter.attempts.clear()
})

/** Every data route, with a body that would be valid. */
const DATA_ROUTES: [string, string, unknown?][] = [
  ['GET', '/api/transactions'],
  ['POST', '/api/transactions', { label: 'X', amount: 1, type: 'expense', date: '2026-12-01', categories: [] }],
  ['PUT', '/api/transactions/t1', { amount: 2 }],
  ['PATCH', '/api/transactions/account', { ids: ['t1'], accountId: '' }],
  ['DELETE', '/api/transactions', { ids: ['t1'] }],
  ['DELETE', '/api/transactions/t1'],
  ['GET', '/api/accounts'],
  ['POST', '/api/accounts', { name: 'Bank', color: '#5e6ad2', openingBalance: 0 }],
  ['PUT', '/api/accounts/a1', { name: 'B' }],
  ['DELETE', '/api/accounts/a1'],
  ['GET', '/api/transfers'],
  ['POST', '/api/transfers', { date: '2026-12-01', amount: 1, fromAccountId: 'a', toAccountId: 'b' }],
  ['PUT', '/api/transfers/x', { amount: 2 }],
  ['DELETE', '/api/transfers/x'],
  ['GET', '/api/periods'],
  ['POST', '/api/periods', { label: 'T', color: '#5e6ad2', startDate: '2026-12-01', endDate: '2026-12-02' }],
  ['PUT', '/api/periods/p1', { label: 'U' }],
  ['DELETE', '/api/periods/p1'],
  ['GET', '/api/budgets'],
  ['POST', '/api/budgets', { category: 'Food', amount: 1 }],
  ['PUT', '/api/budgets/b1', { amount: 2 }],
  ['DELETE', '/api/budgets/b1'],
  ['GET', '/api/dashboard'],
  ['PUT', '/api/dashboard', []],
  ['GET', '/api/settings'],
  ['PUT', '/api/settings', { currency: 'EUR' }],
  ['GET', '/api/settings/export'],
  ['POST', '/api/settings/import', {}],
  ['GET', '/api/imports/rules'],
  ['DELETE', '/api/imports/rules/r1'],
  ['POST', '/api/imports/commit', { transactions: [], rules: [] }],
  ['GET', '/api/backups'],
  ['GET', '/api/backups/aerarium-2026-12-01.json'],
  ['POST', '/api/backups/aerarium-2026-12-01.json/restore'],
  ['GET', '/api/recurring'],
  ['POST', '/api/recurring', {}],
  ['PUT', '/api/recurring/x', {}],
  ['DELETE', '/api/recurring/x'],
  ['GET', '/api/users'],
  ['POST', '/api/users', {}],
  ['PATCH', '/api/users/x', {}],
  ['DELETE', '/api/users/x', {}],
  ['PUT', '/api/users/me/password', {}],
  ['PUT', '/api/users/me/username', {}],
  ['POST', '/api/users/me/sign-out-others'],
  ['POST', '/api/users/me/totp/setup', {}],
  ['POST', '/api/users/me/totp/confirm', {}],
  ['POST', '/api/users/me/totp/recovery-codes', {}],
]

describe('every data route needs a full sign-in', () => {
  it('answers 401 with no session, and writes nothing', async () => {
    const anon = new Client(srv)
    for (const [method, p, body] of DATA_ROUTES) {
      const res = await anon.send(method, p, body)
      expect(res.status, `${method} ${p}`).toBe(401)
    }
    expect(fs.existsSync(alice.dir)).toBe(false)
  })

  it('answers 401 to a password-only (pre-auth) session', async () => {
    const half = new Client(srv)
    expect(await json(await half.login('alice', alice.password))).toEqual({ stage: 'totp' })
    for (const [method, p, body] of DATA_ROUTES) {
      expect((await half.send(method, p, body)).status, `${method} ${p}`).toBe(401)
    }
  })

  it('answers 401 to a forged or garbage cookie', async () => {
    for (const cookie of ['aerarium_session=x', `aerarium_session=${'a'.repeat(43)}`, 'aerarium_session=']) {
      const res = await fetch(`${srv.base}/api/transactions`, { headers: { Cookie: cookie } })
      expect(res.status).toBe(401)
    }
  })
})

describe('sign-in', () => {
  it('signs in with password then code', async () => {
    const c = new Client(srv)
    await c.signIn(alice)
    expect((await c.fetch('/api/transactions')).status).toBe(200)
    const me = await json(await c.fetch('/api/auth/me'))
    expect(me).toMatchObject({ stage: 'full', user: { username: 'alice', role: 'member', totpEnabled: true } })
    expect(JSON.stringify(me)).not.toMatch(/passwordHash|secret|scrypt/)
  })

  it('is case-insensitive on the username', async () => {
    expect((await new Client(srv).login('  ALICE ', alice.password)).status).toBe(200)
  })

  it('gives the same answer for an unknown user and a wrong password', async () => {
    const unknown = await new Client(srv).login('nobody', 'whatever1')
    const wrong = await new Client(srv).login('alice', 'whatever1')
    expect(unknown.status).toBe(401)
    expect(wrong.status).toBe(401)
    expect(await json(unknown)).toEqual(await json(wrong))
  })

  it('spends a hash on unknown users too (no timing shortcut)', async () => {
    const time = async (username: string) => {
      const t = performance.now()
      await new Client(srv).login(username, 'whatever1')
      return performance.now() - t
    }
    await time('nobody') // warm the dummy hash
    const unknown = [], known = []
    for (let i = 0; i < 4; i++) {
      unknown.push(await time(`nobody${i}`))
      known.push(await time('alice'))
    }
    const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]
    // Both pay for one scrypt (tens of ms); an early return would be ~1 ms
    expect(median(unknown)).toBeGreaterThan(median(known) * 0.5)
    srv.ctx.ipLimiter.attempts.clear()
  })

  it('refuses a disabled user with the same error', async () => {
    const bob = await seedUser(srv, 'bob-disabled')
    srv.ctx.registry.update(bob.user.id, u => { u.disabled = true })
    const res = await new Client(srv).login('bob-disabled', bob.password)
    expect(res.status).toBe(401)
    expect((await json(res)).error).toBe('Invalid username or password')
  })

  it('rejects a password sent as something other than text', async () => {
    expect((await new Client(srv).login('alice', [alice.password])).status).toBe(401)
  })

  it('sets a Secure, HttpOnly, SameSite=Strict cookie when the proxy says HTTPS, and only then', async () => {
    const plain = await new Client(srv).login('alice', alice.password)
    expect(plain.headers.get('set-cookie')).not.toMatch(/Secure/i)
    const https = await new Client(srv).login('alice', alice.password, { 'X-Forwarded-Proto': 'https' })
    const cookie = https.headers.get('set-cookie')!
    expect(cookie).toMatch(/; Secure/i)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Strict/i)
  })

  it('refuses a wrong code, and a code already used', async () => {
    const c = new Client(srv)
    await c.login('alice', alice.password)
    expect((await c.send('POST', '/api/auth/totp', { code: '000000' })).status).toBe(401)
    srv.ctx.registry.update(alice.user.id, u => { u.totp!.lastStep = 0 })
    const code = totpCode(alice.secret!)
    expect((await c.send('POST', '/api/auth/totp', { code })).status).toBe(200)

    const replay = new Client(srv)
    await replay.login('alice', alice.password)
    expect((await replay.send('POST', '/api/auth/totp', { code })).status).toBe(401)
  })

  it('ends the pre-auth session after 5 wrong codes', async () => {
    const c = new Client(srv)
    await c.login('alice', alice.password)
    for (let i = 0; i < 4; i++) expect((await json(await c.send('POST', '/api/auth/totp', { code: '000000' }))).error).toBe('Invalid code')
    const last = await c.send('POST', '/api/auth/totp', { code: '000000' })
    expect(await json(last)).toMatchObject({ restart: true })
    srv.ctx.registry.update(alice.user.id, u => { u.totp!.lastStep = 0 })
    expect((await c.send('POST', '/api/auth/totp', { code: totpCode(alice.secret!) })).status).toBe(401)
  })

  it('accepts each recovery code once', async () => {
    const u = await seedUser(srv, 'recover', { totp: false })
    const c = new Client(srv)
    expect(await json(await c.login('recover', u.password))).toEqual({ stage: 'totp-setup' })
    const { secret } = await json(await c.send('POST', '/api/auth/totp/setup'))
    const done = await json(await c.send('POST', '/api/auth/totp/setup/confirm', { code: totpCode(secret) }))
    expect(done.recoveryCodes).toHaveLength(10)
    expect(done.user.totpEnabled).toBe(true)
    expect((await c.fetch('/api/transactions')).status).toBe(200)

    const stored = JSON.stringify(srv.ctx.registry.get(u.user.id))
    expect(stored).not.toContain(done.recoveryCodes[0]) // only hashes are kept

    const viaCode = new Client(srv)
    await viaCode.login('recover', u.password)
    const res = await viaCode.send('POST', '/api/auth/totp', { code: done.recoveryCodes[0].toUpperCase() })
    expect(await json(res)).toMatchObject({ usedRecoveryCode: true, user: { recoveryCodesLeft: 9 } })

    const again = new Client(srv)
    await again.login('recover', u.password)
    expect((await again.send('POST', '/api/auth/totp', { code: done.recoveryCodes[0] })).status).toBe(401)
  })

  it('makes a user with no authenticator set one up before anything else', async () => {
    const u = await seedUser(srv, 'newbie', { totp: false })
    const c = new Client(srv)
    await c.login('newbie', u.password)
    expect((await c.fetch('/api/transactions')).status).toBe(401)
    expect((await c.send('POST', '/api/auth/totp', { code: '123456' })).status).toBe(401) // wrong stage
    expect((await c.send('POST', '/api/auth/totp/setup/confirm', { code: '123456' })).status).toBe(400) // no secret yet
    const { secret, uri } = await json(await c.send('POST', '/api/auth/totp/setup'))
    expect(uri).toContain(`secret=${secret}`)
    expect((await c.send('POST', '/api/auth/totp/setup/confirm', { code: '000000' })).status).toBe(401)
    expect((await c.send('POST', '/api/auth/totp/setup/confirm', { code: totpCode(secret) })).status).toBe(200)
  })

  it('expires a pre-auth session after 5 minutes', async () => {
    const c = new Client(srv)
    await c.login('alice', alice.password)
    for (const [, rec] of (srv.ctx.sessions as unknown as { sessions: Map<string, { expiresAt: number; userId: string }> }).sessions) {
      if (rec.userId === alice.user.id) rec.expiresAt = Date.now() - 1
    }
    srv.ctx.registry.update(alice.user.id, u => { u.totp!.lastStep = 0 })
    expect(await json(await c.send('POST', '/api/auth/totp', { code: totpCode(alice.secret!) }))).toMatchObject({ restart: true })
  })
})

describe('brute force', () => {
  it('locks an IP out after 5 wrong passwords, even for the right one', async () => {
    const c = new Client(srv)
    for (let i = 0; i < 6; i++) expect((await c.login('alice', 'wrong pass')).status).toBe(401)
    const locked = await c.login('alice', alice.password)
    expect(locked.status).toBe(429)
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(50)
    expect((await json(locked)).error).toMatch(/Too many failed attempts/)
  })

  it('locks a username attacked from many IPs, without telling whether it exists', async () => {
    // A different (trusted-proxy) address per attempt: the per-IP limit never triggers
    const from = (i: number) => new Client(srv, { 'X-Forwarded-For': `10.0.${Math.floor(i / 250)}.${i % 250}` })
    for (let i = 0; i < 11; i++) expect((await from(i).login('alice', 'wrong pass')).status).toBe(401)
    const locked = await from(99).login('alice', alice.password)
    expect(locked.status).toBe(429)
    // Others are unaffected
    expect((await from(100).login('root', 'wrong pass')).status).toBe(401)
    // An unknown name gets locked the same way
    for (let i = 0; i < 11; i++) await from(200 + i).login('ghost', 'wrong pass')
    expect((await from(300).login('ghost', 'whatever1')).status).toBe(429)
  })

  it('counts wrong TOTP codes too', async () => {
    for (let round = 0; round < 3; round++) {
      const c = new Client(srv, { 'X-Forwarded-For': `10.9.0.${round}` })
      await c.login('alice', alice.password)
      for (let i = 0; i < 5; i++) await c.send('POST', '/api/auth/totp', { code: '000000' })
    }
    expect((await new Client(srv, { 'X-Forwarded-For': '10.9.1.1' }).login('alice', alice.password)).status).toBe(429)
  })

  it('a full sign-in clears both counts', async () => {
    const c = new Client(srv)
    for (let i = 0; i < 4; i++) await c.login('alice', 'wrong pass')
    await c.signIn(alice)
    expect(srv.ctx.ipLimiter.attempts.size).toBe(0)
    expect(srv.ctx.userLimiter.attempts.size).toBe(0)
  })
})

describe('sessions', () => {
  it('survive a restart, and only token hashes are stored', async () => {
    const c = await new Client(srv).signIn(alice)
    const token = c.cookie.split('=')[1]
    const stored = fs.readFileSync(path.join(dir, 'sessions.json'), 'utf-8')
    expect(stored).not.toContain(token)
    expect((fs.statSync(path.join(dir, 'sessions.json')).mode & 0o777).toString(8)).toBe('600')
    expect((fs.statSync(path.join(dir, 'users.json')).mode & 0o777).toString(8)).toBe('600')

    await srv.close()
    srv = await startServer(dir) // same folder, new app: nothing kept in memory
    const restarted = new Client(srv)
    restarted.cookie = c.cookie
    expect((await restarted.fetch('/api/transactions')).status).toBe(200)
  })

  it('a password change ends the other sessions, not this one', async () => {
    const u = await seedUser(srv, 'carol')
    const phone = await new Client(srv).signIn(u)
    const laptop = await new Client(srv).signIn(u)
    const res = await laptop.send('PUT', '/api/users/me/password', { currentPassword: u.password, newPassword: 'a whole new one' })
    expect(res.status).toBe(200)
    expect((await laptop.fetch('/api/transactions')).status).toBe(200)
    expect((await phone.fetch('/api/transactions')).status).toBe(401)
    expect((await new Client(srv).login('carol', u.password)).status).toBe(401)
    expect((await new Client(srv).login('carol', 'a whole new one')).status).toBe(200)
  })

  it('needs the right current password to change it', async () => {
    const u = await seedUser(srv, 'dave')
    const c = await new Client(srv).signIn(u)
    expect((await c.send('PUT', '/api/users/me/password', { currentPassword: 'nope', newPassword: 'a whole new one' })).status).toBe(400)
    expect((await c.send('PUT', '/api/users/me/password', { currentPassword: u.password, newPassword: 'short' })).status).toBe(400)
  })

  it('"sign out other sessions" does just that', async () => {
    const u = await seedUser(srv, 'erin')
    const a = await new Client(srv).signIn(u)
    const b = await new Client(srv).signIn(u)
    expect((await b.send('POST', '/api/users/me/sign-out-others')).status).toBe(200)
    expect((await a.fetch('/api/settings')).status).toBe(401)
    expect((await b.fetch('/api/settings')).status).toBe(200)
    expect(srv.ctx.sessions.countFor(u.user.id)).toBe(1)
  })

  it('sign-out ends the session on the server', async () => {
    const c = await new Client(srv).signIn(alice)
    const cookie = c.cookie
    await c.send('POST', '/api/auth/logout')
    const stale = new Client(srv)
    stale.cookie = cookie
    expect((await stale.fetch('/api/settings')).status).toBe(401)
  })

  it('moving to a new authenticator ends the other sessions and needs a code from it', async () => {
    const u = await seedUser(srv, 'frank')
    const other = await new Client(srv).signIn(u)
    const c = await new Client(srv).signIn(u)
    expect((await c.send('POST', '/api/users/me/totp/setup', { password: 'wrong' })).status).toBe(400)
    const { secret } = await json(await c.send('POST', '/api/users/me/totp/setup', { password: u.password }))
    expect((await c.send('POST', '/api/users/me/totp/confirm', { code: '000000' })).status).toBe(400)
    const done = await json(await c.send('POST', '/api/users/me/totp/confirm', { code: totpCode(secret) }))
    expect(done.recoveryCodes).toHaveLength(10)
    expect((await other.fetch('/api/settings')).status).toBe(401)
    expect((await c.fetch('/api/settings')).status).toBe(200)
    expect(srv.ctx.registry.get(u.user.id)!.totp!.secret).toBe(secret)
  })

  it('new recovery codes need a current code and replace the old ones', async () => {
    const u = await seedUser(srv, 'gina')
    const c = await new Client(srv).signIn(u)
    srv.ctx.registry.update(u.user.id, x => { x.totp!.lastStep = 0 })
    expect((await c.send('POST', '/api/users/me/totp/recovery-codes', { code: '000000' })).status).toBe(400)
    const { recoveryCodes } = await json(await c.send('POST', '/api/users/me/totp/recovery-codes', { code: totpCode(u.secret!) }))
    expect(recoveryCodes).toHaveLength(10)
    expect(srv.ctx.registry.get(u.user.id)!.totp!.recoveryCodes).toHaveLength(10)
  })

  it('a temporary password allows nothing but choosing a new one', async () => {
    const u = await seedUser(srv, 'temp', { mustChangePassword: true })
    const c = await new Client(srv).signIn(u)
    const blocked = await c.fetch('/api/transactions')
    expect(blocked.status).toBe(403)
    expect(await json(blocked)).toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' })
    expect((await c.send('PUT', '/api/users/me/password', { currentPassword: u.password, newPassword: u.password })).status).toBe(400)
    expect((await c.send('PUT', '/api/users/me/password', { currentPassword: u.password, newPassword: 'mine and only mine' })).status).toBe(200)
    expect((await c.fetch('/api/transactions')).status).toBe(200)
  })

  it('renames a user, refusing taken or invalid names', async () => {
    const u = await seedUser(srv, 'hank')
    const c = await new Client(srv).signIn(u)
    expect((await c.send('PUT', '/api/users/me/username', { username: 'alice' })).status).toBe(409)
    expect((await c.send('PUT', '/api/users/me/username', { username: '../x' })).status).toBe(400)
    expect(await json(await c.send('PUT', '/api/users/me/username', { username: 'Henry' }))).toMatchObject({ user: { username: 'henry' } })
    expect((await c.fetch('/api/settings')).status).toBe(200)
  })
})
