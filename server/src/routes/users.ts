import fs from 'fs'
import { Router, type Request, type Response } from 'express'
import { currentUser, requireAdmin, setSessionCookie, type AuthContext } from '../auth.js'
import { hashPassword, passwordProblem, verifyPassword } from '../passwords.js'
import { isUserId, userDir } from '../paths.js'
import { SESSION_TTL_MS } from '../sessions.js'
import { generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, otpauthUri, verifyTotp } from '../totp.js'
import { normalizeUsername, publicUser, USERNAME_RULES, type User } from '../users.js'
import { HttpError } from '../validate.js'

/**
 * Users (people who sign in; bank accounts are routes/accounts.ts).
 *
 * /me/…   the signed-in user: password, username, authenticator, sessions.
 * /…      admins only: list, create, enable/disable, role, reset, delete.
 *
 * There's no sign-up: only an admin creates users. Everything that changes how
 * someone signs in (password, authenticator, disable) raises their
 * sessionVersion, which ends their other sessions at once.
 */
export function usersRouter(ctx: AuthContext): Router {
  const router = Router()

  const body = (req: Request) => (req.body ?? {}) as Record<string, unknown>

  /** Revoke every session of `user`, then give this request a fresh one. */
  function keepOnlyThisSession(req: Request, res: Response, user: User): void {
    ctx.sessions.revokeUser(user.id)
    const token = ctx.sessions.create(user, 'full', SESSION_TTL_MS)
    setSessionCookie(req, res, token, SESSION_TTL_MS)
  }

  /** The current password, checked; wrong guesses count like failed sign-ins. */
  async function checkCurrentPassword(req: Request, given: unknown): Promise<void> {
    const me = currentUser(req)
    if (ctx.userLimiter.retryAfter(me.username)) throw new HttpError(429, 'Too many wrong passwords. Try again later.')
    if (typeof given !== 'string' || !(await verifyPassword(given, me.passwordHash))) {
      ctx.userLimiter.fail(me.username)
      throw new HttpError(400, 'Your current password is wrong.')
    }
  }

  const wrap = (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
    (req: Request, res: Response, next: (e?: unknown) => void) => {
      Promise.resolve().then(() => fn(req, res)).catch(next)
    }

  // ── The signed-in user ───────────────────────────────────────────────────

  router.put('/me/password', wrap(async (req, res) => {
    const { currentPassword, newPassword } = body(req)
    const problem = passwordProblem(newPassword)
    if (problem) throw new HttpError(400, problem)
    await checkCurrentPassword(req, currentPassword)
    if (newPassword === currentPassword) throw new HttpError(400, 'Choose a password different from the current one.')
    const passwordHash = await hashPassword(newPassword as string)
    const user = ctx.registry.update(currentUser(req).id, u => {
      u.passwordHash = passwordHash
      u.mustChangePassword = false
      u.sessionVersion++
    })
    keepOnlyThisSession(req, res, user)
    res.json({ user: publicUser(user) })
  }))

  router.put('/me/username', wrap((req, res) => {
    const username = normalizeUsername(body(req).username)
    if (!username) throw new HttpError(400, USERNAME_RULES)
    const user = ctx.registry.update(currentUser(req).id, u => { u.username = username })
    res.json({ user: publicUser(user) })
  }))

  router.post('/me/sign-out-others', wrap((req, res) => {
    const user = ctx.registry.update(currentUser(req).id, u => { u.sessionVersion++ })
    keepOnlyThisSession(req, res, user)
    res.json({ ok: true })
  }))

  /** Move to a new authenticator, step 1: a new secret, held in this session until confirmed. */
  router.post('/me/totp/setup', wrap(async (req, res) => {
    await checkCurrentPassword(req, body(req).password)
    const secret = generateTotpSecret()
    ctx.sessions.update(req.sessionId!, r => { r.pendingSecret = secret })
    res.json({ secret, uri: otpauthUri(secret, currentUser(req).username) })
  }))

  /** Step 2: a code from the new authenticator replaces the old one; other sessions end. */
  router.post('/me/totp/confirm', wrap((req, res) => {
    const pending = ctx.sessions.getById(req.sessionId!)?.pendingSecret
    if (!pending) throw new HttpError(400, 'Start the setup first.')
    const step = verifyTotp(pending, body(req).code, undefined)
    if (step === null) throw new HttpError(400, 'Invalid code')
    const recoveryCodes = generateRecoveryCodes()
    const user = ctx.registry.update(currentUser(req).id, u => {
      u.totp = { secret: pending, enabledAt: new Date().toISOString(), lastStep: step, recoveryCodes: recoveryCodes.map(hashRecoveryCode) }
      u.sessionVersion++
    })
    keepOnlyThisSession(req, res, user)
    res.json({ user: publicUser(user), recoveryCodes })
  }))

  /** New recovery codes (the old ones stop working), with a current code from the authenticator. */
  router.post('/me/totp/recovery-codes', wrap((req, res) => {
    const me = currentUser(req)
    if (!me.totp) throw new HttpError(400, 'Two-factor authentication is not set up.')
    const step = verifyTotp(me.totp.secret, body(req).code, me.totp.lastStep)
    if (step === null) {
      ctx.userLimiter.fail(me.username)
      throw new HttpError(400, 'Invalid code')
    }
    const recoveryCodes = generateRecoveryCodes()
    const user = ctx.registry.update(me.id, u => {
      u.totp!.lastStep = step
      u.totp!.recoveryCodes = recoveryCodes.map(hashRecoveryCode)
    })
    res.json({ user: publicUser(user), recoveryCodes })
  }))

  // ── Admins ───────────────────────────────────────────────────────────────

  router.use(requireAdmin)

  /** The target of an admin route; ids that aren't server-made are simply not found. */
  function target(req: Request): User {
    const id = String(req.params.id)
    const user = isUserId(id) ? ctx.registry.get(id) : null
    if (!user) throw new HttpError(404, 'No such user')
    return user
  }

  /** Admin routes that sign a user out can't be used on yourself: Profile does that. */
  function notSelf(req: Request, user: User, what: string): void {
    if (user.id === currentUser(req).id) throw new HttpError(400, `To ${what} for yourself, use your profile.`)
  }

  router.get('/', (_req, res) => {
    res.json(ctx.registry.list().map(publicUser).sort((a, b) => a.username.localeCompare(b.username)))
  })

  router.post('/', wrap(async (req, res) => {
    const { username: rawName, password, role } = body(req)
    const username = normalizeUsername(rawName)
    if (!username) throw new HttpError(400, USERNAME_RULES)
    if (role !== 'admin' && role !== 'member') throw new HttpError(400, 'Role must be admin or member.')
    const problem = passwordProblem(password)
    if (problem) throw new HttpError(400, problem)
    if (ctx.registry.findByUsername(username)) throw new HttpError(409, `The username “${username}” is taken`)
    const passwordHash = await hashPassword(password as string)
    const user = ctx.registry.create({ username, passwordHash, role, mustChangePassword: true })
    console.log(`Users: ${currentUser(req).username} created ${role} "${username}"`)
    res.status(201).json(publicUser(user))
  }))

  /** Role and enabled/disabled. Refused if it would leave no enabled admin. */
  router.patch('/:id', wrap((req, res) => {
    const { role, disabled } = body(req)
    if (role !== undefined && role !== 'admin' && role !== 'member') throw new HttpError(400, 'Role must be admin or member.')
    if (disabled !== undefined && typeof disabled !== 'boolean') throw new HttpError(400, 'disabled must be true or false.')
    const before = target(req)
    const user = ctx.registry.update(before.id, u => {
      if (role !== undefined) u.role = role
      if (disabled !== undefined) u.disabled = disabled
      if (disabled === true) u.sessionVersion++
    })
    if (disabled === true) ctx.sessions.revokeUser(user.id)
    console.log(`Users: ${currentUser(req).username} changed "${user.username}": ${JSON.stringify({ role, disabled })}`)
    res.json(publicUser(user))
  }))

  /** A temporary password: the user must choose a new one at their next sign-in. */
  router.put('/:id/password', wrap(async (req, res) => {
    const before = target(req)
    notSelf(req, before, 'change the password')
    const { password } = body(req)
    const problem = passwordProblem(password)
    if (problem) throw new HttpError(400, problem)
    const passwordHash = await hashPassword(password as string)
    const user = ctx.registry.update(before.id, u => {
      u.passwordHash = passwordHash
      u.mustChangePassword = true
      u.sessionVersion++
    })
    ctx.sessions.revokeUser(user.id)
    console.log(`Users: ${currentUser(req).username} set a temporary password for "${user.username}"`)
    res.json(publicUser(user))
  }))

  /** For a lost phone: the user sets up a new authenticator at their next sign-in. */
  router.post('/:id/totp/reset', wrap((req, res) => {
    const before = target(req)
    notSelf(req, before, 'reset two-factor authentication')
    const user = ctx.registry.update(before.id, u => {
      u.totp = null
      u.sessionVersion++
    })
    ctx.sessions.revokeUser(user.id)
    console.log(`Users: ${currentUser(req).username} reset two-factor authentication for "${user.username}"`)
    res.json(publicUser(user))
  }))

  /**
   * Delete a user and all their data. The body must repeat their username, so
   * a stray request (or a wrong row clicked) can't do it.
   */
  router.delete('/:id', wrap((req, res) => {
    const user = target(req)
    if (normalizeUsername(body(req).confirmUsername) !== user.username) {
      throw new HttpError(400, `Type the username “${user.username}” to confirm.`)
    }
    // Registry first: if deleting the folder fails or the server stops half
    // way, the user is already gone and the leftover folder is only logged
    ctx.registry.remove(user.id)
    ctx.sessions.revokeUser(user.id)
    const dir = userDir(ctx.dataDir, user.id)
    fs.rmSync(dir, { recursive: true, force: true })
    console.log(`Users: ${currentUser(req).username} deleted "${user.username}" and ${dir}`)
    res.json({ deleted: 1 })
  }))

  return router
}
