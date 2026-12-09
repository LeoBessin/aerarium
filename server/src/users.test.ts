import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'fs'
import { Client, json, seedUser, startServer, tempDir, type SeededUser, type TestServer } from './__testing__/helpers.js'
import { totpCode } from './totp.js'

const dir = tempDir()
let srv: TestServer
let admin: SeededUser
let member: SeededUser
let asAdmin: Client
let asMember: Client

beforeAll(async () => {
  srv = await startServer(dir)
  admin = await seedUser(srv, 'boss', { role: 'admin' })
  member = await seedUser(srv, 'worker')
  asAdmin = await new Client(srv).signIn(admin)
  asMember = await new Client(srv).signIn(member)
})

afterAll(async () => {
  await srv?.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('admin routes', () => {
  it('are refused to members with 403', async () => {
    const routes: [string, string, unknown?][] = [
      ['GET', '/api/users'],
      ['POST', '/api/users', { username: 'sneaky', password: 'long enough', role: 'admin' }],
      ['PATCH', `/api/users/${member.user.id}`, { role: 'admin' }],
      ['PATCH', `/api/users/${admin.user.id}`, { disabled: true }],
      ['PUT', `/api/users/${admin.user.id}/password`, { password: 'long enough' }],
      ['POST', `/api/users/${admin.user.id}/totp/reset`],
      ['DELETE', `/api/users/${admin.user.id}`, { confirmUsername: 'boss' }],
    ]
    for (const [method, p, body] of routes) expect((await asMember.send(method, p, body)).status, `${method} ${p}`).toBe(403)
    expect(srv.ctx.registry.get(member.user.id)!.role).toBe('member')
    expect(srv.ctx.registry.findByUsername('sneaky')).toBeNull()
  })

  it('list users without any secret', async () => {
    const list = await json(await asAdmin.fetch('/api/users'))
    expect(list.map((u: { username: string }) => u.username)).toEqual(['boss', 'worker'])
    expect(JSON.stringify(list)).not.toMatch(/passwordHash|secret|scrypt|recoveryCodes"/)
  })

  it('create a user who must set a new password and an authenticator at first sign-in', async () => {
    const res = await asAdmin.send('POST', '/api/users', { username: 'Newcomer', password: 'temporary pw', role: 'member' })
    expect(res.status).toBe(201)
    const created = await json(res)
    expect(created).toMatchObject({ username: 'newcomer', role: 'member', mustChangePassword: true, totpEnabled: false })
    expect((await asAdmin.send('POST', '/api/users', { username: 'newcomer', password: 'temporary pw', role: 'member' })).status).toBe(409)
    expect((await asAdmin.send('POST', '/api/users', { username: 'x', password: 'temporary pw', role: 'member' })).status).toBe(400)
    expect((await asAdmin.send('POST', '/api/users', { username: 'okname', password: 'short', role: 'member' })).status).toBe(400)
    expect((await asAdmin.send('POST', '/api/users', { username: 'okname', password: 'long enough', role: 'root' })).status).toBe(400)

    const c = new Client(srv)
    expect(await json(await c.login('newcomer', 'temporary pw'))).toEqual({ stage: 'totp-setup' })
    const { secret } = await json(await c.send('POST', '/api/auth/totp/setup'))
    await c.send('POST', '/api/auth/totp/setup/confirm', { code: totpCode(secret) })
    expect((await c.fetch('/api/transactions')).status).toBe(403)
    await c.send('PUT', '/api/users/me/password', { currentPassword: 'temporary pw', newPassword: 'my own password' })
    expect((await c.fetch('/api/transactions')).status).toBe(200)
  })

  it('disable a user, which ends their sessions at once', async () => {
    const u = await seedUser(srv, 'tobedisabled')
    const c = await new Client(srv).signIn(u)
    expect((await asAdmin.send('PATCH', `/api/users/${u.user.id}`, { disabled: true })).status).toBe(200)
    expect((await c.fetch('/api/settings')).status).toBe(401)
    expect((await new Client(srv).login('tobedisabled', u.password)).status).toBe(401)
    expect((await asAdmin.send('PATCH', `/api/users/${u.user.id}`, { disabled: false })).status).toBe(200)
    expect((await new Client(srv).login('tobedisabled', u.password)).status).toBe(200)
  })

  it('set a temporary password: old sessions end, the new one must be changed', async () => {
    const u = await seedUser(srv, 'forgetful')
    const c = await new Client(srv).signIn(u)
    expect((await asAdmin.send('PUT', `/api/users/${u.user.id}/password`, { password: 'temp pass 1' })).status).toBe(200)
    expect((await c.fetch('/api/settings')).status).toBe(401)
    expect(await json(await asAdmin.send('PUT', `/api/users/${admin.user.id}/password`, { password: 'temp pass 1' }))).toMatchObject({ error: expect.stringMatching(/profile/) })
    const again = await new Client(srv).signIn({ ...u, password: 'temp pass 1' })
    expect((await again.fetch('/api/settings')).status).toBe(403)
  })

  it('reset an authenticator: the user sets up a new one at next sign-in', async () => {
    const u = await seedUser(srv, 'lostphone')
    const c = await new Client(srv).signIn(u)
    expect((await asAdmin.send('POST', `/api/users/${u.user.id}/totp/reset`)).status).toBe(200)
    expect((await c.fetch('/api/settings')).status).toBe(401)
    expect(await json(await new Client(srv).login('lostphone', u.password))).toEqual({ stage: 'totp-setup' })
  })

  it('delete a user and their data, only with their username typed back', async () => {
    const u = await seedUser(srv, 'leaving')
    const c = await new Client(srv).signIn(u)
    await c.send('POST', '/api/transactions', { label: 'x', amount: 1, type: 'expense', date: '2026-12-01', categories: [] })
    expect(fs.existsSync(u.dataFile)).toBe(true)
    expect((await asAdmin.send('DELETE', `/api/users/${u.user.id}`)).status).toBe(400)
    expect((await asAdmin.send('DELETE', `/api/users/${u.user.id}`, { confirmUsername: 'worker' })).status).toBe(400)
    expect((await asAdmin.send('DELETE', `/api/users/${u.user.id}`, { confirmUsername: 'leaving' })).status).toBe(200)
    expect(fs.existsSync(u.dir)).toBe(false)
    expect((await c.fetch('/api/settings')).status).toBe(401)
    expect((await new Client(srv).login('leaving', u.password)).status).toBe(401)
  })

  it('answer 404 for ids that are not users, including path tricks', async () => {
    for (const id of ['nope', '..', '..%2F..', '00000000-0000-4000-8000-000000000000']) {
      expect((await asAdmin.send('PATCH', `/api/users/${id}`, { disabled: true })).status, id).toBe(404)
      expect((await asAdmin.send('DELETE', `/api/users/${id}`, { confirmUsername: 'x' })).status, id).toBe(404)
    }
  })
})

describe('the last admin', () => {
  it("can't disable, demote or delete themselves", async () => {
    for (const change of [{ disabled: true }, { role: 'member' }]) {
      const res = await asAdmin.send('PATCH', `/api/users/${admin.user.id}`, change)
      expect(res.status).toBe(409)
      expect((await json(res)).error).toMatch(/at least one enabled admin/)
    }
    expect((await asAdmin.send('DELETE', `/api/users/${admin.user.id}`, { confirmUsername: 'boss' })).status).toBe(409)
    expect(srv.ctx.registry.get(admin.user.id)).toMatchObject({ role: 'admin', disabled: false })
    expect((await asAdmin.fetch('/api/users')).status).toBe(200)
  })

  it("isn't the last once there's another enabled admin; a disabled one doesn't count", async () => {
    const second = await seedUser(srv, 'deputy', { role: 'admin' })
    srv.ctx.registry.update(second.user.id, u => { u.disabled = true })
    expect((await asAdmin.send('PATCH', `/api/users/${admin.user.id}`, { role: 'member' })).status).toBe(409)
    srv.ctx.registry.update(second.user.id, u => { u.disabled = false })
    expect((await asAdmin.send('PATCH', `/api/users/${admin.user.id}`, { role: 'member' })).status).toBe(200)
    // Now a member: admin routes are closed to them
    expect((await asAdmin.fetch('/api/users')).status).toBe(403)
    // …and the remaining admin is the last one
    const deputy = await new Client(srv).signIn(second)
    expect((await deputy.send('PATCH', `/api/users/${second.user.id}`, { disabled: true })).status).toBe(409)
  })
})
