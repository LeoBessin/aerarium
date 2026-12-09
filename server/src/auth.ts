import path from 'path'
import type { NextFunction, Request, RequestHandler, Response } from 'express'
import { createStore, type DataStore } from './store.js'
import { userDir } from './paths.js'
import { UserRegistry, type User } from './users.js'
import { SessionStore, type SessionRecord, type SessionStage } from './sessions.js'
import { Backoff } from './rateLimit.js'

/**
 * Who is signed in, and the one place a request gets a data store. Everything
 * here is per app instance (not module state), so tests can run several
 * servers on separate folders, and a restart test can open the same one again.
 */
export interface AuthContext {
  dataDir: string
  registry: UserRegistry
  sessions: SessionStore
  /** Failed sign-ins per client IP. */
  ipLimiter: Backoff
  /** Failed sign-ins per username, whichever IPs they come from. */
  userLimiter: Backoff
}

export function createAuthContext(dataDir: string): AuthContext {
  return {
    dataDir,
    registry: new UserRegistry(path.join(dataDir, 'users.json')),
    sessions: new SessionStore(path.join(dataDir, 'sessions.json')),
    ipLimiter: new Backoff(5),
    // Looser than per IP: a lock here also stops the real user, so it should
    // only bite on a sustained attack, not on a few typos
    userLimiter: new Backoff(10),
  }
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** The signed-in user (set by requireSession). */
      user?: User
      /** Their session's id (the hash of the token). */
      sessionId?: string
      /** Their data, and only theirs. */
      store?: DataStore
    }
  }
}

export const COOKIE_NAME = 'aerarium_session'

export function setSessionCookie(req: Request, res: Response, token: string, maxAge: number): void {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'strict',
    // Secure whenever the page was served over HTTPS (directly, or through a
    // trusted proxy's X-Forwarded-Proto), so the cookie never travels in clear
    // text there, while plain-HTTP local use (http://localhost:3001) still works.
    secure: req.secure,
    maxAge,
  })
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, sameSite: 'strict', secure: req.secure })
}

export interface ResolvedSession {
  id: string
  record: SessionRecord
  user: User
}

/**
 * The request's session if it's still good: not expired, its user still
 * exists and is enabled, and hasn't revoked it (sessionVersion). A session
 * that fails any of these is deleted.
 */
export function resolveSession(ctx: AuthContext, req: Request, stages: SessionStage[]): ResolvedSession | null {
  const session = ctx.sessions.get(req.cookies?.[COOKIE_NAME])
  if (!session) return null
  const user = ctx.registry.get(session.record.userId)
  if (!user || user.disabled || user.sessionVersion !== session.record.sessionVersion) {
    ctx.sessions.deleteById(session.id)
    return null
  }
  if (!stages.includes(session.record.stage)) return null
  return { ...session, user }
}

/**
 * Data routes: a full session (password and TOTP code) is required, and the
 * request gets the signed-in user's store. Nothing else ever builds a store
 * for a request, so no route can reach another user's files.
 */
export function requireSession(ctx: AuthContext): RequestHandler {
  return (req, res, next) => {
    const session = resolveSession(ctx, req, ['full'])
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' })
      return
    }
    req.user = session.user
    req.sessionId = session.id
    req.store = createStore(userDir(ctx.dataDir, session.user.id))
    next()
  }
}

/** Paths a user with a temporary password may still use (relative to /api). */
const ALLOWED_BEFORE_PASSWORD_CHANGE = new Set(['/users/me/password'])

/** After an admin set a temporary password, nothing but changing it works. */
export const requirePasswordChanged: RequestHandler = (req, res, next) => {
  if (req.user?.mustChangePassword && !ALLOWED_BEFORE_PASSWORD_CHANGE.has(req.path)) {
    res.status(403).json({ error: 'Choose a new password first.', code: 'PASSWORD_CHANGE_REQUIRED' })
    return
  }
  next()
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.user?.role !== 'admin') {
    res.status(403).json({ error: 'Only an admin can do this.' })
    return
  }
  next()
}

/** The signed-in user's store. Throws (500) rather than ever falling back to anything. */
export function userStore(req: Request): DataStore {
  if (!req.store) throw new Error('No data store on this request: is the route behind requireSession?')
  return req.store
}

/** The signed-in user. */
export function currentUser(req: Request): User {
  if (!req.user) throw new Error('No user on this request: is the route behind requireSession?')
  return req.user
}
