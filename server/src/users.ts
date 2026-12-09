import fs from 'fs'
import { v4 as uuid } from 'uuid'
import * as z from 'zod'
import type { PublicUser, UserRole } from '../../src/types/index.js'
import { writeFileAtomic } from './store.js'
import { HttpError } from './validate.js'
import { isUserId } from './paths.js'

/**
 * The people who can sign in, in data/users.json (0600, written atomically).
 * Not to be confused with bank accounts (accounts.ts): these are users.
 *
 * Nothing here is ever sent to a browser as is: routes answer with
 * publicUser(), which drops the password hash and the TOTP secret, and no
 * export or backup includes this file.
 */

export interface UserTotp {
  /** Base32 secret shared with the authenticator app. */
  secret: string
  enabledAt: string
  /** The last time step a code was accepted for: no code works twice. */
  lastStep: number
  /** SHA-256 of each unused recovery code. */
  recoveryCodes: string[]
}

export interface User {
  id: string
  username: string
  /** scrypt$N$r$p$salt$hash, see passwords.ts */
  passwordHash: string
  role: UserRole
  createdAt: string
  disabled: boolean
  /** Sessions carry the value they were made with; raising it signs the user out everywhere. */
  sessionVersion: number
  /** Set by an admin's temporary password: nothing else works until it's changed. */
  mustChangePassword: boolean
  /** Two-factor sign-in, required for everyone. Null until set up on first sign-in. */
  totp: UserTotp | null
}

const userSchema = z.object({
  id: z.string().refine(isUserId, 'not a user id'),
  username: z.string(),
  passwordHash: z.string(),
  role: z.enum(['admin', 'member']),
  createdAt: z.string(),
  disabled: z.boolean(),
  sessionVersion: z.number().int().nonnegative(),
  mustChangePassword: z.boolean(),
  totp: z.object({
    secret: z.string(),
    enabledAt: z.string(),
    lastStep: z.number().int(),
    recoveryCodes: z.array(z.string()),
  }).nullable(),
})
const registrySchema = z.object({ version: z.literal(1), users: z.array(userSchema) })

/** Lower-case letters, digits, dot, dash and underscore; 3 to 32 characters. */
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/
export const USERNAME_RULES = 'Usernames are 3 to 32 characters: letters, digits, dot, dash or underscore, starting with a letter or digit.'

/** The stored form of a username (they're case-insensitive), or null if it isn't one. */
export function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.trim().toLowerCase()
  return USERNAME.test(name) ? name : null
}

export function publicUser(u: User): PublicUser {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    createdAt: u.createdAt,
    disabled: u.disabled,
    mustChangePassword: u.mustChangePassword,
    totpEnabled: !!u.totp,
    recoveryCodesLeft: u.totp?.recoveryCodes.length ?? 0,
  }
}

/** users.json exists but can't be used. The server won't guess: it stops. */
export class RegistryError extends HttpError {
  constructor(message: string) {
    super(503, message)
  }
}

export class UserRegistry {
  private users: User[] = []
  /** What the file looked like when last read or written, to notice outside changes (the CLI). */
  private signature = ''

  constructor(readonly file: string) {
    this.refresh()
  }

  /** True once there's a users.json, i.e. after the first start. */
  exists(): boolean {
    return fs.existsSync(this.file)
  }

  /**
   * Re-read the file if something else changed it (the reset-password CLI can
   * run while the server does). Cheap: one stat per call.
   */
  private refresh(): void {
    let stat: fs.Stats
    try {
      stat = fs.statSync(this.file)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
        this.users = []
        this.signature = ''
        return
      }
      throw new RegistryError(`${this.file} can't be read: ${(e as Error).message}`)
    }
    const signature = `${stat.ino}:${stat.size}:${stat.mtimeMs}`
    if (signature === this.signature) return
    let parsed: unknown
    try {
      parsed = JSON.parse(fs.readFileSync(this.file, 'utf-8'))
    } catch (e) {
      throw new RegistryError(`${this.file} is not valid JSON: ${(e as Error).message}`)
    }
    const result = registrySchema.safeParse(parsed)
    if (!result.success) throw new RegistryError(`${this.file} is not a valid user list: ${result.error.message}`)
    this.users = result.data.users
    this.signature = signature
  }

  private save(users: User[]): void {
    assertConsistent(users)
    writeFileAtomic(this.file, JSON.stringify({ version: 1, users }, null, 2))
    this.users = users
    const stat = fs.statSync(this.file)
    this.signature = `${stat.ino}:${stat.size}:${stat.mtimeMs}`
  }

  list(): User[] {
    this.refresh()
    return this.users.map(u => structuredClone(u))
  }

  get(id: string): User | null {
    this.refresh()
    const u = this.users.find(x => x.id === id)
    return u ? structuredClone(u) : null
  }

  findByUsername(raw: unknown): User | null {
    const name = normalizeUsername(raw)
    if (!name) return null
    this.refresh()
    const u = this.users.find(x => x.username === name)
    return u ? structuredClone(u) : null
  }

  create(input: { username: string; passwordHash: string; role: UserRole; mustChangePassword: boolean; id?: string }): User {
    this.refresh()
    const username = normalizeUsername(input.username)
    if (!username) throw new HttpError(400, USERNAME_RULES)
    const user: User = {
      id: input.id ?? uuid(),
      username,
      passwordHash: input.passwordHash,
      role: input.role,
      createdAt: new Date().toISOString(),
      disabled: false,
      sessionVersion: 0,
      mustChangePassword: input.mustChangePassword,
      totp: null,
    }
    this.save([...this.users.map(u => structuredClone(u)), user])
    return structuredClone(user)
  }

  /** Change one user. Refused (and nothing saved) if it would leave no enabled admin. */
  update(id: string, change: (u: User) => void): User {
    this.refresh()
    const users = this.users.map(u => structuredClone(u))
    const user = users.find(u => u.id === id)
    if (!user) throw new HttpError(404, 'No such user')
    change(user)
    this.save(users)
    return structuredClone(user)
  }

  remove(id: string): void {
    this.refresh()
    if (!this.users.some(u => u.id === id)) throw new HttpError(404, 'No such user')
    this.save(this.users.filter(u => u.id !== id).map(u => structuredClone(u)))
  }
}

/** The rules every saved user list follows. */
function assertConsistent(users: User[]): void {
  if (users.length && !users.some(u => u.role === 'admin' && !u.disabled)) {
    throw new HttpError(409, 'There must be at least one enabled admin. Make someone else an admin first.')
  }
  const names = new Set<string>()
  for (const u of users) {
    if (names.has(u.username)) throw new HttpError(409, `The username “${u.username}” is taken`)
    names.add(u.username)
  }
}
