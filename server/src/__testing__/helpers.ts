import fs from 'fs'
import os from 'os'
import path from 'path'
import type { AddressInfo } from 'net'
import type { Server } from 'http'
import { createApp } from '../app.js'
import type { AuthContext } from '../auth.js'
import { hashPassword } from '../passwords.js'
import { userDir } from '../paths.js'
import { generateTotpSecret, totpCode } from '../totp.js'
import type { User } from '../users.js'

/** A fresh temp folder; never the real data/. */
export function tempDir(prefix = 'aerarium-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

export interface TestServer {
  base: string
  ctx: AuthContext
  dataDir: string
  close(): Promise<void>
}

export async function startServer(dataDir: string): Promise<TestServer> {
  delete process.env.CORS_ORIGIN
  const app = createApp({ dataDir })
  const server: Server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    ctx: app.locals.auth as AuthContext,
    dataDir,
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}

export interface SeededUser {
  user: User
  password: string
  /** TOTP secret, if the user has one. */
  secret: string | null
  dir: string
  dataFile: string
}

/** A user straight into the registry, with TOTP already set up unless `totp: false`. */
export async function seedUser(
  srv: TestServer,
  username: string,
  options: { password?: string; role?: 'admin' | 'member'; totp?: boolean; mustChangePassword?: boolean } = {},
): Promise<SeededUser> {
  const password = options.password ?? `${username} password`
  const created = srv.ctx.registry.create({
    username,
    passwordHash: await hashPassword(password),
    role: options.role ?? 'member',
    mustChangePassword: options.mustChangePassword ?? false,
  })
  const secret = options.totp === false ? null : generateTotpSecret()
  const user = secret
    ? srv.ctx.registry.update(created.id, u => { u.totp = { secret, enabledAt: new Date().toISOString(), lastStep: 0, recoveryCodes: [] } })
    : created
  const dir = userDir(srv.dataDir, user.id)
  return { user, password, secret, dir, dataFile: path.join(dir, 'aerarium.json') }
}

/** Response bodies are untyped JSON; the assertions are what check their shape. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const json = (res: Response): Promise<any> => res.json()

/** A browser: keeps its session cookie between requests. */
export class Client {
  cookie = ''

  constructor(readonly srv: TestServer, readonly headers: Record<string, string> = {}) {}

  async fetch(p: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetch(`${this.srv.base}${p}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...this.headers, ...(this.cookie ? { Cookie: this.cookie } : {}), ...init.headers },
    })
    const set = res.headers.get('set-cookie')
    if (set) {
      const value = set.split(';')[0]
      this.cookie = /=$/.test(value) || /Expires=Thu, 01 Jan 1970/i.test(set) ? '' : value
    }
    return res
  }

  send(method: string, p: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return this.fetch(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers })
  }

  /** Step 1 only. */
  login(username: string, password: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return this.send('POST', '/api/auth/login', { username, password }, headers)
  }

  /**
   * Password then TOTP code: a full session. A code is accepted once per
   * 30-second step, and tests sign in many times a second, so the user's last
   * used step is reset first (replay protection has its own test).
   */
  async signIn(u: SeededUser): Promise<this> {
    const first = await this.login(u.user.username, u.password)
    if (first.status !== 200) throw new Error(`login failed: ${first.status} ${await first.text()}`)
    if (!u.secret) throw new Error('signIn needs a user with TOTP')
    this.srv.ctx.registry.update(u.user.id, x => { x.totp!.lastStep = 0 })
    const second = await this.send('POST', '/api/auth/totp', { code: totpCode(u.secret) })
    if (second.status !== 200) throw new Error(`totp failed: ${second.status} ${await second.text()}`)
    return this
  }
}
