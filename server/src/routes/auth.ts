import { Router, type Request, type Response } from 'express'
import {
  clearSessionCookie, COOKIE_NAME, resolveSession, setSessionCookie,
  type AuthContext, type ResolvedSession,
} from '../auth.js'
import { dummyHash, PASSWORD_MAX, verifyPassword } from '../passwords.js'
import { formatWait } from '../rateLimit.js'
import { PREAUTH_TTL_MS, SESSION_TTL_MS } from '../sessions.js'
import {
  generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, isRecoveryCodeFormat, otpauthUri, verifyTotp,
} from '../totp.js'
import { publicUser, type User } from '../users.js'

/** Wrong codes allowed in one pre-auth session before the password is asked again. */
const MAX_CODE_FAILURES = 5

const INVALID_LOGIN = 'Invalid username or password'

/**
 * Signing in, in two steps:
 *
 * 1. POST /login with username and password. Right or wrong, unknown user or
 *    not, it costs one scrypt hash and gets the same error, so neither the
 *    answer nor its timing tells which usernames exist. A right password opens
 *    a 5-minute pre-auth session for step 2 only.
 * 2. POST /totp with a code from the authenticator app (or a recovery code).
 *    Users with no authenticator yet set one up instead: POST /totp/setup for
 *    a secret, then /totp/setup/confirm with a code from it. TOTP is required
 *    for everyone; there's no way around step 2.
 *
 * Failures at either step count against the client IP and the username.
 */
