/**
 * Sign-in backoff. One instance counts failures per client IP (req.ip, which
 * honours X-Forwarded-For only from the proxies trusted in app.ts), another per
 * username, so one account can't be hammered from many addresses either.
 *
 * The first `freeAttempts` failures cost nothing; after that each failure
 * locks the key out for twice as long as the last, from 1 minute up to 1 hour.
 * A full sign-in (password and code) clears both records.
 */

const BASE_LOCK_MS = 60_000
const MAX_LOCK_MS = 60 * 60_000
/** A record with no failure for this long is forgotten. */
const FORGET_AFTER_MS = 24 * 60 * 60_000

interface Attempts { failures: number; lockedUntil: number; lastFailure: number }

/** No lock for the free failures, then 1 min after the next, 2 after the one after, 4, 8… up to 1 hour. */
export function lockDuration(failures: number, freeAttempts = 5): number {
  const over = failures - freeAttempts - 1
  return over < 0 ? 0 : Math.min(BASE_LOCK_MS * 2 ** over, MAX_LOCK_MS)
}

export class Backoff {
  readonly attempts = new Map<string, Attempts>()

  /**
   * @param freeAttempts failures allowed before the first lock
   * @param maxKeys records kept at most: usernames come from requests, so
   *   without a cap someone could fill memory by trying random names
   */
  constructor(readonly freeAttempts: number, private readonly maxKeys = 10_000) {}

  /** Seconds until `key` may try again; 0 if it may now. */
  retryAfter(key: string, now = Date.now()): number {
    const record = this.attempts.get(key)
    return record && record.lockedUntil > now ? Math.ceil((record.lockedUntil - now) / 1000) : 0
  }

  /** Count a failure; returns the lock it starts, in ms (0 for none). */
  fail(key: string, now = Date.now()): number {
    const failures = (this.attempts.get(key)?.failures ?? 0) + 1
    const lock = lockDuration(failures, this.freeAttempts)
    this.attempts.delete(key) // re-insert at the end, so the oldest records come first
    this.attempts.set(key, { failures, lockedUntil: now + lock, lastFailure: now })
    if (this.attempts.size > this.maxKeys) this.evict(now)
    return lock
  }

  clear(key: string): void {
    this.attempts.delete(key)
  }

  /** Forget stale records. */
  sweep(now = Date.now()): void {
    for (const [key, a] of this.attempts) if (a.lockedUntil < now && now - a.lastFailure > FORGET_AFTER_MS) this.attempts.delete(key)
  }

  /** Over the cap: drop the oldest records that aren't locking anything. */
  private evict(now: number): void {
    for (const [key, a] of this.attempts) {
      if (this.attempts.size <= this.maxKeys) return
      if (a.lockedUntil <= now) this.attempts.delete(key)
    }
  }
}

export function formatWait(seconds: number): string {
  if (seconds < 90) return `${seconds} seconds`
  return `${Math.ceil(seconds / 60)} minutes`
}
