import crypto from 'crypto'
import fs from 'fs'
import { writeFileAtomic } from './store.js'

/**
 * Sessions, in data/sessions.json (0600) so a restart doesn't sign everyone
 * out. Only a SHA-256 of each token is stored: someone who reads the file (a
 * backup of the volume, say) can't use what's in it to sign in.
 *
 * Signing in takes two steps. The password alone opens a short "pre-auth"
 * session that can only enter a TOTP code ('totp') or, for a user who has none
 * yet, set one up ('totp-setup'). A good code replaces it with a 'full'
 * session, the only kind the data routes accept.
 */

export type SessionStage = 'full' | 'totp' | 'totp-setup'

export interface SessionRecord {
  userId: string
  /** The user's sessionVersion when this was made; a higher one revokes it. */
  sessionVersion: number
  stage: SessionStage
  expiresAt: number
  /** Wrong TOTP codes entered in this pre-auth session. */
  failures?: number
  /** A TOTP secret being set up, until a code from it is confirmed. */
  pendingSecret?: string
}

export const SESSION_TTL_MS = 24 * 60 * 60 * 1000
export const PREAUTH_TTL_MS = 5 * 60 * 1000

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex')

export class SessionStore {
  private sessions = new Map<string, SessionRecord>()

  constructor(readonly file: string) {
    this.load()
  }

  private load(): void {
    let raw: string
    try {
      raw = fs.readFileSync(this.file, 'utf-8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`Sessions: can't read ${this.file}:`, (e as Error).message)
      return
    }
    try {
      const parsed = JSON.parse(raw) as Record<string, SessionRecord>
      const now = Date.now()
      for (const [hash, rec] of Object.entries(parsed)) {
        if (/^[0-9a-f]{64}$/.test(hash) && rec && typeof rec.userId === 'string' && typeof rec.expiresAt === 'number' && rec.expiresAt > now) {
          this.sessions.set(hash, rec)
        }
      }
    } catch (e) {
      // Losing sessions only means signing in again: not worth refusing to start
      console.error(`Sessions: ${this.file} is damaged (${(e as Error).message}); everyone will have to sign in again.`)
    }
  }

  private persist(): void {
    writeFileAtomic(this.file, JSON.stringify(Object.fromEntries(this.sessions)))
  }

  /** A new session; returns the token for the cookie (the only place it exists in clear). */
  create(user: { id: string; sessionVersion: number }, stage: SessionStage, ttlMs: number): string {
    const token = crypto.randomBytes(32).toString('base64url')
    this.sessions.set(hashToken(token), {
      userId: user.id,
      sessionVersion: user.sessionVersion,
      stage,
      expiresAt: Date.now() + ttlMs,
    })
    this.persist()
    return token
  }

  /** The session for a cookie value, or null (unknown or expired). */
  get(token: unknown): { id: string; record: SessionRecord } | null {
    if (typeof token !== 'string' || !token || token.length > 200) return null
    const id = hashToken(token)
    const record = this.sessions.get(id)
    if (!record) return null
    if (Date.now() > record.expiresAt) {
      this.deleteById(id)
      return null
    }
    return { id, record }
  }

  getById(id: string): SessionRecord | null {
    return this.sessions.get(id) ?? null
  }

  update(id: string, change: (r: SessionRecord) => void): void {
    const record = this.sessions.get(id)
    if (!record) return
    change(record)
    this.persist()
  }

  deleteById(id: string): void {
    if (this.sessions.delete(id)) this.persist()
  }

  /** Drop every session of a user (after a password change, disable, delete…). */
  revokeUser(userId: string): void {
    let changed = false
    for (const [id, rec] of this.sessions) {
      if (rec.userId === userId) {
        this.sessions.delete(id)
        changed = true
      }
    }
    if (changed) this.persist()
  }

  /** How many full sessions a user has; for tests and the profile page. */
  countFor(userId: string): number {
    let n = 0
    for (const rec of this.sessions.values()) if (rec.userId === userId && rec.stage === 'full') n++
    return n
  }

  sweep(now = Date.now()): void {
    let changed = false
    for (const [id, rec] of this.sessions) {
      if (rec.expiresAt < now) {
        this.sessions.delete(id)
        changed = true
      }
    }
    if (changed) this.persist()
  }
}
