import { Router } from 'express'
import crypto from 'crypto'

const router = Router()

const SESSION_TTL_MS = 24 * 60 * 60 * 1000 // 24h
const COOKIE_NAME = 'aerarium_session'

// In-memory session store: token → expiresAt
export const sessions = new Map<string, number>()

export function isValidSession(token: string | undefined): boolean {
  if (!token) return false
  const expiresAt = sessions.get(token)
  if (!expiresAt) return false
  if (Date.now() > expiresAt) {
    sessions.delete(token)
    return false
  }
  return true
}

// ── Brute-force protection ─────────────────────────────────────────────────
// Per client IP (req.ip, which honours X-Forwarded-For only from the proxies
// trusted in index.ts). The first FREE_ATTEMPTS failures cost nothing; after
// that each failure locks that IP out for twice as long as the last, from 1
// minute up to 1 hour. A success clears the record.

const FREE_ATTEMPTS = 5
const BASE_LOCK_MS = 60_000
const MAX_LOCK_MS = 60 * 60_000
/** A record with no failure for this long is forgotten. */
const FORGET_AFTER_MS = 24 * 60 * 60_000

interface Attempts { failures: number; lockedUntil: number; lastFailure: number }
export const attempts = new Map<string, Attempts>()

/** No lock for failures 1–5, then 1 min after the 6th, 2 after the 7th, 4, 8… up to 1 hour. */
export function lockDuration(failures: number): number {
  const over = failures - FREE_ATTEMPTS - 1
  return over < 0 ? 0 : Math.min(BASE_LOCK_MS * 2 ** over, MAX_LOCK_MS)
}

/** Compare in constant time, so response timing doesn't reveal how much of a guess was right. */
function passwordMatches(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false
  const a = crypto.createHash('sha256').update(given).digest()
  const b = crypto.createHash('sha256').update(expected).digest()
  return crypto.timingSafeEqual(a, b)
}

router.post('/login', (req, res) => {
  const ip = req.ip ?? 'unknown'
  const now = Date.now()
  const record = attempts.get(ip)

  if (record && record.lockedUntil > now) {
    const seconds = Math.ceil((record.lockedUntil - now) / 1000)
    res.setHeader('Retry-After', String(seconds))
    res.status(429).json({ error: `Too many wrong passwords. Try again in ${formatWait(seconds)}.`, retryAfter: seconds })
    return
  }

  const expected = process.env.AERARIUM_PASSWORD
  if (!expected || !passwordMatches((req.body as { password?: unknown })?.password, expected)) {
    const failures = (record?.failures ?? 0) + 1
    const lock = lockDuration(failures)
    attempts.set(ip, { failures, lockedUntil: now + lock, lastFailure: now })
    if (lock) console.warn(`Login: ${failures} failed attempts from ${ip}, locked for ${lock / 1000}s`)
    res.status(401).json({ error: 'Invalid password' })
    return
  }

  attempts.delete(ip)
  const token = crypto.randomBytes(32).toString('hex')
  sessions.set(token, now + SESSION_TTL_MS)
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'strict',
    // Secure whenever the page was served over HTTPS (directly, or through a
    // trusted proxy's X-Forwarded-Proto), so the cookie never travels in clear
    // text there, while plain-HTTP local use (http://localhost:3001) still works.
    secure: req.secure,
    maxAge: SESSION_TTL_MS,
  })
  res.json({ ok: true })
})

router.post('/logout', (req, res) => {
  const token = req.cookies?.[COOKIE_NAME]
  if (token) sessions.delete(token)
  res.clearCookie(COOKIE_NAME, { httpOnly: true, sameSite: 'strict', secure: req.secure })
  res.json({ ok: true })
})

function formatWait(seconds: number): string {
  if (seconds < 90) return `${seconds} seconds`
  return `${Math.ceil(seconds / 60)} minutes`
}

/** Drop expired sessions and stale attempt records once an hour. */
export function startSweeper(): NodeJS.Timeout {
  const timer = setInterval(() => {
    const now = Date.now()
    for (const [token, expiresAt] of sessions) if (expiresAt < now) sessions.delete(token)
    for (const [ip, a] of attempts) if (a.lockedUntil < now && now - a.lastFailure > FORGET_AFTER_MS) attempts.delete(ip)
  }, 60 * 60_000)
  timer.unref() // never keeps the process alive on its own
  return timer
}

export { COOKIE_NAME }
export default router