export function authRouter(ctx: AuthContext): Router {
  const router = Router()

  /** The key failures are counted under for a username as typed. */
  const usernameKey = (raw: unknown) => (typeof raw === 'string' ? raw.trim().toLowerCase().slice(0, 64) : '')

  /** Answer 429 and return true if the IP or the username is locked out. */
  function lockedOut(req: Request, res: Response, username: string): boolean {
    const wait = Math.max(ctx.ipLimiter.retryAfter(req.ip ?? 'unknown'), username ? ctx.userLimiter.retryAfter(username) : 0)
    if (!wait) return false
    res.setHeader('Retry-After', String(wait))
    res.status(429).json({ error: `Too many failed attempts. Try again in ${formatWait(wait)}.`, retryAfter: wait })
    return true
  }

  function countFailure(req: Request, username: string): void {
    const ip = req.ip ?? 'unknown'
    const ipLock = ctx.ipLimiter.fail(ip)
    const userLock = username ? ctx.userLimiter.fail(username) : 0
    if (ipLock) console.warn(`Sign-in: repeated failures from ${ip}, locked for ${ipLock / 1000}s`)
    if (userLock) console.warn(`Sign-in: repeated failures for username "${username}", locked for ${userLock / 1000}s`)
  }

  /** Replace the pre-auth session with a full one. */
  function completeSignIn(req: Request, res: Response, session: ResolvedSession, user: User): void {
    ctx.sessions.deleteById(session.id)
    const token = ctx.sessions.create(user, 'full', SESSION_TTL_MS)
    setSessionCookie(req, res, token, SESSION_TTL_MS)
    ctx.ipLimiter.clear(req.ip ?? 'unknown')
    ctx.userLimiter.clear(user.username)
  }

  /** A wrong code: counted, and after too many the pre-auth session ends. */
  function wrongCode(req: Request, res: Response, session: ResolvedSession): void {
    countFailure(req, session.user.username)
    const failures = (session.record.failures ?? 0) + 1
    if (failures >= MAX_CODE_FAILURES) {
      ctx.sessions.deleteById(session.id)
      clearSessionCookie(req, res)
      res.status(401).json({ error: 'Too many wrong codes. Sign in again.', restart: true })
      return
    }
    ctx.sessions.update(session.id, r => { r.failures = failures })
    res.status(401).json({ error: 'Invalid code' })
  }

  const expired = (res: Response) =>
    res.status(401).json({ error: 'Your sign-in has expired. Enter your password again.', restart: true })

  router.post('/login', async (req, res, next) => {
    try {
      const body = (req.body ?? {}) as { username?: unknown; password?: unknown }
      const key = usernameKey(body.username)
      if (lockedOut(req, res, key)) return

      const password = typeof body.password === 'string' && body.password.length <= PASSWORD_MAX ? body.password : null
      const user = ctx.registry.findByUsername(body.username)
      // Always one hash, against a dummy when there's no such user
      const matches = await verifyPassword(password ?? '', user?.passwordHash ?? await dummyHash())
      if (!user || user.disabled || password === null || !matches) {
        countFailure(req, key)
        res.status(401).json({ error: INVALID_LOGIN })
        return
      }

      // A session already open in this browser is replaced
      const previous = ctx.sessions.get(req.cookies?.[COOKIE_NAME])
      if (previous) ctx.sessions.deleteById(previous.id)

      const stage = user.totp ? 'totp' : 'totp-setup'
      const token = ctx.sessions.create(user, stage, PREAUTH_TTL_MS)
      setSessionCookie(req, res, token, PREAUTH_TTL_MS)
      res.json({ stage })
    } catch (e) {
      next(e)
    }
  })

  /** Second step: a code from the authenticator, or a recovery code. */
  router.post('/totp', (req, res) => {
    const session = resolveSession(ctx, req, ['totp'])
    if (!session) return expired(res)
    if (lockedOut(req, res, session.user.username)) return
    const totp = session.user.totp
    if (!totp) return expired(res)

    const code = typeof (req.body as { code?: unknown })?.code === 'string' ? (req.body as { code: string }).code : ''
    // Checked and saved without awaiting anything in between, so two requests
    // can't both use the same code
    if (isRecoveryCodeFormat(code)) {
      const idx = totp.recoveryCodes.indexOf(hashRecoveryCode(code))
      if (idx === -1) return wrongCode(req, res, session)
      const user = ctx.registry.update(session.user.id, u => { u.totp!.recoveryCodes.splice(idx, 1) })
      console.warn(`Sign-in: ${user.username} used a recovery code (${user.totp!.recoveryCodes.length} left)`)
      completeSignIn(req, res, session, user)
      return res.json({ user: publicUser(user), usedRecoveryCode: true })
    }

    const step = verifyTotp(totp.secret, code, totp.lastStep)
    if (step === null) return wrongCode(req, res, session)
    const user = ctx.registry.update(session.user.id, u => { u.totp!.lastStep = step })
    completeSignIn(req, res, session, user)
    res.json({ user: publicUser(user) })
  })

  /** First sign-in: a new secret for the authenticator app. Calling again replaces it. */
  router.post('/totp/setup', (req, res) => {
    const session = resolveSession(ctx, req, ['totp-setup'])
    if (!session) return expired(res)
    const secret = generateTotpSecret()
    ctx.sessions.update(session.id, r => { r.pendingSecret = secret })
    res.json({ secret, uri: otpauthUri(secret, session.user.username) })
  })

  /** First sign-in: a code from the new secret turns TOTP on and completes the sign-in. */
  router.post('/totp/setup/confirm', (req, res) => {
    const session = resolveSession(ctx, req, ['totp-setup'])
    if (!session) return expired(res)
    if (lockedOut(req, res, session.user.username)) return
    const secret = session.record.pendingSecret
    if (!secret) return res.status(400).json({ error: 'Start the setup first.' })
    const step = verifyTotp(secret, (req.body as { code?: unknown })?.code, undefined)
    if (step === null) return wrongCode(req, res, session)

    const recoveryCodes = generateRecoveryCodes()
    const user = ctx.registry.update(session.user.id, u => {
      u.totp = {
        secret,
        enabledAt: new Date().toISOString(),
        lastStep: step,
        recoveryCodes: recoveryCodes.map(hashRecoveryCode),
      }
    })
    console.log(`Sign-in: ${user.username} set up two-factor authentication`)
    completeSignIn(req, res, session, user)
    res.json({ user: publicUser(user), recoveryCodes })
  })

  /** Who this browser is signed in as, and how far: any stage, so the app knows which screen to show. */
  router.get('/me', (req, res) => {
    const session = resolveSession(ctx, req, ['full', 'totp', 'totp-setup'])
    if (!session) return res.status(401).json({ error: 'Unauthorized' })
    res.json({ stage: session.record.stage, user: publicUser(session.user) })
  })

  router.post('/logout', (req, res) => {
    const session = ctx.sessions.get(req.cookies?.[COOKIE_NAME])
    if (session) ctx.sessions.deleteById(session.id)
    clearSessionCookie(req, res)
    res.json({ ok: true })
  })

  return router
}
